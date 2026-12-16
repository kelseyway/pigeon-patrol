// Run after replacing the office model. Only this offline step needs libwebp's cwebp.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { zipSync } from '../walkthrough/vendor/three/addons/libs/fflate.module.js';

const file = await readFile(new URL('../office-browser.glb', import.meta.url));
const length = file.readUInt32LE(12);
const model = JSON.parse(file.toString('utf8', 20, 20 + length));
const binary = file.subarray(28 + length);
const maps = {};

for (const material of model.materials) {
  const slot = material.pbrMetallicRoughness?.metallicRoughnessTexture;
  if (!slot) {
    continue;
  }
  const source = model.textures[slot.index].extensions.EXT_texture_webp.source;
  const view = model.bufferViews[model.images[source].bufferView];
  const input = binary.subarray(view.byteOffset, view.byteOffset + view.byteLength);
  const key = createHash('sha256').update(input).digest('hex') + '.webp';
  maps[key] ??= execFileSync('cwebp', ['-quiet', '-q', '88', '-resize', '384', '0', '-o', '-', '--', '-'], { input });
}

const data = zipSync(maps, { level: 0, mtime: new Date(2000, 0, 1) });
await writeFile(new URL('./guest-roughness.zip', import.meta.url), data);
