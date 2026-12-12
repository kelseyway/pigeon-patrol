import {
  Bone, BufferGeometry, Color, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  MathUtils, Mesh, MeshStandardMaterial, RepeatWrapping, RGBAFormat, Skeleton, SkinnedMesh, Uint16BufferAttribute,
  Vector3,
} from 'three';

export const thighLength = .446;
export const shinLength = .454;
export const ankleHeight = .113;

function grainMap() {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 8421;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const weave = ((x + 2 * y) % 4 - 1.5) * 12;
      const flecks = Math.cos(x * Math.PI / 8) * Math.cos((x + y) * Math.PI / 8) * 14;
      const grain = 177 + ((seed >>> 27) - 16) * 2 + weave + flecks;
      pixels.set([grain, grain, grain, 255], (y * size + x) * 4);
    }
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const grain = grainMap();
const fabric = new MeshStandardMaterial({ vertexColors: true, roughness: .94, map: grain, bumpMap: grain, bumpScale: .0027 });
const leather = new MeshStandardMaterial({ vertexColors: true, roughness: .58, bumpMap: grain, bumpScale: .002 });
const rubber = new MeshStandardMaterial({ vertexColors: true, roughness: .96 });

class Surface {
  positions = [];
  colors = [];
  uvs = [];
  indices = [];

  // Rectangular strips also cover closed rings when the first column is repeated at the end.
  patch(rows, columns, sample, reverse = false) {
    const start = this.positions.length / 3;
    for (let row = 0; row <= rows; row++) {
      for (let col = 0; col <= columns; col++) {
        const { point, color, uv } = sample(row / rows, col / columns);
        this.positions.push(...point);
        this.colors.push(color.r, color.g, color.b);
        this.uvs.push(...uv);
        if (row < rows && col < columns) {
          const a = start + row * (columns + 1) + col;
          const b = a + columns + 1;
          this.indices.push(...(reverse ? [a, b, a + 1, a + 1, b, b + 1] : [a, a + 1, b, a + 1, b + 1, b]));
        }
      }
    }
  }

  geometry() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    return geometry;
  }
}

function profile(rows, height) {
  const last = rows.at(-1);
  if (height >= last[0]) return last.slice(1);
  const upper = rows.findIndex(row => row[0] > height);
  if (upper <= 0) return rows[0].slice(1);
  const a = rows[upper - 1];
  const b = rows[upper];
  const t = (height - a[0]) / (b[0] - a[0]);
  return a.slice(1).map((value, index) => MathUtils.lerp(value, b[index + 1], t));
}

// Distance down from the hip, half-width, half-depth, and fore/aft offset in metres.
const trouserProfile = [
  [-.207, 0, 0, .050], [-.173, .049, .065, .044], [-.13, .082, .095, .032],
  [-.08, .100, .108, .020], [-.023, .110, .113, .007],
  [.065, .106, .107, -.004], [.15, .103, .100, -.008], [.25, .098, .101, -.004],
  [.338, .088, .085, .004], [.419, .078, .072, -.006], [.471, .080, .073, -.002],
  [.53, .086, .092, .004], [.607, .078, .082, .013], [.696, .065, .066, .014],
  [.755, .059, .060, .013], [.789, .063, .064, .011], [.805, .055, .057, .012],
];

function fabricPoint(side, down, angle, offset = 0) {
  const [width, depth, center] = profile(trouserProfile, down);
  const folds = MathUtils.smoothstep(down, -.205, -.12) * (Math.sin(angle * 4 + down * 27 + side) * .004
    + Math.cos(angle * 7 - down * 41) * .002
    + Math.cos(angle * 2 - down * 108) * .007 * Math.exp(-((down - .434) ** 2) / .009)
    + Math.sin(angle * 3 + down * 141) * .006 * Math.exp(-((down - .774) ** 2) / .003));
  return [side * Math.sin(angle) * (width + folds + offset), -down,
    center - Math.cos(angle) * (depth + folds + offset)];
}

