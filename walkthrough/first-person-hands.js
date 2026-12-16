import {
  BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, Group, MathUtils, Mesh, Vector3,
} from 'three';
import { fabric as cloth, leather as hide } from './first-person-finishes.js';

const horizontal = new Vector3(1, 0, 0);
const vertical = new Vector3(0, 1, 0);
const lengthwise = new Vector3(0, 0, 1);
const palette = {
  sleeve: new Color(0x414833),
  hem: new Color(0x555c40),
  strap: new Color(0x34372b),
  thread: new Color(0x706951),
  leather: new Color(0x514c3d),
  palm: new Color(0x494539),
  armor: new Color(0x282d27),
};

function createSurface() {
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];

  return {
    // Each station gives centre XYZ and the two cross-section radii in metres.
    sweep(stations, axis, color, sides = 10) {
      const path = new CatmullRomCurve3(stations.map(([x, y, z]) => new Vector3(x, y, z)));
      const sleeve = color === palette.sleeve;
      const steps = sleeve ? 4 : 2;
      const rings = (stations.length - 1) * steps;
      const center = new Vector3();
      const tangent = new Vector3();
      const across = new Vector3();
      const normal = new Vector3();
      const vertex = new Vector3();
      const start = positions.length / 3;
      for (let row = 0; row <= rings; row++) {
        const t = row / rings;
        const index = Math.min(Math.floor(row / steps), stations.length - 2);
        const amount = row / steps - index;
        const halfWidth = MathUtils.lerp(stations[index][3], stations[index + 1][3], amount);
        const halfDepth = MathUtils.lerp(stations[index][4], stations[index + 1][4], amount);
        path.getPoint(t, center);
        path.getTangent(t, tangent);
        const fallback = axis === lengthwise ? vertical : lengthwise;
        const guide = Math.abs(tangent.dot(axis)) > .94 ? fallback : axis;
        across.copy(guide).addScaledVector(tangent, -guide.dot(tangent)).normalize();
        normal.crossVectors(tangent, across);
        for (let column = 0; column <= sides; column++) {
          const around = column / sides;
          const angle = around * Math.PI * 2;
          const fold = sleeve ? Math.sin(t * 33 + 2.7 * Math.cos(angle + t * 6))
            + .55 * Math.cos(5 * angle - t * 17) : 0;
          const relief = .0039 * fold * Math.sin(t * Math.PI);
          vertex.copy(center).addScaledVector(across, Math.cos(angle) * (halfWidth + relief))
            .addScaledVector(normal, Math.sin(angle) * (halfDepth + relief));
          positions.push(vertex.x, vertex.y, vertex.z);
          const joint = color === palette.leather && sides === 9 && (row === 4 || row === 7);
          const wear = (.87 + .13 * Math.sin(angle + t * 8) ** 2 + fold * .19) * (joint ? .49 : 1);
          colors.push(color.r * wear, color.g * wear, color.b * wear);
          uvs.push(around * (sleeve ? 2 : 1), t * (sleeve ? 2.5 : 1));
          if (row < rings && column < sides) {
            const a = start + row * (sides + 1) + column;
            const b = a + sides + 1;
            indices.push(a, a + 1, b, a + 1, b + 1, b);
          }
        }
      }
    },
    mesh(material) {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
      geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      return new Mesh(geometry, material);
    },
  };
}

const fits = {
  carbine: { primary: [0, -.107, .094, .022, .038], support: [0, -.018, -.278, .037, .036] },
  alleyShotgun: { primary: [0, -.099, .052, .031, .034], support: [0, -.042, -.395, .056, .039] },
  bazooka: { primary: [0, -.108, .031, .033, .035], support: [0, -.005, -.308, .073, .069, .40] },
  sidearm: { primary: [0, -.093, .039, .031, .040], support: [0, -.113, .014, .039, .032] },
  compact: { primary: [0, -.093, .039, .031, .040], support: [0, -.013, -.276, .044, .040] },
  scatter: { primary: [0, -.093, .039, .031, .040], support: [0, -.042, -.356, .055, .042] },
};

