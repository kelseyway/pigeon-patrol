import {
  BoxGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping,
} from 'three';

// Tileable low-frequency dye variation under finer threads, pores and scuffs.
function finish(sample) {
  const size = 256;
  const pixels = new Uint8ClampedArray(size * size * 4);
  let seed = 8421;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - .5;
  }
  for (let y = 0; y < size; y++) {
    const streak = random();
    for (let x = 0; x < size; x++) {
      const u = x * 2 * Math.PI / size;
      const v = y * 2 * Math.PI / size;
      const cloud = Math.sin(3 * u + 2 * Math.cos(2 * v)) + Math.cos(4 * v + Math.sin(5 * u))
        + .55 * Math.sin(7 * u - 9 * v) + .28 * Math.cos(17 * v + 13 * u);
      const value = sample(x, y, cloud, random(), streak);
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
      pixels[i + 3] = 255;
    }
  }
  const map = new DataTexture(new Uint8Array(pixels.buffer), size, size);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

const twill = finish((x, y, cloud, noise) => {
  const thread = ((x + 2 * y) % 4 - 1.5) * 14;
  const grid = x % 16 === 0 || y % 16 === 0 ? -29 : 0;
  return 190 + thread + grid + noise * 76 + cloud * 12 + (cloud < -.85 ? -19 : 0);
});
const pores = finish((x, y, cloud, noise) => 201 + cloud * 14 + noise * 84 - (noise < -.4 ? 52 : 0));
export const brushed = finish((x, y, cloud, noise, streak) =>
  208 + cloud * 6 + noise * 52 + streak * 24 + (noise > .495 ? 45 : 0));

export const fabric = new MeshStandardMaterial({
  vertexColors: true, map: twill, bumpMap: twill, bumpScale: .00032, roughness: .95,
});
export const leather = new MeshStandardMaterial({
  vertexColors: true, map: pores, bumpMap: pores, bumpScale: .00021, roughness: .68,
});

// One narrow bevel around each face catches the viewmodel lights. Keep the
// original bounds and project UVs in metres so adjacent parts share a grain scale.
export function easedBox(w, h, d) {
  const geometry = new BoxGeometry(w, h, d, 3, 3, 3);
  const { position, normal, uv } = geometry.attributes;
  const radius = Math.min(.0035, w * .23, h * .23, d * .23);
  const inset = (value, size) => Math.sign(value) * (size / 2 - (Math.abs(value) > size * .4 ? 0 : radius));
  for (let i = 0; i < position.count; i++) {
    const x = inset(position.getX(i), w);
    const y = inset(position.getY(i), h);
    const z = inset(position.getZ(i), d);
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    uv.setXY(i, (nx ? z : x) * 7, (ny ? z : y) * 7);
    const dx = Math.abs(x) > w / 2 - radius / 2 ? Math.sign(x) : 0;
    const dy = Math.abs(y) > h / 2 - radius / 2 ? Math.sign(y) : 0;
    const dz = Math.abs(z) > d / 2 - radius / 2 ? Math.sign(z) : 0;
    const scale = 1 / Math.hypot(dx, dy, dz);
    const cut = radius * (1 - scale);
    position.setXYZ(i, x - dx * cut, y - dy * cut, z - dz * cut);
    normal.setXYZ(i, dx * scale, dy * scale, dz * scale);
  }
  return geometry;
}