function trouserSurface(side) {
  const cloth = new Surface();
  const twill = new Color(0x373b26);
  const reinforcement = new Color(0x2c3020);
  const seam = new Color(0x484d32);
  const pocket = new Color(0x363c27);
  const flap = new Color(0x393f2a);

  function fabricPatch(rows, columns, start, end, angles, elevation, dye) {
    cloth.patch(rows, columns, (v, u) => {
      const down = MathUtils.lerp(start, end, v);
      const [left, right] = angles(v);
      const angle = MathUtils.lerp(left, right, u);
      const point = fabricPoint(side, down, angle, elevation(v, u));
      const shade = 1 + .10 * Math.sin(angle * 6 + down * 29) + .05 * Math.cos(angle * 13 - down * 42)
        - .13 * Math.cos(angle - 1) ** 2 * down;
      return { point, color: dye.clone().multiplyScalar(shade), uv: [angle * 4, down * 20] };
    }, side < 0);
  }

  const constant = value => () => value;
  fabricPatch(51, 32, -.207, .805, constant([-Math.PI, Math.PI]), constant(0), twill);
  fabricPatch(10, 12, .327, .491, v => [-.95 + (v - .5) ** 2, .97 - (v - .5) ** 2],
    (v, u) => .0042 + .002 * Math.sin(v * Math.PI) * Math.sin(u * Math.PI), reinforcement);
  for (const angle of [1.58, -1.68]) {
    fabricPatch(28, 2, -.10, .784, constant([angle - .015, angle + .015]), constant(.004), seam);
  }
  fabricPatch(3, 24, .781, .801, constant([-Math.PI, Math.PI]), constant(.0038), reinforcement);
  fabricPatch(9, 12, .055, .266, v => [.56 + .21 * v ** 6, 1.78 - .17 * v ** 6],
    (v, u) => -.002 + .021 * Math.sin(Math.PI * v) ** .7 * Math.sin(Math.PI * u) ** .65, pocket);
  fabricPatch(6, 12, .047, .11, v => [.49 + .14 * v ** 6, 1.83 - .12 * v ** 6],
    (v, u) => -.002 + .027 * Math.sin(Math.PI * v) ** .55 * Math.sin(Math.PI * u) ** .55, flap);
  return cloth.geometry();
}

export function createTrouserLeg(side) {
  const geometry = trouserSurface(side);
  const hip = new Bone();
  const knee = new Bone();
  knee.position.y = -thighLength;
  hip.add(knee);

  const indices = [];
  const weights = [];
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const kneeWeight = MathUtils.smoothstep(-positions.getY(i), thighLength - .095, thighLength + .093);
    indices.push(0, 1, 0, 0);
    weights.push(1 - kneeWeight, kneeWeight, 0, 0);
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  const mesh = new SkinnedMesh(geometry, fabric);
  mesh.name = side < 0 ? 'Left fatigues' : 'Right fatigues';
  // The mesh uses two moving bones. The bind-pose bounding sphere cannot cull a swinging hem.
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.add(hip);
  mesh.bind(new Skeleton([hip, knee]));
  return { mesh, hip, knee };
}

