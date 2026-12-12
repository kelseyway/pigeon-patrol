import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, DynamicDrawUsage, Group,
  LineBasicMaterial, LineSegments, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points,
  PointsMaterial, RingGeometry, SphereGeometry, TorusGeometry, Vector3,
} from 'three';
import { createGameSound } from './game-audio.js';
import { alleyPickupPosition, alleyShotgun } from './weapon-rules.js';

const teal = new MeshStandardMaterial({ color: 0x14545b, metalness: .45, roughness: .42,
  emissive: 0x104a4f, emissiveIntensity: .22 });
const orange = new MeshStandardMaterial({ color: 0xe16d26, metalness: .13, roughness: .54,
  emissive: 0xb03408, emissiveIntensity: .25 });
const dark = new MeshStandardMaterial({ color: 0x25282e, metalness: .48, roughness: .39 });
const brass = new MeshStandardMaterial({ color: 0xe7b561, metalness: .58, roughness: .32 });
const glove = new MeshStandardMaterial({ color: 0x454744, roughness: .88 });
const light = new MeshBasicMaterial({ color: 0xffda84 });

function piece(parent, material, geometry, x, y, z) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

const block = (parent, material, x, y, z, w, h, d) =>
  piece(parent, material, new BoxGeometry(w, h, d), x, y, z);

function tube(parent, material, y, z, radius, length) {
  const mesh = piece(parent, material, new CylinderGeometry(radius, radius, length, 12), 0, y, z);
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

export function createAlleyShotgunModel(firstPerson = false) {
  const root = new Group();
  root.name = 'Alley shotgun';
  block(root, teal, 0, 0, -.045, .10, .094, .27);
  block(root, dark, 0, .047, -.053, .075, .013, .233);
  block(root, brass, -.051, .006, -.06, .005, .037, .092);
  block(root, dark, -.055, .005, -.058, .004, .018, .068);
  for (const side of [-1, 1]) {
    block(root, orange, side * .051, -.020, .031, .004, .012, .05).rotation.x = -.44;
  }
  block(root, teal, 0, -.035, .189, .075, .09, .23).rotation.x = .15;
  block(root, orange, 0, -.043, .274, .077, .106, .039);
  block(root, dark, 0, -.082, .044, .061, .13, .071).rotation.x = -.26;
  block(root, brass, 0, -.051, -.057, .078, .014, .088);
  tube(root, dark, .021, -.40, .028, .49);
  tube(root, brass, .021, -.646, .035, .029);
  tube(root, dark, .021, -.663, .019, .008);
  tube(root, teal, -.042, -.357, .022, .37);
  tube(root, brass, -.042, -.544, .025, .024);
  block(root, light, 0, .056, -.602, .012, .017, .025);

  const pump = new Group();
  pump.name = 'Alley shotgun pump';
  root.add(pump);
  block(pump, orange, 0, -.043, -.396, .107, .072, .19);
  for (let i = 0; i < 6; i++) {
    block(pump, dark, 0, -.046, -.468 + i * .03, .114, .079, .009);
  }
  const shell = new Group();
  shell.name = 'Alley shotgun shell';
  root.add(shell);
  shell.visible = false;
  if (firstPerson) {
    tube(shell, orange, 0, 0, .013, .048);
    tube(shell, brass, 0, .024, .014, .013);
    piece(pump, glove, new SphereGeometry(1, 10, 8).scale(.057, .053, .081), -.039, -.092, -.376);
    piece(root, glove, new SphereGeometry(1, 10, 8).scale(.049, .068, .072), .028, -.102, .048);
  }
  return { root, pump, shell };
}

export function createAlleyPickup(scene) {
  const root = new Group();
  root.name = 'Alley shotgun pickup';
  root.position.copy(alleyPickupPosition);
  const { root: display } = createAlleyShotgunModel();
  display.scale.setScalar(1.2);
  display.position.z = .18;
  const cradle = new Group();
  cradle.add(display);
  root.add(cradle);
  const baseY = -alleyPickupPosition.y;
  piece(root, dark, new CylinderGeometry(.30, .36, .055, 8), 0, baseY + .033, 0);
  piece(root, teal, new CylinderGeometry(.20, .27, .06, 8), 0, baseY + .071, 0);
  const ring = piece(root, light, new TorusGeometry(.255, .009, 6, 24), 0, baseY + .058, 0);
  ring.rotation.x = Math.PI / 2;
  const halo = piece(root, new MeshBasicMaterial({
    color: 0xffa53f, transparent: true, blending: AdditiveBlending, opacity: .5, depthWrite: false,
  }), new RingGeometry(.31, .44, 32), 0, baseY + .007, 0);
  halo.rotation.x = -Math.PI / 2;
  scene.add(root);
  return {
    update(available, now) {
      root.visible = available;
      if (available) {
        cradle.rotation.y = Math.PI / 2 + Math.sin(now * 1.9) * .28;
        cradle.rotation.z = -.16;
        cradle.position.y = Math.sin(now * 3.4) * .046;
        halo.material.opacity = .27 + Math.sin(now * 3.4) * .12;
      }
    },
  };
}

export function createAlleyShotgunAudio() {
  const blast = createGameSound(.24, (data, rate) => {
    let seed = 8071;
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const noise = seed / 2147483648;
      low += (noise - low) * .12;
      data[i] = (noise * .46 * Math.exp(-t * 100) + low * .66 * Math.exp(-t * 23)
        + Math.sin(Math.PI * 2 * (99 * t - 80 * t * t)) * .48 * Math.exp(-t * 29)) * Math.min(1, t * 1500);
    }
  }, .35);

  function action(pitch, seconds, volume) {
    return createGameSound(seconds, (data, rate) => {
      let seed = 9263;
      for (let i = 0; i < data.length; i++) {
        const t = i / rate;
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        const scrape = seed / 2147483648 * (.26 + .17 * Math.sin(t * 840));
        const ring = Math.sin(t * pitch * Math.PI * 2) * .38 + Math.sin(t * pitch * 14.8) * .12;
        data[i] = (scrape + ring) * Math.exp(-t * 37) * Math.min(1, t * 1500);
      }
    }, volume);
  }
  const pickup = createGameSound(.39, (data, rate) => {
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      const note = Math.min(2, Math.floor(t / .072));
      const age = t - .072 * note;
      const pitch = [440, 587, 785][note];
      data[i] = (Math.sin(t * pitch * Math.PI * 2) + .21 * Math.sin(t * pitch * Math.PI * 4.02))
        * Math.min(1, age * 460) * Math.exp(-age * 17) * .58;
    }
  }, .16);
  return { blast, pickup, open: action(540, .14, .18), close: action(355, .125, .21), shell: action(890, .10, .12) };
}

