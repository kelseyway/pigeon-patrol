import { DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, SRGBColorSpace } from 'three';

export function damagedScreenMaterial() {
  const size = 1024;
  const scale = size / 256;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 317;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < pixels.length; i += 4) {
    const shade = 11 + Math.floor(random() * 8);
    pixels.set([shade, shade + 2, shade + 4, 255], i);
  }
  function line(x0, y0, x1, y1, color) {
    const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * scale);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round((x0 + (x1 - x0) * i / steps) * scale);
      const y = Math.round((y0 + (y1 - y0) * i / steps) * scale);
      if (x >= 0 && x < size && y >= 0 && y < size) {
        pixels.set([...color, 255], (y * size + x) * 4);
      }
    }
  }
  const center = [108, 145];
  for (let branch = 0; branch < 13; branch++) {
    const angle = branch * Math.PI * 2 / 13 + random() * 0.15;
    let [x, y] = center;
    for (let segment = 0; segment < 5; segment++) {
      const length = 24 + random() * 27;
      const nextX = x + Math.cos(angle + (random() - 0.5) * 0.26) * length;
      const nextY = y + Math.sin(angle + (random() - 0.5) * 0.26) * length;
      line(x, y, nextX, nextY, [80, 93, 100]);
      if (segment === 1 || segment === 3) {
        line(x, y, x + Math.cos(angle + 0.55) * 29, y + Math.sin(angle + 0.55) * 29, [46, 58, 62]);
      }
      x = nextX;
      y = nextY;
    }
  }
  for (let i = 0; i < 8; i++) {
    const x = 93 + Math.floor(random() * 41);
    line(x, 145, x, 255, [28 + i * 4, 25, 39 + i * 3]);
  }
  const texture = new DataTexture(pixels, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return new MeshStandardMaterial({ name: 'Cracked display glass', map: texture, roughness: 0.43, metalness: 0.15 });
}
