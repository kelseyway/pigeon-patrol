import {
  BufferGeometry, CatmullRomCurve3, Color, DynamicDrawUsage, Float32BufferAttribute, Frustum,
  InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Object3D,
  Sphere, SphereGeometry, SRGBColorSpace, TextureLoader, TubeGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createToiletPaper } from './toilet-paper.js';

let plumageMap;
const plumage = new MeshStandardMaterial({
  bumpScale: 0.0032, vertexColors: true, roughness: 0.74,
});
const neckFeathers = new MeshPhysicalMaterial({
  bumpScale: 0.0024, color: 0xe8eef3, vertexColors: true,
  roughness: 0.42, iridescence: 0.37, iridescenceIOR: 1.43, iridescenceThicknessRange: [195, 365],
});
const skin = new MeshStandardMaterial({ vertexColors: true, roughness: 0.61 });
const glossy = new MeshStandardMaterial({ vertexColors: true, roughness: 0.25 });
const color = new Color();
const featherSwatches = [[0, 1], [1, 1], [0, 0], [1, 0]];
const toeOrigin = -0.143;
const pigeonRadius = .43;
const rareTint = new Color('#e7c8a3');
const neckTints = {
  common: new Color('#9db8bf'),
  loafer: new Color('#fff1c8'),
  lookout: new Color('#71ff98'),
  sprinter: new Color('#a7adb9'),
  busker: new Color('#ff906d'),
  toilet: new Color('#8fe4ed'),
};
export const fatFootDrop = .045;

function roundBelly() {
  return oval([0, .011, .014], [.194, .175, .200], (x, y, z) => {
    if (y > .27) {
      return '#a0a8b7';
    }
    return z < -.2 || y < -.27 ? '#e1e5ea' : '#bec7d2';
  }, 0, 32);
}

function pigeonBounds(bird) {
  const { x, y, z } = bird.root.scale;
  return (bird.rare ? .50 : pigeonRadius) * Math.max(x, y, z);
}

function coat(geometry, tint, swatch) {
  const points = geometry.attributes.position;
  const shades = new Float32Array(points.count * 3);
  const uvs = geometry.attributes.uv;
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i);
    const y = points.getY(i);
    const z = points.getZ(i);
    color.set(typeof tint === 'function' ? tint(x, y, z) : tint);
    color.toArray(shades, i * 3);
    if (swatch !== undefined) {
      const [u, v] = featherSwatches[swatch];
      uvs.setXY(i, u * 0.5 + 0.014 + uvs.getX(i) * 0.472, v * 0.5 + 0.014 + uvs.getY(i) * 0.472);
    }
  }
  geometry.setAttribute('color', new Float32BufferAttribute(shades, 3));
  return geometry;
}

function oval(center, radii, tint, swatch, segments = 16, tilt = 0) {
  const geometry = new SphereGeometry(1, segments, Math.max(6, Math.ceil(segments * 0.55)));
  return coat(geometry, tint, swatch).scale(...radii).rotateX(tilt).translate(...center);
}

function mesh(points, indices, uvs) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function join(parts) {
  const geometry = mergeGeometries(parts);
  for (const part of parts) {
    part.dispose();
  }
  return geometry;
}