export function createAlleyPelletEffects(scene) {
  const lines = new Float32Array(alleyShotgun.pellets * 6);
  const impacts = new Float32Array(alleyShotgun.pellets * 3);
  const lineGeometry = new BufferGeometry();
  const impactGeometry = new BufferGeometry();
  lineGeometry.setAttribute('position', new BufferAttribute(lines, 3).setUsage(DynamicDrawUsage));
  impactGeometry.setAttribute('position', new BufferAttribute(impacts, 3).setUsage(DynamicDrawUsage));
  const material = { transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false };
  const streaks = new LineSegments(lineGeometry, new LineBasicMaterial({ ...material, color: 0xffc77a }));
  const sparks = new Points(impactGeometry, new PointsMaterial({ ...material, size: .075, color: 0xffd49a }));
  streaks.name = 'Alley shotgun pellet trails';
  sparks.name = 'Alley shotgun pellet impacts';
  streaks.frustumCulled = sparks.frustumCulled = false;
  streaks.visible = sparks.visible = false;
  scene.add(streaks, sparks);
  const point = new Vector3();
  const start = new Vector3();
  let remaining = 0;
  return {
    flash(muzzle, paths) {
      let lineCount = 0;
      let impactCount = 0;
      for (const path of paths) {
        point.fromArray(path.point);
        if (point.distanceToSquared(muzzle) > .65 ** 2) {
          start.copy(muzzle).lerp(point, .09).toArray(lines, lineCount);
          point.toArray(lines, lineCount + 3);
          lineCount += 6;
        }
        if (path.impact) {
          point.lerp(muzzle, .006).toArray(impacts, impactCount);
          impactCount += 3;
        }
      }
      lineGeometry.setDrawRange(0, lineCount / 3);
      impactGeometry.setDrawRange(0, impactCount / 3);
      lineGeometry.attributes.position.needsUpdate = impactGeometry.attributes.position.needsUpdate = true;
      remaining = .13;
      streaks.visible = lineCount > 0;
      sparks.visible = impactCount > 0;
      streaks.material.opacity = .65;
      sparks.material.opacity = .9;
    },
    update(dt) {
      if (remaining <= 0) return;
      remaining -= dt;
      streaks.material.opacity = MathUtils.clamp((remaining - .06) * 9, 0, .65);
      sparks.material.opacity = MathUtils.clamp(remaining * 7, 0, .9);
      if (remaining <= 0) streaks.visible = sparks.visible = false;
    },
    reset() {
      remaining = 0;
      streaks.visible = sparks.visible = false;
    },
  };
}
