import {
  ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, Vector3,
} from 'three';
import { bazooka } from './bazooka-rules.js';
import { createRocketAudio } from './rocket-audio.js';

const up = new Vector3(0, 1, 0);

export function createRocketEffects(scene, camera) {
  const audio = createRocketAudio();
  const rockets = new Map();
  const modelPool = [];
  const listenerRight = new Vector3();
  const toRocket = new Vector3();
  let audible = false;

  const parts = [
    [new CylinderGeometry(.06, .075, .29, 10), makeMaterial(0xa8793a), -.25],
    [new ConeGeometry(.075, .15, 10), makeMaterial(0xffd996), -.075],
    [new CylinderGeometry(.082, .082, .05, 10), makeMaterial(0xffb35e), -.39],
    [new CylinderGeometry(.05, 0, .51, 10), new MeshBasicMaterial({
      color: 0xf97130, toneMapped: false, transparent: true, opacity: .58, depthWrite: false,
    }), -.66],
    [new CylinderGeometry(.042, 0, .23, 10), makeMaterial(0xffe298), -.52],
  ];

  function makeMaterial(color) {
    return new MeshBasicMaterial({ color, toneMapped: false });
  }

  function makeModel() {
    const root = new Group();
    root.name = 'Bazooka rocket';
    for (const [geometry, material, offset] of parts) {
      const mesh = new Mesh(geometry, material);
      mesh.position.y = offset;
      root.add(mesh);
    }
    scene.add(root);
    return root;
  }

  function spawn(id, position, heading) {
    const root = modelPool.pop() ?? makeModel();
    root.position.copy(position);
    root.quaternion.setFromUnitVectors(up, heading);
    root.visible = true;
    const rocket = { root, target: position.clone(), voice: undefined, present: true };
    rockets.set(id, rocket);
    return rocket;
  }

  function remove(id) {
    const rocket = rockets.get(id);
    if (rocket) {
      rocket.voice?.stop();
      rocket.root.visible = false;
      modelPool.push(rocket.root);
      rockets.delete(id);
    }
  }

  const position = new Vector3();
  const heading = new Vector3();
  return {
    spawn,
    remove,
    move(id, point) {
      const { root, target } = rockets.get(id);
      root.position.copy(point);
      target.copy(point);
    },
    receive(records) {
      for (const rocket of rockets.values()) {
        rocket.present = false;
      }
      for (const [id, x, y, z, dx, dy, dz] of records) {
        position.set(x, y, z);
        const rocket = rockets.get(id) ?? spawn(id, position, heading.set(dx, dy, dz).normalize());
        rocket.present = true;
        rocket.target.copy(position);
        if (!audible || rocket.root.position.distanceToSquared(position) > 4 ** 2) {
          rocket.root.position.copy(position);
        }
      }
      for (const [id, rocket] of rockets) {
        if (!rocket.present) {
          remove(id);
        }
      }
    },
    setAudible(enabled) {
      audible = enabled;
      if (enabled) {
        audio.prepare();
      } else {
        for (const rocket of rockets.values()) {
          rocket.voice?.stop();
          rocket.voice = undefined;
        }
      }
    },
    update(dt) {
      if (!rockets.size) {
        return;
      }
      listenerRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
      for (const rocket of rockets.values()) {
        const { root, target } = rocket;
        const gap = root.position.distanceTo(target);
        if (gap > 0) {
          root.position.lerp(target, Math.min(1, bazooka.speed * dt / gap));
        }
        if (audible) {
          toRocket.subVectors(root.position, camera.position);
          const distance = toRocket.length();
          const pan = listenerRight.dot(toRocket) / Math.max(1, distance);
          rocket.voice ??= audio.play();
          rocket.voice?.position(distance, pan);
        }
      }
    },
    clear() {
      for (const id of rockets.keys()) {
        remove(id);
      }
    },
  };
}
