import { BoxGeometry, CanvasTexture, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, RepeatWrapping, SRGBColorSpace } from 'three';

const floor = 3.84;
const west = -18.8;
const east = -7.3;
const north = -39;
const south = -26.32;
const entryWest = -10.53;
const entryEast = -9.13;
const guardHeight = 1.50;
const guardWidth = 0.14;

const pane = 'L2__Recessed_lobby_facade__Window_4__BREAK_PANE_0237';
const paneHull = 'COL__BREAK_PANE_0237';

// World metres, Y up. The centre has room for a 2 × 2 m footprint and circulation on all sides.
export const roofPigeonPerches = [
  [-13, floor, -33],
  [-17, floor, -35.5],
  [-9, floor, -36.8],
  [-16, floor, -29],
  [-10, floor, -30.5],
];

export function isGalleryRoof({ x, y, z }) {
  return x >= west && x <= east && z >= north && z < south && y >= floor - 0.03 && y <= floor + guardHeight;
}

function makeTexture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'));
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function roofMaterials() {
  const pavers = makeTexture(128, 128, (context) => {
    context.fillStyle = '#736f66';
    context.fillRect(0, 0, 128, 128);
    context.fillStyle = '#b7afa0';
    context.fillRect(2, 2, 124, 124);
    context.fillStyle = '#c7beae';
    context.fillRect(2, 2, 124, 2);
  });
  pavers.wrapS = pavers.wrapT = RepeatWrapping;
  pavers.repeat.set(19, 21);
  return {
    deck: new MeshStandardMaterial({ map: pavers, roughness: 0.95, emissive: 0x4a4335, emissiveIntensity: 0.42 }),
    metal: new MeshStandardMaterial({ color: 0x4e5956, roughness: 0.65, emissive: 0x26342e, emissiveIntensity: 0.35 }),
    guard: new MeshStandardMaterial({ color: 0x74827c, roughness: 0.86, emissive: 0x34423b, emissiveIntensity: 0.38 }),
    timber: new MeshStandardMaterial({ color: 0xaa7c4d, roughness: 0.8, emissive: 0x573919, emissiveIntensity: 0.53 }),
    plant: new MeshStandardMaterial({ color: 0x68733c, roughness: 1, emissive: 0x394522, emissiveIntensity: 0.4 }),
  };
}

function roofGeometry(materials) {
  const group = new Group();
  group.name = 'Gallery roof terrace';
  function box(name, xMin, xMax, yMin, yMax, zMin, zMax, finish) {
    const mesh = new Mesh(new BoxGeometry(xMax - xMin, yMax - yMin, zMax - zMin), materials?.[finish]);
    mesh.name = name;
    mesh.position.set((xMin + xMax) / 2, (yMin + yMax) / 2, (zMin + zMax) / 2);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  box('Terrace deck', west, east, 3.72, floor, north, south, 'deck');
  box('Passage threshold', entryWest, entryEast, 3.73, floor, south - 0.015, -26.06, 'metal');

  function guard(xMin, xMax, zMin, zMax) {
    const cap = floor + guardHeight;
    box('Parapet', xMin, xMax, floor, cap - 0.06, zMin, zMax, 'guard');
    box('Parapet cap', xMin, xMax, cap - 0.06, cap, zMin, zMax, 'metal');
  }
  guard(west, east, north, north + guardWidth);
  guard(west, west + guardWidth, north, south);
  guard(east - guardWidth, east, north, south);
  guard(west, entryWest, south - guardWidth, south);
  guard(entryEast, east, south - guardWidth, south);

  for (const [x, z] of [[-17.5, -27.05], [-15, -27.05], [-15.4, -37.7]]) {
    box('Terrace planter', x - 0.85, x + 0.85, floor, floor + 0.53, z - 0.39, z + 0.39, 'metal');
    box('Low planting', x - 0.76, x + 0.76, floor + 0.53, floor + 0.73, z - 0.31, z + 0.31, 'plant');
  }
  for (const x of [-17.95, -16.45]) {
    box('Bench support', x - 0.09, x + 0.09, floor, floor + 0.4, -37.97, -37.47, 'metal');
  }
  box('Timber seat', -18.1, -16.3, floor + 0.4, floor + 0.47, -38.04, -37.4, 'timber');
  return group;
}

function addPassageSigns(group) {
  for (const [label, z, rotation] of [['ROOF TERRACE', -26.15, 0], ['LIFT GALLERY', -26.33, Math.PI]]) {
    const map = makeTexture(512, 96, (context) => {
      context.fillStyle = '#34443b';
      context.fillRect(0, 0, 512, 96);
      context.fillStyle = '#e9e9d3';
      context.font = '600 41px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(label, 256, 49);
    });
    const sign = new Mesh(new PlaneGeometry(1.22, 0.229), new MeshBasicMaterial({ map }));
    sign.name = label;
    sign.position.set((entryWest + entryEast) / 2, 6.23, z);
    sign.rotation.y = rotation;
    group.add(sign);
  }
}

export function installGalleryRoof(model, solid, { render = false } = {}) {
  // This authored bay contains both the window frame and the breakable pane.
  // Remove the corresponding hull before the room discovers its breakable objects.
  model.getObjectByName(pane)?.removeFromParent();
  solid.getObjectByName(paneHull)?.removeFromParent();
  solid.add(roofGeometry());
  if (render) {
    const roof = roofGeometry(roofMaterials());
    addPassageSigns(roof);
    model.add(roof);
  }
}