function feather(from, to, width, tint) {
  const [dx, dy, dz] = to.map((p, i) => p - from[i]);
  const length = Math.hypot(dx, dz);
  const points = [];
  const uvs = [];
  const indices = [];
  const rows = [[0, 0.18], [0.24, 0.85], [0.54, 1], [0.82, 0.88], [0.94, 0.54], [1, 0.06]];
  for (const [fraction, breadth] of rows) {
    for (const side of [-1, 0, 1]) {
      const spread = side * width * breadth * (side === -1 ? 0.82 : 1);
      points.push(from[0] + dx * fraction + dz / length * spread,
        from[1] + dy * fraction + (1 - Math.abs(side)) * 0.0025 * breadth,
        from[2] + dz * fraction - dx / length * spread);
      uvs.push(0.5 + side * breadth * 0.42, fraction);
    }
  }
  for (let row = 0; row < rows.length - 1; row++) {
    for (let column = 0; column < 2; column++) {
      const a = row * 3 + column;
      indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
    }
  }
  const top = coat(mesh(points, indices, uvs), '#ffffff', 2);
  const colors = top.attributes.color;
  for (let row = 0; row < rows.length; row++) {
    color.set(tint(rows[row][0]));
    for (let side = 0; side < 3; side++) {
      colors.setXYZ(row * 3 + side, color.r, color.g, color.b);
    }
  }
  const underside = top.clone();
  const order = underside.index.array;
  for (let i = 0; i < order.length; i += 3) {
    [order[i], order[i + 2]] = [order[i + 2], order[i]];
  }
  underside.translate(0, -0.0008, 0);
  underside.computeVertexNormals();
  return join([top, underside]);
}

function body() {
  // The tapered back and convex breast are one continuous surface.
  const profile = [
    [-.106, .010, .015, .017], [-.088, .001, .049, .047], [-.056, -.012, .067, .067],
    [-.017, -.022, .071, .073], [.032, -.022, .063, .060], [.072, -.024, .047, .044],
    [.112, -.026, .030, .026], [.145, -.026, .011, .010], [.153, -.026, .001, .001],
  ];
  const points = [];
  const uvs = [];
  const indices = [];
  const sides = 32;
  for (let row = 0; row < profile.length; row++) {
    const [z, y, width, depth] = profile[row];
    for (let side = 0; side <= sides; side++) {
      const angle = side * Math.PI * 2 / sides;
      points.push(Math.sin(angle) * width, y + Math.cos(angle) * depth, z);
      uvs.push(side / sides, 1 - row / (profile.length - 1));
      if (row && side < sides) {
        const a = (row - 1) * (sides + 1) + side;
        indices.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2);
      }
    }
  }
  return coat(mesh(points, indices, uvs), (x, y, z) => {
    if (z > 0.085 && y > -0.028) {
      return '#f2f1eb';
    }
    return y < -0.035 ? '#c6c8ce' : '#9ba7b8';
  }, 0);
}

function wing(outer) {
  const base = outer ? .140 : 0;
  const sections = outer ? [
    [.140, -.039, .054, .011], [.191, -.033, .057, .012],
    [.239, -.017, .040, .006], [.285, .005, .024, -.003],
  ] : [
    [0, -.051, .056, 0], [.037, -.071, .08, .014], [.088, -.065, .094, .017],
    [.140, -.039, .070, .011], [.148, -.039, .061, .010],
  ];
  const points = [];
  const indices = [];
  const uvs = [];
  const chord = 20;
  const row = chord + 1;
  for (const face of [1, -1]) {
    const offset = points.length / 3;
    for (let s = 0; s < sections.length; s++) {
      const [x, leading, trailing, y] = sections[s];
      for (let j = 0; j <= chord; j++) {
        const t = j / chord;
        points.push(x - base, y - t * 0.014 + face * Math.sin(t * Math.PI) * 0.009,
          leading + t * (trailing - leading));
        uvs.push(s / (sections.length - 1), 1 - t);
        if (s < sections.length - 1 && j < chord) {
          const a = offset + s * row + j;
          if (face === 1) {
            indices.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
          } else {
            indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
          }
        }
      }
    }
  }
  const pale = coat(mesh(points, indices, uvs), (localX, y, z) => {
    const x = localX + base;
    if (x > .035 && x < .181 && (Math.abs(z - (.005 - x * .22)) < .012
        || Math.abs(z - (.058 - x * .09)) < .010)) {
      return y > 0 ? '#454755' : '#6e727a';
    }
    return y > 0 ? '#cdd7e3' : '#b9bec5';
  }, 1);
  const layers = [pale];
  if (outer) {
    for (let i = 0; i < 10; i++) {
      const f = i / 9;
      layers.push(feather([.014 + .115 * f, .005 - .006 * f, .024 + .002 * f],
        [.058 + .131 * f, -.013 - .008 * f, .119 - .084 * f], .014 - .005 * f,
        t => t > .71 ? '#8e959e' : '#c2c7cf'));
    }
  } else {
    for (let i = 0; i < 8; i++) {
      const x = .006 + i * .0163;
      layers.push(feather([x, -.001, .042], [x + .020, -.014, .099 + .010 * Math.sin(i * .42)],
        .013, t => t > .65 ? '#adb2bb' : '#eeeeef'));
    }
  }
  return join(layers);
}