function addSleeve(surface, x, y, z, side, reach) {
  surface.sweep([
    [x + side * .083, y - .194, z + reach + .035, .048, .047],
    [x + side * .077, y - .133, z + reach * .93, .049, .048],
    [x + side * .060, y - .087, z + reach * .74, .052, .047],
    [x + side * .038, y - .053, z + reach * .51, .047, .043],
    [x + side * .027, y - .027, z + reach * .31, .047, .043],
    [x + side * .016, y - .015, z + reach * .20, .049, .044],
    [x + side * .012, y - .011, z + reach * .14, .041, .036],
    [x + side * .007, y - .007, z + .018, .036, .031],
    [x, y, z, .028, .025],
  ], horizontal, palette.sleeve, 14);
  surface.sweep([
    [x + side * .012, y - .011, z + .035, .039, .033],
    [x + side * .007, y - .007, z + .018, .039, .033],
    [x + side * .003, y - .003, z + .002, .034, .028],
    [x, y, z - .003, .027, .021],
  ], horizontal, palette.hem, 12);
  surface.sweep([
    [x + side * .007, y - .007, z + .006, .035, .032],
    [x, y, z - .002, .035, .032],
    [x - side * .005, y + .005, z - .017, .029, .025],
  ], horizontal, palette.strap, 12);
}

function triggerGlove(body, uniform, w, d) {
  addSleeve(uniform, w + .043, -.049, .079, 1, .186);
  body.sweep([
    [w + .046, -.051, .083, .026, .024],
    [w + .036, -.038, .055, .032, .023],
    [w + .023, -.014, .021, .045, .021],
    [w + .016, -.010, -.010, .048, .016],
    [w + .015, -.012, -.024, .044, .011],
    [w + .009, -.010, -.036, .013, .003],
  ], vertical, palette.leather, 12);
  for (let finger = 0; finger < 4; finger++) {
    const y = .027 - finger * .022;
    const width = [.0105, .012, .011, .009][finger];
    const front = -d - .009 + finger * .003;
    const end = -w - .012 + finger * .0015;
    body.sweep([
      [w + .020, y - .004, -.005, width, width * .90],
      [w + .018, y, front + .015, width * 1.03, width],
      [w + .007, y + .004, front, width, width],
      [w - .013, y + .001, front - .003, width * .86, width * .90],
      [end + .005, y - .003, front + .006, width * .89, width * .88],
      [end, y - .004, front + .020, width * .83, width * .80],
      [end + .002, y - .005, front + .029, width * .65, width * .63],
      [end + .005, y - .006, front + .035, 0, 0],
    ], vertical, palette.leather, 9);
    body.sweep([
      [w + .026, y - .004, front + .031, .006, .003],
      [w + .026, y, front + .016, width * .83, .006],
      [w + .016, y + .003, front - .004, width * .63, .003],
    ], vertical, palette.armor, 8);
  }
  body.sweep([
    [w + .017, .010, .045, .015, .014],
    [w + .006, .032, d + .013, .014, .014],
    [w - .011, .041, d + .016, .012, .011],
    [-.005, .043, d + .012, .011, .010],
    [-w * .68, .040, d + .004, .009, .008],
    [-w * .87, .038, d, 0, 0],
  ], vertical, palette.palm);
}

