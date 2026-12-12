import * as THREE from 'three';
import { createGameSound } from './game-audio.js';

const capacity = 144;
const shardsPerBurst = 32;
const glassTints = [0x9dc4c9, 0xcde4e8, 0x79aab8, 0xe1eeee, 0xa9c8cc]
  .map(tint => new THREE.Color(tint));

function shardGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.58, -0.37,  0.026,  0.55, -0.28,  0.026,  0.14, 0.69,  0.026,
    -0.58, -0.37, -0.026,  0.55, -0.28, -0.026,  0.14, 0.69, -0.026,
  ], 3));
  geometry.setIndex([
    0, 1, 2, 5, 4, 3,
    3, 4, 1, 3, 1, 0,
    4, 5, 2, 4, 2, 1,
    5, 3, 0, 5, 0, 2,
  ]);
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

export function createGlassEffects(scene) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0.24,
    roughness: 0.17,
    emissive: 0x98b9c4,
    emissiveIntensity: 0.06,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new THREE.InstancedMesh(shardGeometry(), material, capacity);
  mesh.name = 'Glass fragments';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  for (let i = 0; i < capacity; i++) {
    mesh.setColorAt(i, glassTints[i % glassTints.length]);
  }
  scene.add(mesh);

  const shards = Array.from({ length: capacity }, () => ({
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    rotation: new THREE.Euler(),
    spin: new THREE.Vector3(),
    size: 0, width: 0, life: 0, floor: 0,
  }));
  const pose = new THREE.Object3D();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const facing = new THREE.Vector3();
  const across = new THREE.Vector3();
  const along = new THREE.Vector3();
  let cursor = 0;
  const sound = createGameSound(0.24, (data, sampleRate) => {
    let previousNoise = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / sampleRate;
      const noise = Math.random() * 2 - 1;
      const scatter = Math.sin(t * 182) ** 4 * Math.exp(-t * 19);
      const ring = Math.sin(t * 22240) + 0.35 * Math.sin(t * 34380);
      data[i] = (noise - previousNoise) * (0.11 * Math.exp(-t * 105) + 0.075 * scatter)
        + 0.045 * ring * Math.exp(-t * 29);
      previousNoise = noise;
    }
  });
  let lastSound = -Infinity;

  function playShatter() {
    if (performance.now() - lastSound < 75) {
      return;
    }
    lastSound = performance.now();
    sound();
  }

  function drawShards() {
    let active = 0;
    for (const shard of shards) {
      if (shard.life <= 0) {
        continue;
      }
      const size = shard.size * Math.min(1, shard.life * 6);
      pose.position.copy(shard.position);
      pose.rotation.copy(shard.rotation);
      pose.scale.set(size * shard.width, size, size);
      pose.updateMatrix();
      mesh.setMatrixAt(active++, pose.matrix);
    }
    mesh.count = active;
    mesh.visible = active > 0;
    if (active > 0) {
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, active * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    burst(point, normal, floorHeight = 0, impactDirection) {
      facing.set(normal?.x ?? 0, normal?.y ?? 0, normal?.z ?? 0);
      if (facing.lengthSq() < 0.001) {
        facing.set(0, 0, 1);
      }
      facing.normalize();
      if (impactDirection && facing.dot(impactDirection) < 0) {
        facing.negate();
      }
      across.crossVectors(Math.abs(facing.y) < 0.9 ? up : xAxis, facing).normalize();
      along.crossVectors(facing, across);
      for (let i = 0; i < shardsPerBurst; i++) {
        const shard = shards[cursor];
        cursor = (cursor + 1) % capacity;
        const angle = Math.random() * Math.PI * 2;
        const spread = 0.07 + Math.random() * 0.5;
        const u = Math.cos(angle);
        const v = Math.sin(angle);
        shard.size = 0.012 + Math.random() ** 1.4 * 0.1;
        shard.width = 0.62 + Math.random() * 0.88;
        shard.life = 0.86 + Math.random() * 0.85;
        shard.floor = floorHeight + 0.014 + shard.size * 0.21;
        shard.position.copy(point)
          .addScaledVector(across, u * spread)
          .addScaledVector(along, v * spread * 1.25);
        shard.position.y = Math.max(shard.position.y, shard.floor);
        const push = 0.45 + Math.random() * 2.2;
        shard.velocity.copy(facing).multiplyScalar(i % 6 === 0 ? -push * 0.6 : push)
          .addScaledVector(across, u * (0.35 + Math.random() * 1.8))
          .addScaledVector(along, v * (0.42 + Math.random() * 1.85));
        shard.velocity.y += 0.38 + Math.random();
        shard.rotation.set(Math.random() * 6.28, Math.random() * 6.28, angle);
        shard.spin.set((Math.random() - 0.5) * 24, (Math.random() - 0.5) * 24, (Math.random() - 0.5) * 24);
      }
      drawShards();
      playShatter();
    },
    update(dt) {
      if (!mesh.visible || !Number.isFinite(dt) || dt <= 0) {
        return;
      }
      const step = Math.min(dt, 0.065);
      const floorDrag = Math.exp(-step * 7);
      for (const shard of shards) {
        if (shard.life <= 0) {
          continue;
        }
        const { position, rotation, spin, velocity, floor } = shard;
        shard.life -= dt;
        velocity.y -= 9.4 * step;
        position.addScaledVector(velocity, step);
        if (position.y <= floor) {
          position.y = floor;
          velocity.y = velocity.y < -0.48 ? -velocity.y * 0.24 : 0;
          velocity.x *= floorDrag;
          velocity.z *= floorDrag;
          spin.multiplyScalar(floorDrag);
        }
        rotation.set(rotation.x + spin.x * step, rotation.y + spin.y * step, rotation.z + spin.z * step);
      }
      drawShards();
    },
    reset() {
      for (const shard of shards) {
        shard.life = 0;
      }
      cursor = 0;
      mesh.visible = false;
      mesh.count = 0;
    },
  };
}
