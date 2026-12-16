import {
  AdditiveBlending, BoxGeometry, CylinderGeometry, DataTexture, DirectionalLight,
  ExtrudeGeometry, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PerspectiveCamera, PointLight, RGBAFormat, Scene, Shape, SphereGeometry, Sprite,
  SpriteMaterial, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createAlleyShotgunAudio, createAlleyShotgunModel } from './alley-shotgun.js';
import { addFirstPersonHands } from './first-person-hands.js';
import { brushed, easedBox } from './first-person-finishes.js';
import { createGameSound } from './game-audio.js';
import { alleyShotgun } from './weapon-rules.js';

// Bake static parts within each moving group, before attaching the gloves.
// Clone the finishes so the shared world pickup and avatars stay lightweight.
function finishModel(root) {
  const finishes = new Map();
  function batch(group) {
    const batches = new Map();
    for (const child of [...group.children]) {
      if (child.isGroup) {
        batch(child);
        continue;
      }
      const { material, geometry } = child;
      if (!material.isMeshStandardMaterial) continue;
      if (!finishes.has(material)) {
        const surface = material.clone();
        surface.map = brushed;
        surface.roughnessMap = brushed;
        surface.roughness = Math.min(1, surface.roughness + .1);
        surface.emissiveIntensity = 0;
        finishes.set(material, surface);
      }
      let vertices = geometry;
      if (geometry instanceof BoxGeometry) {
        const { width, height, depth } = geometry.parameters;
        vertices = easedBox(width, height, depth);
      }
      if (vertices.index) vertices = vertices.toNonIndexed();
      child.updateMatrix();
      vertices.applyMatrix4(child.matrix);
      if (!batches.has(material)) batches.set(material, []);
      batches.get(material).push(vertices);
      group.remove(child);
    }
    for (const [material, parts] of batches) {
      group.add(new Mesh(parts.length === 1 ? parts[0] : mergeGeometries(parts), finishes.get(material)));
    }
  }
  batch(root);
  return root;
}