function foldedWing(striped = false) {
  const profile = [
    [-.071, .035, .006, .054, .037], [-.048, .045, -.024, .070, .035],
    [-.010, .044, -.047, .078, .030], [.031, .036, -.048, .075, .033],
    [.073, .021, -.045, .066, .034], [.114, .005, -.041, .053, .028],
    [.153, -.015, -.038, .037, .022], [.193, -.029, -.038, .022, .012],
  ];
  const points = [];
  const uvs = [];
  const indices = [];
  const rows = 29;
  const band = 11;
  for (let i = 0; i <= rows; i++) {
    const at = i / rows * (profile.length - 1);
    const index = Math.min(profile.length - 2, Math.floor(at));
    const t = at - index;
    const [z, top, bottom, outside, inside] = profile[index].map((value, field) =>
      value + (profile[index + 1][field] - value) * t);
    for (let j = 0; j <= band; j++) {
      const across = j / band;
      const arc = Math.sin(Math.PI * across) ** .65;
      points.push(inside + (outside - inside) * arc, top + (bottom - top) * across, z);
      uvs.push(across, 1 - i / rows);
      if (i > 0 && j < band) {
        const a = (i - 1) * (band + 1) + j;
        indices.push(a, a + band + 1, a + 1, a + 1, a + band + 1, a + band + 2);
      }
    }
  }
  const right = coat(mesh(points, indices, uvs), (x, y, z) => {
    const axis = z + y * .39;
    if (striped) {
      const stripe = Math.abs(axis - .023) < .015 || Math.abs(axis - .077) < .015;
      return stripe ? '#202433' : '#eef1ff';
    }
    if (z > .120) {
      return '#838b98';
    }
    if (x > .045 && (Math.abs(axis - .032) < .011 || Math.abs(axis - .073) < .011)) {
      return '#535967';
    }
    return '#c3c9d3';
  }, 1);
  return join([right, mirrored(right)]);
}

function mirrored(geometry) {
  const copy = geometry.clone().scale(-1, 1, 1);
  const order = copy.index.array;
  for (let i = 0; i < order.length; i += 3) {
    [order[i], order[i + 1]] = [order[i + 1], order[i]];
  }
  return copy;
}

function headDetails() {
  const parts = [
    oval([0, -.015, -.052], [.0092, .0062, .022], '#353440', undefined, 15, -.25),
    oval([0, -.019, -.054], [.0075, .0032, .018], '#2e2831', undefined, 12, -.18),
    oval([0, -.012, -.043], [.0125, .0075, .013], '#c9c5b5', undefined, 14),
  ];
  const eyes = [];
  for (const side of [-1, 1]) {
    parts.push(
      oval([side * .0322, .008, -.011], [.0053, .0091, .010], '#7e777d', undefined, 15),
      oval([side * .0112, -.0132, -.048], [.0017, .0014, .0024], '#51494a', undefined, 8),
    );
    eyes.push(
      oval([side * .0356, .008, -.011], [.0040, .0068, .0072], '#ae4e25', undefined, 18),
      oval([side * .0378, .008, -.012], [.0030, .0054, .0058], '#dc913f', undefined, 18),
      oval([side * .0400, .0085, -.0125], [.0019, .0035, .0037], '#160f16', undefined, 15),
      oval([side * .0410, .0105, -.0142], [.0007, .0009, .0010], '#e9e3d6', undefined, 8),
    );
  }
  return [join(parts), join(eyes)];
}

