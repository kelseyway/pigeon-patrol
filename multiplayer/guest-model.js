import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync } from '../walkthrough/vendor/three/addons/libs/fflate.module.js';

const pack = await readFile(new URL('./guest-roughness.zip', import.meta.url));
const roughness = unzipSync(pack);
export const guestVersion = 'balanced-v2-' + createHash('sha256').update(pack).digest('hex').slice(0, 16);

// The office export stores one image view per texture, followed by meshopt geometry.
// Keep the geometry and colour, use compact roughness maps and skip normal maps.
export async function guestModel(path) {
  const file = await readFile(path);
  const jsonLength = file.readUInt32LE(12);
  const model = JSON.parse(file.toString('utf8', 20, 20 + jsonLength));
  const binary = file.subarray(28 + jsonLength);
  const { images, textures, bufferViews } = model;
  const normalMaps = new Set(model.materials.map(material => material.normalTexture?.index));
  const roughnessMaps = new Set(model.materials.map(material => material.pbrMetallicRoughness?.metallicRoughnessTexture?.index));
  const retained = new Map();
  const chunks = [];
  let offset = 0;

  for (const [i, image] of images.entries()) {
    const texture = textures[i];
    const webp = texture.extensions?.EXT_texture_webp;
    const view = bufferViews[i];
    if (image.bufferView !== i || (webp?.source ?? texture.source) !== i || view.buffer !== 0) {
      throw new Error('Unexpected office texture layout');
    }
    if (normalMaps.has(i)) {
      continue;
    }
    const index = retained.size;
    retained.set(i, index);
    image.bufferView = index;
    if (webp) {
      webp.source = index;
    } else {
      texture.source = index;
    }
    let data = binary.subarray(view.byteOffset, view.byteOffset + view.byteLength);
    if (roughnessMaps.has(i)) {
      // Unrecognised or updated textures retain their original data.
      const key = createHash('sha256').update(data).digest('hex') + '.webp';
      data = roughness[key] ?? data;
    }
    const padding = Buffer.alloc((4 - data.length % 4) % 4);
    chunks.push(data, padding);
    view.byteOffset = offset;
    view.byteLength = data.length;
    offset += data.length + padding.length;
  }

  for (const material of model.materials) {
    delete material.normalTexture;
    const pbr = material.pbrMetallicRoughness;
    for (const slot of [pbr?.baseColorTexture, pbr?.metallicRoughnessTexture, material.emissiveTexture, material.occlusionTexture]) {
      if (slot) {
        if (!retained.has(slot.index)) {
          throw new Error('Shared office normal texture');
        }
        slot.index = retained.get(slot.index);
      }
    }
  }
  const kept = [...retained.keys()];
  model.images = kept.map(i => images[i]);
  model.textures = kept.map(i => textures[i]);
  const geometry = bufferViews.slice(images.length);
  const start = geometry[0].extensions.EXT_meshopt_compression.byteOffset;
  for (const view of geometry) {
    view.extensions.EXT_meshopt_compression.byteOffset -= start - offset;
  }
  for (const accessor of model.accessors) {
    accessor.bufferView -= images.length - kept.length;
  }
  model.bufferViews = [...kept.map(i => bufferViews[i]), ...geometry];
  chunks.push(binary.subarray(start));
  model.buffers[0].byteLength = offset + binary.length - start;

  const json = Buffer.from(JSON.stringify(model));
  const padding = Buffer.alloc((4 - json.length % 4) % 4, 0x20);
  const header = file.subarray(0, 20);
  const chunk = file.subarray(20 + jsonLength, 28 + jsonLength);
  header.writeUInt32LE(28 + json.length + padding.length + model.buffers[0].byteLength, 8);
  header.writeUInt32LE(json.length + padding.length, 12);
  chunk.writeUInt32LE(model.buffers[0].byteLength, 0);
  return Buffer.concat([header, json, padding, chunk, ...chunks]);
}