function makeViewmodel() {
  const mesh = new Group();
  const batches = new Map();
  const matte = new MeshStandardMaterial({ color: 0x424950, roughness: 0.48, metalness: 0.34 });
  const gunmetal = new MeshStandardMaterial({ color: 0x65717a, roughness: 0.39, metalness: 0.54 });
  const polymer = new MeshStandardMaterial({ color: 0x363a39, roughness: 0.73, metalness: 0.10 });
  const recess = new MeshStandardMaterial({ color: 0x0b0e11, roughness: 0.88, metalness: 0.07 });
  const edges = new MeshStandardMaterial({ color: 0x657177, roughness: 0.42, metalness: 0.59 });
  const glass = new MeshStandardMaterial({ color: 0x6db1b7, roughness: .19, metalness: .26,
    transparent: true, opacity: .32, depthWrite: false });
  for (const surface of [matte, gunmetal, polymer, edges]) {
    surface.map = brushed;
    surface.roughnessMap = brushed;
  }

  function piece(geometry, material, x, y, z, rx = 0, ry = 0, rz = 0) {
    let vertices = geometry;
    if (geometry.index) {
      vertices = geometry.toNonIndexed();
      geometry.dispose();
    }
    vertices.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    if (!batches.has(material)) {
      batches.set(material, []);
    }
    batches.get(material).push(vertices);
  }

  function block(material, x, y, z, width, height, length, rz = 0) {
    piece(easedBox(width, height, length), material, x, y, z, 0, 0, rz);
  }

  function shell(material, outline, width, x = 0, y = 0, z = 0, bevel = 0.0025) {
    const shape = new Shape();
    shape.moveTo(...outline[0]);
    for (const point of outline.slice(1)) {
      shape.lineTo(...point);
    }
    shape.closePath();
    const body = new ExtrudeGeometry(shape, {
      depth: width, bevelEnabled: true, bevelSegments: 1, steps: 1,
      bevelThickness: bevel, bevelSize: bevel, curveSegments: 1,
    });
    const { uv, position, normal } = body.attributes;
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, (Math.abs(normal.getX(i)) > .7 ? position.getZ(i) : position.getX(i)) * 7,
        (Math.abs(normal.getY(i)) > .7 ? position.getZ(i) : position.getY(i)) * 7);
    }
    piece(body, material, x - width / 2, y, z, 0, Math.PI / 2);
  }

  function cylinder(material, x, y, z, radius, length, aroundX = Math.PI / 2) {
    piece(new CylinderGeometry(radius, radius, length, 12), material, x, y, z, aroundX);
  }

  shell(matte, [
    [-0.134, -0.027], [-0.126, 0.031], [-0.109, 0.046], [0.143, 0.046],
    [0.160, 0.022], [0.160, -0.023], [0.140, -0.034], [-0.090, -0.034],
  ], 0.079);
  shell(matte, [
    [-0.115, -0.031], [0.148, -0.030], [0.142, -0.081], [0.050, -0.096],
    [0.013, -0.082], [-0.043, -0.073], [-0.073, -0.066], [-0.112, -0.061],
  ], 0.073);
  block(gunmetal, 0, 0.047, -0.010, 0.068, 0.009, 0.270);
  block(edges, 0.039, -0.031, -0.038, 0.003, 0.003, 0.235);
  block(gunmetal, -0.041, 0.004, -0.031, 0.004, 0.021, 0.137);
  block(recess, -0.044, 0.009, -0.036, 0.003, 0.018, 0.087);
  block(matte, -0.047, 0.002, -0.038, 0.004, 0.010, 0.092);
  for (const z of [-0.127, -0.090, 0.070]) {
    piece(new CylinderGeometry(0.0068, 0.0068, 0.081, 10), gunmetal, 0, -0.045, z, 0, 0, Math.PI / 2);
  }
  block(edges, -0.047, 0.019, 0.072, 0.002, 0.004, 0.019);

  shell(matte, [
    [0.155, -0.035], [0.155, 0.036], [0.181, 0.045], [0.438, 0.044],
    [0.462, 0.028], [0.462, -0.031], [0.439, -0.045], [0.174, -0.045],
  ], 0.071);
  block(gunmetal, 0, 0.043, -0.306, 0.069, 0.010, 0.300);
  for (let index = 0; index < 21; index++) {
    const z = 0.126 - index * 0.0266;
    block(index % 6 === 0 ? gunmetal : matte, 0, 0.052, z, 0.073, 0.010, 0.015);
  }
  for (let index = 0; index < 6; index++) {
    const z = -0.193 - index * 0.041;
    for (const side of [-1, 1]) {
      block(recess, side * 0.037, 0.011, z, 0.003, 0.012, 0.028);
      block(gunmetal, side * 0.037, -0.023, z, 0.003, 0.006, 0.025);
    }
  }
  cylinder(gunmetal, 0, 0.012, -0.475, 0.020, 0.103);
  cylinder(matte, 0, 0.012, -0.548, 0.024, 0.059);
  cylinder(edges, 0, 0.012, -0.526, 0.025, 0.006);

  shell(polymer, [
    [-0.328, -0.092], [-0.332, 0.019], [-0.291, 0.037], [-0.128, 0.022],
    [-0.123, -0.022], [-0.196, -0.034], [-0.271, -0.092],
  ], 0.067);
  shell(recess, [
    [-0.341, -0.096], [-0.340, 0.021], [-0.319, 0.024],
    [-0.316, -0.086], [-0.322, -0.098],
  ], 0.072);
  block(gunmetal, 0, 0.025, 0.206, 0.059, 0.012, 0.112);
  shell(polymer, [
    [-0.101, -0.066], [-0.052, -0.062], [-0.076, -0.190],
    [-0.100, -0.203], [-0.131, -0.185],
  ], 0.044);
  shell(polymer, [
    [0.018, -0.071], [0.099, -0.068], [0.104, -0.148],
    [0.130, -0.217], [0.102, -0.231], [0.039, -0.219], [0.018, -0.178],
  ], 0.060);
  shell(gunmetal, [
    [0.032, -0.215], [0.119, -0.225], [0.130, -0.218],
    [0.135, -0.235], [0.112, -0.240], [0.036, -0.227],
  ], 0.065);
  for (const x of [-0.032, 0.032]) {
    for (let index = 0; index < 3; index++) {
      block(matte, x, -0.137, -0.033 - 0.019 * index, 0.003, 0.071, 0.009);
    }
  }

  block(gunmetal, 0, 0.065, -0.067, 0.059, 0.021, 0.083);
  block(matte, 0, 0.135, -0.073, 0.062, 0.009, 0.056);
  block(matte, -0.028, 0.104, -0.073, 0.008, 0.064, 0.056);
  block(matte, 0.028, 0.104, -0.073, 0.008, 0.064, 0.056);
  block(glass, 0, 0.105, -0.094, 0.050, 0.052, 0.004);
  block(edges, -0.030, 0.126, -0.073, 0.003, 0.006, 0.043);

  for (const [material, pieces] of batches) {
    mesh.add(new Mesh(mergeGeometries(pieces), material));
    for (const geometry of pieces) {
      geometry.dispose();
    }
  }
  const reticle = new Mesh(
    new SphereGeometry(0.0025, 8, 6),
    new MeshBasicMaterial({ color: 0xff5b39, toneMapped: false }),
  );
  reticle.position.set(0, 0.106, -0.089);
  mesh.add(reticle);
  return mesh;
}