function supportGlove(body, uniform, w, h, fingerReach = .66) {
  addSleeve(uniform, -w - .043, -h - .044, .092, -1, .30);
  body.sweep([
    [-w - .046, -h - .045, .099, .028, .026],
    [-w - .035, -h - .033, .070, .039, .029],
    [-w - .007, -h - .019, .042, .050, .026],
    [-w + .009, -h - .019, .010, .052, .022],
    [-w + .013, -h - .018, -.027, .031, .016],
    [-w + .016, -h - .019, -.049, .010, .007],
  ], horizontal, palette.leather, 12);

  for (let finger = 0; finger < 4; finger++) {
    const z = -.043 + finger * .024;
    const width = [.011, .012, .011, .010][finger];
    const top = h * (fingerReach - finger * .12);
    body.sweep([
      [-w + .014, -h - .021, z + .020, width, width],
      [-w - .015, -h * .82, z + .005, width * 1.10, width],
      [-w - .012, -h * .40, z - .001, width, width * .91],
      [-w - .011, top - .020, z - .003, width * .87, width * .79],
      [-w + .001, top, z - .005, width * .82, width * .77],
      [-w + .008, top + .002, z - .003, width * .37, width * .32],
      [-w + .010, top + .001, z - .003, 0, 0],
    ], lengthwise, palette.leather, 9);
    body.sweep([
      [-w - .016, -h - .018, z + .011, .006, .003],
      [-w - .023, -h * .86, z + .004, width * .85, .005],
      [-w - .019, -h * .50, z + .001, width * .70, .004],
    ], lengthwise, palette.armor, 8);
    body.sweep([
      [-w - .021, -h * .49, z - .001, .004, .001],
      [-w - .021, -h * .30, z - .002, width * .72, .0025],
      [-w - .018, -h * .11, z - .003, width * .56, .001],
    ], lengthwise, palette.armor, 6);
  }
  body.sweep([
    [-w + .012, -h - .021, .060, .022, .017],
    [-w + .043, -h - .018, .038, .021, .017],
    [w * .55, -h - .011, .009, .015, .013],
    [w * .91, -h + .001, -.004, .011, .008],
    [w, -h + .015, -.014, 0, 0],
  ], lengthwise, palette.palm);
  uniform.sweep([
    [-w - .053, -h - .019, .075, .002, .002],
    [-w - .037, -h + .001, .042, .0022, .002],
    [-w - .018, -h - .001, .018, .002, .002],
    [-w - .007, -h - .008, -.029, .0013, .0014],
  ], vertical, palette.thread, 6);
}

function loadingGlove(body, uniform) {
  addSleeve(uniform, -.062, -.055, .092, -1, .27);
  body.sweep([
    [-.063, -.056, .118, .025, .022],
    [-.054, -.044, .079, .034, .022],
    [-.039, -.034, .048, .037, .019],
    [-.027, -.027, .037, .027, .013],
  ], horizontal, palette.leather, 12);
  body.sweep([
    [-.044, -.018, .057, .011, .010],
    [-.031, .007, .034, .010, .010],
    [-.021, .017, .011, .009, .008],
    [-.011, .014, -.004, .008, .007],
    [-.002, .009, -.006, 0, 0],
  ], horizontal, palette.leather, 9);
  body.sweep([
    [-.021, -.035, .063, .014, .012],
    [-.003, -.030, .039, .013, .011],
    [.010, -.017, .020, .012, .011],
    [.014, -.009, .009, .009, .008],
    [.009, -.009, .001, 0, 0],
  ], horizontal, palette.palm, 9);
  for (let finger = 0; finger < 3; finger++) {
    const x = -.057 + finger * .015;
    const z = .050 - finger * .005;
    body.sweep([
      [x, -.034, z + .016, .009, .010],
      [x, -.026, z - .003, .010, .010],
      [x + .006, -.018, z - .009, .009, .008],
      [x + .010, -.012, z - .002, .006, .007],
      [x + .011, -.011, z + .004, 0, 0],
    ], horizontal, palette.leather, 9);
  }
}

function handMeshes(pose, ...fit) {
  const group = new Group();
  const body = createSurface();
  const uniform = createSurface();
  pose(body, uniform, ...fit);
  group.add(body.mesh(hide), uniform.mesh(cloth));
  return group;
}

function makeHand(name, [x, y, z, ...fit], pose) {
  const group = new Group();
  group.name = name;
  group.position.set(x, y, z);
  group.add(handMeshes(pose, ...fit));
  return group;
}

export function addFirstPersonHands(weapon, model, support = model) {
  const fit = fits[weapon];
  model.add(makeHand('Right glove', fit.primary, triggerGlove));
  const left = makeHand('Left glove', fit.support, supportGlove);
  support.add(left);
  if (weapon !== 'alleyShotgun') return;

  const [grip] = left.children;
  const pinch = handMeshes(loadingGlove);
  const ready = left.position.clone();
  const target = new Vector3();
  pinch.visible = false;
  left.add(pinch);
  return (shellPosition, insertion) => {
    const reach = MathUtils.smoothstep(insertion, .18, .48) * (1 - MathUtils.smoothstep(insertion, 1.16, 1.39));
    target.copy(shellPosition).sub(support.position);
    left.position.copy(ready).lerp(target, reach);
    pinch.visible = reach > .53;
    grip.visible = !pinch.visible;
  };
}