export function createJacketHem() {
  const surface = new Surface();
  const dye = new Color(0x303620);
  const edge = new Color(0x282e1e);
  const stitch = new Color(0x414731);
  const rows = [
    [-.015, .174, .118, .142], [.025, .197, .126, .156], [.074, .208, .131, .170],
    [.14, .209, .134, .193], [.22, .206, .134, .218], [.313, .200, .130, .247],
    [.403, .196, .126, .269], [.455, .193, .122, .292],
  ];
  function panel(bottom, top, color, offset, start, end, columns) {
    surface.patch(18, columns, (v, u) => {
      const y = MathUtils.lerp(top, bottom, v);
      const angle = MathUtils.lerp(start, end, u);
      const [width, depth, center] = profile(rows, y);
      const ripple = .004 * Math.cos(angle * 7 + y * 21) + .003 * Math.sin(angle * 3 - y * 37);
      return {
        point: [Math.sin(angle) * (width + ripple + offset), y, center - Math.cos(angle) * (depth + ripple + offset)],
        color: color.clone().multiplyScalar(.86 + .14 * Math.cos(angle * 2 + y * 8) ** 2),
        uv: [angle * 6, y * 18],
      };
    });
  }
  panel(-.012, .455, dye, 0, -Math.PI, Math.PI, 40);
  panel(-.012, .011, edge, .003, -Math.PI, Math.PI, 40);
  panel(.013, .455, edge, .005, -.055, .055, 4);
  panel(.013, .455, stitch, .006, .041, .052, 1);
  const mesh = new Mesh(surface.geometry(), fabric);
  mesh.name = 'Jacket hem';
  mesh.receiveShadow = true;
  return mesh;
}

// Toe to heel. The last three columns describe the offset of a handed last, sole rise, and vamp height.
const bootProfile = [
  [-.275, 0, .018, .016, .047], [-.263, .044, .018, .011, .063],
  [-.239, .059, .012, .005, .072], [-.204, .065, .004, .001, .076],
  [-.163, .067, -.002, 0, .084], [-.123, .062, -.005, 0, .106],
  [-.086, .055, -.005, 0, .136], [-.052, .053, -.003, 0, .179],
  [-.018, .056, 0, 0, .192], [.021, .054, .001, 0, .162],
  [.056, .047, .002, 0, .123], [.076, .032, .001, .002, .108], [.085, 0, 0, .003, .096],
];
const toeZ = bootProfile[0][0];
const heelZ = bootProfile.at(-1)[0];

function vampPoint(side, z, angle, offset) {
  const [width, center, rise, top] = profile(bootProfile, z);
  const base = .028 + rise;
  const crimp = .002 * Math.cos(z * 425 + angle * 3) * Math.exp(-((z + .151) ** 2) / .0014);
  return [
    side * (center + width * .95 * Math.sin(angle)),
    base + (top - base + crimp) * Math.cos(angle) ** .72 + offset - ankleHeight,
    z,
  ];
}