function flashTexture() {
  const size = 48;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size * 2 - 1;
      const dy = (y + 0.5) / size * 2 - 1;
      const angle = Math.atan2(dy, dx);
      const radius = Math.hypot(dx, dy);
      const star = 0.22 + 0.27 * Math.abs(Math.cos(angle * 2.5 + 0.7)) ** 6;
      const core = Math.max(0, 1 - radius / 0.43);
      const fringe = Math.max(0, 1 - radius / (star + 0.31)) ** 2;
      const offset = (y * size + x) * 4;
      pixels[offset] = 255;
      pixels[offset + 1] = 102 + Math.round(core * 153);
      pixels[offset + 2] = 30 + Math.round(core * 224);
      pixels[offset + 3] = Math.min(255, 232 * core + 130 * fringe);
    }
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

function shotSound(launcher = false) {
  return createGameSound(launcher ? .33 : .155, (data, sampleRate) => {
    let seed = 8917;
    let tail = 0;
    for (let index = 0; index < data.length; index++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const noise = seed / 2147483648;
      const t = index / sampleRate;
      tail = 0.8 * tail + noise * 0.2;
      data[index] = launcher ? (tail * Math.exp(-t * 14)
        + Math.sin(t * Math.PI * 100) * Math.exp(-t * 19)) * .65 * Math.min(1, t * 420)
        : (noise * Math.exp(-t * 105) * 0.53
        + tail * Math.exp(-t * 29) * 0.37
        + Math.sin(t * Math.PI * 132) * Math.exp(-t * 43) * 0.24)
        * Math.min(1, t * 1250);
    }
  }, 0.26);
}

function makeBazookaViewmodel() {
  const model = new Group();
  const casing = new MeshStandardMaterial({ color: 0x55736a, roughness: .52, metalness: .45 });
  const trim = new MeshStandardMaterial({ color: 0xe7a650, roughness: .53, metalness: .28 });
  const rubber = new MeshStandardMaterial({ color: 0x20292b, roughness: .85 });

  function part(geometry, material, x, y, z, rotation = 0) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rotation;
    model.add(mesh);
  }

  const tube = (material, radius, length, z) =>
    part(new CylinderGeometry(radius, radius, length, 20), material, 0, 0, z, Math.PI / 2);
  tube(casing, .074, .83, -.21);
  tube(rubber, .097, .075, -.604);
  tube(trim, .09, .034, -.54);
  tube(trim, .086, .042, -.37);
  tube(rubber, .091, .12, .18);
  tube(rubber, .068, .012, -.648);
  part(new BoxGeometry(.079, .064, .11), casing, 0, .068, -.15);
  part(new BoxGeometry(.041, .016, .04), trim, 0, .102, -.16);
  part(new BoxGeometry(.065, .14, .07), rubber, 0, -.11, .025, -.18);
  return model;
}

function makeCompactViewmodel(weapon) {
  const short = weapon === 'sidearm';
  const pump = weapon === 'scatter';
  const base = new Group();
  const metal = new MeshStandardMaterial({ color: pump ? 0x493e34 : 0x313b45, roughness: .48, metalness: .52 });
  const plastic = new MeshStandardMaterial({ color: 0x252820, roughness: .83 });
  const steel = new MeshStandardMaterial({ color: 0x626b71, roughness: .52, metalness: .55 });
  const end = short ? -.25 : pump ? -.63 : -.43;
  function block(material, w, h, d, x, y, z, tilt = 0) {
    const part = new Mesh(new BoxGeometry(w, h, d), material);
    part.position.set(x, y, z);
    part.rotation.x = tilt;
    base.add(part);
    return part;
  }
  block(metal, short ? .062 : .087, short ? .06 : .093, -end + .075, 0, 0, end * .5);
  block(plastic, .062, .137, .083, 0, -.082, .032, -.20);
  block(steel, .058, .018, .038, 0, .039, end + .021);
  block(steel, .065, .015, .031, 0, .042, .016);
  if (pump) {
    block(plastic, .114, .089, .173, 0, -.043, -.365);
    block(plastic, .079, .108, .174, 0, -.035, .154);
  } else if (!short) {
    block(plastic, .068, .139, .094, 0, -.117, -.151, -.15);
    block(metal, .043, .040, .117, 0, -.004, end - .020);
  }
  return base;
}