function foot() {
  function tendon(coords, radius, tint) {
    const path = new CatmullRomCurve3(coords.map(point => new Vector3(...point)));
    return coat(new TubeGeometry(path, 7, radius, 6, false), tint);
  }
  const parts = [];
  for (const side of [-1, 1]) {
    const x = side * .025;
    parts.push(tendon([[x, -.091, .023], [x, -.113, .035], [x, toeOrigin + .004, .026]], .0044, '#a86373'));
    for (const splay of [-1, 0, 1]) {
      const tip = [x + splay * .011, toeOrigin + .0018, .002 + Math.abs(splay) * .006];
      parts.push(tendon([[x, toeOrigin + .005, .027], [x + splay * .006, toeOrigin + .002, .017], tip],
        .0023, '#a36374'));
      parts.push(tendon([tip, [tip[0] + splay * .001, toeOrigin + .0018, tip[2] - .004],
        [tip[0] + splay * .0012, toeOrigin + .0004, tip[2] - .006]], .00115, '#312732'));
    }
    parts.push(tendon([[x, toeOrigin + .006, .024], [x + side * .005, toeOrigin + .002, .040],
      [x + side * .008, toeOrigin + .002, .048]], .0020, '#935363'));
  }
  return join(parts);
}

export function perchHeight(bird) {
  return -toeOrigin + (bird.rare ? fatFootDrop : 0);
}