export function createBootGeometry(side) {
  const upper = new Surface();
  const outsole = new Surface();
  const details = new Surface();
  const hide = new Color(0x231b16);
  const cap = new Color(0x322820);
  const thread = new Color(0x665644);
  const canvas = new Color(0x26251f);
  const laces = new Color(0x806c50);
  const welt = new Color(0x33312a);
  const tread = new Color(0x242421);

  function vamp(surface, start, end, rows, columns, left, right, offset, color) {
    surface.patch(rows, columns, (v, u) => {
      const z = MathUtils.lerp(start, end, v);
      const angle = MathUtils.lerp(left, right, u);
      return {
        point: vampPoint(side, z, angle, offset),
        color: color.clone().multiplyScalar(.83 + .17 * Math.cos(angle * 2 + z * 5) ** 2),
        uv: [angle * 4, z * 25],
      };
    }, side > 0);
  }
  vamp(upper, toeZ, -.183, 12, 18, -Math.PI / 2, Math.PI / 2, 0, cap);
  vamp(upper, -.183, heelZ, 27, 18, -Math.PI / 2, Math.PI / 2, 0, hide);
  vamp(details, -.186, -.183, 1, 14, -1.38, 1.38, .0034, thread);
  for (const sign of [-1, 1]) {
    vamp(upper, -.177, -.021, 16, 4, sign * .57 - .11, sign * .57 + .11, .0024, cap);
    vamp(details, -.172, -.029, 12, 1, sign * .68 - .018, sign * .68 + .018, .0036, thread);
  }
  vamp(details, -.178, -.025, 18, 10, -.43, .43, .0022, canvas);

  upper.patch(9, 20, (v, u) => {
    const angle = (u - .5) * 2 * Math.PI;
    return {
      point: [side * (.049 + .003 * Math.sin(v * Math.PI)) * Math.sin(angle),
        MathUtils.lerp(.205 - .021 * Math.cos(angle), .047, v) - ankleHeight,
        .014 - (.060 + v * .008) * Math.cos(angle)],
      color: hide.clone().multiplyScalar(.88 + .15 * Math.sin(angle * 2) ** 2),
      uv: [angle * 4, v * 4],
    };
  }, side < 0);

  // Criss-cross laces rest on the tongue, with darker eyelet borders on the facing.
  function cord(surface, a, b, radius, color) {
    const start = new Vector3(...a);
    const end = new Vector3(...b);
    const axis = end.clone().sub(start).normalize();
    const across = new Vector3().crossVectors(axis, new Vector3(0, 1, 0)).normalize();
    const normal = across.clone().cross(axis);
    surface.patch(1, 5, (v, u) => {
      const angle = u * Math.PI * 2;
      const point = start.clone().lerp(end, v)
        .addScaledVector(across, radius * Math.sin(angle)).addScaledVector(normal, radius * Math.cos(angle));
      return { point: point.toArray(), color, uv: [v, u] };
    });
  }
  for (let row = 0; row < 6; row++) {
    const z = -.164 + row * .019;
    for (const sign of [-1, 1]) {
      const start = vampPoint(side, z, sign * .57, .004);
      const end = vampPoint(side, z + .019, -sign * .57, .004);
      const middle = vampPoint(side, z + .0095, 0, .006 + sign * .001);
      cord(outsole, [start[0] - .004, start[1], start[2]], [start[0] + .004, start[1], start[2]], .004, tread);
      cord(details, start, middle, .0019, laces);
      cord(details, middle, end, .0019, laces);
    }
  }

  // Welt, bevel and separate heel/forefoot lugs follow the actual footprint.
  function soleBand(top, bottom, scaleTop, scaleBottom, color) {
    outsole.patch(1, 48, (v, u) => {
      const around = u * 2;
      const z = MathUtils.lerp(toeZ, heelZ, around <= 1 ? around : 2 - around);
      const [width, center, rise] = profile(bootProfile, z);
      const x = center + (around <= 1 ? 1 : -1) * width * MathUtils.lerp(scaleTop, scaleBottom, v);
      const y = MathUtils.lerp(top, bottom, v) + rise - ankleHeight;
      return { point: [side * x, y, z], color, uv: [u, v] };
    }, side < 0);
  }
  // Tuck the top of the welt inside the leather so the floor can't show through the seam.
  soleBand(.034, .035, .84, .98, welt);
  soleBand(.035, .026, .98, 1.045, welt);
  soleBand(.026, .012, 1.045, 1.055, tread);
  soleBand(.012, .009, 1.055, .91, tread);
  outsole.patch(28, 1, (v, u) => {
    const z = MathUtils.lerp(toeZ, heelZ, v);
    const [width, center, rise] = profile(bootProfile, z);
    return { point: [side * (center + (2 * u - 1) * width * .91), .009 + rise - ankleHeight, z],
      color: tread, uv: [u, v] };
  }, side < 0);
  for (const z of [-.242, -.207, -.173, -.14, -.102, .003, .034, .061]) {
    const [width, center, rise] = profile(bootProfile, z);
    for (const sign of [-1, 1]) {
      const x = side * (center + sign * width * .65);
      cord(outsole, [x - width * .32, .006 + rise - ankleHeight, z],
        [x + width * .32, .006 + rise - ankleHeight, z - .004], .0055, tread);
    }
  }

  return [[upper.geometry(), leather], [details.geometry(), fabric], [outsole.geometry(), rubber]];
}