export function createRifle() {
  const scene = new Scene();
  const camera = new PerspectiveCamera(55, 1, 0.032, 5);
  const model = new Group();
  const weapons = { carbine: makeViewmodel() };
  let selected = 'carbine';
  addFirstPersonHands('carbine', weapons.carbine);
  model.add(weapons.carbine);
  const ready = new Vector3(.206, -.153, -.700);
  const launcherReady = new Vector3(.212, -.147, -.766);
  const flash = new Sprite(new SpriteMaterial({
    map: flashTexture(),
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    toneMapped: false,
  }));
  const spark = new PointLight(0xffb366, 0, 0.68, 2);
  flash.position.set(0, 0.012, -0.594);
  spark.position.copy(flash.position);
  flash.scale.setScalar(0.16);
  flash.visible = false;
  model.add(flash, spark);
  scene.add(model, new HemisphereLight(0xf7eee1, 0x7c7770, 1.8));
  const key = new DirectionalLight(0xfff3df, 2.6);
  key.position.set(-1.6, 1.8, 0.8);
  const rim = new DirectionalLight(0xb9d6ff, 1.0);
  rim.position.set(-1.5, 0.8, -1.6);
  scene.add(key, rim);
  const playShot = shotSound();
  const playLaunch = shotSound(true);
  const alleyAudio = createAlleyShotgunAudio();
  const shellFeedPosition = new Vector3();
  let alleyModel;
  let poseAlleySupport;
  let pumpElapsed = alleyShotgun.pumpEnd;
  let translation = 0;
  let rotation = 0;
  let flashRemaining = 0;
  let reloadRemaining = 0;
  let phase = 0;
  let stride = 0;
  let pulse = 0;

  function animateAlleyShotgun(seconds) {
    const { pump, shell } = alleyModel;
    const { pumpStart, pumpBack, pumpEnd, reload: duration } = alleyShotgun;
    const previous = pumpElapsed;
    pumpElapsed = Math.min(pumpEnd, previous + seconds);
    if (previous < pumpStart && pumpElapsed >= pumpStart) alleyAudio.open();
    if (previous < pumpEnd && pumpElapsed >= pumpEnd) alleyAudio.close();
    const slide = pumpElapsed < pumpBack ? (pumpElapsed - pumpStart) / (pumpBack - pumpStart)
      : (pumpEnd - pumpElapsed) / (pumpEnd - pumpBack);
    const stroke = Math.max(0, slide);
    pump.position.z = .13 * stroke;
    const insertion = duration - reloadRemaining;
    const feed = Math.min(1, Math.max(0, (insertion - .38) / .78));
    shellFeedPosition.set(-.13 + feed * .104, -.18 + feed * .113, -.071);
    shell.visible = reloadRemaining > 0 && insertion > .38 && insertion < 1.16;
    if (shell.visible) {
      shell.position.copy(shellFeedPosition);
      shell.rotation.set(.53, -.7 + feed * .7, .42);
    } else if (pumpElapsed >= pumpBack && pumpElapsed < pumpEnd) {
      const eject = (pumpElapsed - pumpBack) / (pumpEnd - pumpBack);
      shell.visible = true;
      shell.position.set(-.056 - eject * .28, .012 + Math.sin(eject * Math.PI) * .095, -.047 + eject * .10);
      shell.rotation.set(eject * 7, eject * 5, .27);
    }
    if (reloadRemaining > 0) {
      if (insertion < .96 && insertion + seconds >= .96) alleyAudio.shell();
      if (reloadRemaining <= seconds) alleyAudio.close();
    }
    poseAlleySupport(shellFeedPosition, reloadRemaining > 0 ? insertion : 0);
  }

  function update(dt, movement = 0) {
    const seconds = Math.min(0.08, Math.max(0, dt));
    const move = Math.min(1, Math.max(0, movement));
    const alley = selected === 'alleyShotgun';
    const rest = selected === 'bazooka' ? launcherReady : ready;
    const reload = Math.sin(Math.PI * reloadRemaining / (alley ? alleyShotgun.reload : .78));
    if (alley) animateAlleyShotgun(Math.max(0, dt));
    stride += (move - stride) * (1 - Math.exp(-seconds * 9));
    phase += seconds * (2 + stride * 9);
    translation *= Math.exp(-seconds * 19);
    rotation *= Math.exp(-seconds * 15);
    flashRemaining = Math.max(0, flashRemaining - seconds);
    reloadRemaining = Math.max(0, reloadRemaining - (alley ? Math.max(0, dt) : seconds));
    model.position.set(
      rest.x + Math.sin(phase) * (0.002 + 0.006 * stride) + reload * 0.028,
      rest.y + Math.cos(phase * 2) * (0.002 + 0.005 * stride) - reload * (alley ? .083 : .14),
      rest.z + translation,
    );
    model.rotation.set(-0.043 + rotation - reload * 0.25, 0.119 + reload * 0.20, (alley ? -.22 : -.07) - reload * 0.12);
    flash.visible = flashRemaining > 0;
    flash.material.opacity = Math.min(1, flashRemaining * 26);
    spark.intensity = flashRemaining * 7;
  }

  function resetAction() {
    reloadRemaining = flashRemaining = rotation = translation = 0;
    pumpElapsed = alleyShotgun.pumpEnd;
    flash.visible = false;
  }

  update(0);
  return {
    scene,
    camera,
    update,
    setWeapon(weapon) {
      if (weapon === selected) {
        return;
      }
      model.remove(weapons[selected]);
      if (!weapons[weapon]) {
        if (weapon === 'alleyShotgun') {
          alleyModel = createAlleyShotgunModel(true);
          weapons[weapon] = finishModel(alleyModel.root);
          poseAlleySupport = addFirstPersonHands(weapon, alleyModel.root, alleyModel.pump);
        } else {
          weapons[weapon] = finishModel(weapon === 'bazooka' ? makeBazookaViewmodel() : makeCompactViewmodel(weapon));
          addFirstPersonHands(weapon, weapons[weapon]);
        }
      }
      model.add(weapons[weapon]);
      selected = weapon;
      flash.position.y = weapon === 'alleyShotgun' ? .021 : .012;
      flash.position.z = {
        sidearm: -.268, compact: -.51, carbine: -.594, scatter: -.65, bazooka: -.66, alleyShotgun: -.676,
      }[weapon];
      spark.position.copy(flash.position);
      resetAction();
      update(0);
    },
    playNearby(distance, weapon, pan) {
      if (distance < 23) {
        const play = weapon === 'alleyShotgun' ? alleyAudio.blast : weapon === 'bazooka' ? playLaunch : playShot;
        play(Math.max(.07, .62 * (1 - distance / 23)), pan);
      }
    },
    playPickup: alleyAudio.pickup,
    shoot(weapon = selected) {
      if (!model.visible) {
        return false;
      }
      const launcher = weapon === 'bazooka';
      const alley = weapon === 'alleyShotgun';
      const play = alley ? alleyAudio.blast : launcher ? playLaunch : playShot;
      play();
      if (weapon !== selected) return true;
      reloadRemaining = 0;
      if (alley) pumpElapsed = 0;
      translation = Math.min(0.092, translation + (launcher ? .087 : alley ? .073 : .048));
      rotation = Math.min(0.14, rotation + (launcher ? .132 : alley ? .098 : .058));
      flashRemaining = 0.051;
      flash.visible = true;
      flash.material.opacity = 1;
      flash.material.rotation = (++pulse * 2.39996) % (Math.PI * 2);
      flash.scale.setScalar((launcher ? .24 : alley ? .22 : .14) + 0.036 * (pulse % 3));
      return true;
    },
    reload(secondsLeft) {
      if (selected === 'alleyShotgun') {
        reloadRemaining = Math.min(secondsLeft ?? alleyShotgun.reload, alleyShotgun.reload);
        if (reloadRemaining >= alleyShotgun.reload - .1) alleyAudio.open();
      } else {
        reloadRemaining = .78;
      }
      flashRemaining = 0;
      flash.visible = false;
    },
    cancelReload() {
      reloadRemaining = 0;
    },
    resetAction,
    setVisible(visible) {
      model.visible = visible;
    },
  };
}