export function createPigeonFlock(scene, count) {
  if (scene && !plumageMap) {
    plumageMap = new TextureLoader().load(new URL('./pigeon-plumage.webp', import.meta.url).href);
    plumageMap.colorSpace = SRGBColorSpace;
    plumageMap.anisotropy = 4;
    for (const material of [plumage, neckFeathers]) {
      material.map = material.bumpMap = plumageMap;
    }
  }
  const inner = wing(false);
  const outer = wing(true);
  const [face, eyes] = headDetails();
  const tail = [];
  for (let i = -5; i <= 5; i++) {
    tail.push(feather([i * .004, 0, .006], [i * .0084, -.011, .117 - .0018 * Math.abs(i)],
      .009, t => t > .66 ? '#676a70' : '#ccd2d7'));
  }
  const parts = [
    [body(), plumage, 'body', true],
    [oval([0, .026, -.074], [.044, .073, .047],
      (_, y) => y > -.38 ? '#fffdf4' : '#a2a6aa', 3, 26, -.21),
    neckFeathers, 'neck', true],
    [roundBelly(), plumage, 'belly', true],
    [oval([0, .003, -.007], [.0345, .0329, .040],
      (_, y) => y > 0.30 ? '#b2bed0' : '#a1aab5', 0, 26), plumage, 'head', true],
    [face, skin, 'head'],
    [eyes, glossy, 'head'],
    [join(tail), plumage, 'tail', true],
    [foot(), skin, 'feet'],
    [foldedWing(), plumage, 'folded', true, false],
    [foldedWing(true), plumage, 'folded', false, true],
    [mirrored(inner), plumage, 'left', true], [inner, plumage, 'right', true],
    [mirrored(outer), plumage, 'leftTip', true], [outer, plumage, 'rightTip', true],
  ].map(([geometry, material, joint, varied, striped]) => {
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    const instances = new InstancedMesh(geometry, material, count);
    instances.count = 0;
    instances.name = 'Pigeon ' + joint;
    instances.frustumCulled = false;
    instances.instanceMatrix.setUsage(DynamicDrawUsage);
    scene?.add(instances);
    return { instances, joint, varied, striped, visible: 0 };
  });
  const clip = new Matrix4();
  const view = new Frustum();
  const sphere = new Sphere();
  const target = new Mesh();
  const hits = [];
  const drawPaper = scene && createToiletPaper(scene);

  return {
    bird(number, baseScale = .93 + (number % 11) * .012) {
      const root = new Object3D();
      root.rotation.order = 'YXZ';
      root.scale.setScalar(baseScale);
      const body = new Object3D();
      const belly = new Object3D();
      const neck = new Object3D();
      belly.visible = false;
      const head = new Object3D();
      head.position.set(0, .087, -.105);
      const tail = new Object3D();
      tail.position.set(0, -.024, .114);
      const feet = new Object3D();
      const folded = new Object3D();
      folded.visible = false;
      const wings = [-1, 1].map(side => {
        const shoulder = new Object3D();
        shoulder.rotation.order = 'YXZ';
        shoulder.position.set(side * .045, .019, -.024);
        const wrist = new Object3D();
        wrist.position.set(side * .140, 0, 0);
        shoulder.add(wrist);
        return { shoulder, wrist, side };
      });
      const [left, right] = wings.map(wing => wing.shoulder);
      root.add(body, belly, neck, head, tail, feet, folded, left, right);
      const tint = new Color(['#edf0f5', '#faf5eb', '#dee5ec', '#b9c4d8', '#f5e4d1', '#fbfbff'][number % 6]);
      return { root, baseScale, tint, joints: { body, belly, neck, head, tail, feet, folded, left, right,
        leftTip: wings[0].wrist, rightTip: wings[1].wrist }, wings };
    },
    hit(bird, ray) {
      if (ray.ray.distanceSqToPoint(bird.position) > pigeonBounds(bird) ** 2) {
        return Infinity;
      }
      bird.root.updateMatrixWorld();
      hits.length = 0;
      for (const { instances, joint, striped } of parts) {
        if (!bird.joints[joint].visible || (striped !== undefined && striped !== (bird.breed === 'sprinter'))) {
          continue;
        }
        target.geometry = instances.geometry;
        target.material = instances.material;
        target.matrixWorld.copy(bird.joints[joint].matrixWorld);
        target.raycast(ray, hits);
      }
      return hits.reduce((nearest, hit) => Math.min(nearest, hit.distance), Infinity);
    },
    draw(birds, camera) {
      let resident;
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      view.setFromProjectionMatrix(clip);
      for (const part of parts) {
        part.visible = 0;
      }
      for (const bird of birds) {
        sphere.center.copy(bird.position);
        sphere.radius = pigeonBounds(bird);
        if (bird.breed === 'toilet' && bird.root.visible && (bird.state === 'ground' || bird.state === 'running')
          && camera.position.distanceToSquared(bird.position) < 16 ** 2) {
          sphere.radius = 1.7;
          if (view.intersectsSphere(sphere)) resident = bird;
        }
        if (!bird.root.visible || !view.intersectsSphere(sphere)) {
          continue;
        }
        bird.root.updateMatrixWorld();
        for (const part of parts) {
          const joint = bird.joints[part.joint];
          if (!joint.visible || (part.striped !== undefined && part.striped !== (bird.breed === 'sprinter'))) {
            continue;
          }
          part.instances.setMatrixAt(part.visible, joint.matrixWorld);
          if (part.varied) {
            part.instances.setColorAt(part.visible, part.joint === 'neck'
              ? neckTints[bird.breed] ?? neckTints.common : bird.rare ? rareTint : bird.tint);
          }
          part.visible++;
        }
      }
      drawPaper?.(resident);
      for (const { instances, visible } of parts) {
        instances.count = visible;
        instances.instanceMatrix.needsUpdate = true;
        if (instances.instanceColor) {
          instances.instanceColor.needsUpdate = true;
        }
      }
    },
  };
}
