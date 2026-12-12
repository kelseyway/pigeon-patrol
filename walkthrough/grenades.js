import * as THREE from 'three';
import { createGameSound } from './game-audio.js';

import {
  createGrenadeBody, createGrenadeMotion, grenadeRadius, grenadeRechargeSeconds, grenadeStock, grenadeThrowInterval,
} from './grenade-motion.js';

const particleCapacity = 192;

export function createGrenades({ scene, camera, collider, onExplode, onImpact }) {
  const casing = new THREE.MeshStandardMaterial({ color: 0x465137, roughness: 0.76, metalness: 0.28 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x706d5a, roughness: 0.42, metalness: 0.78 });
  const bodyGeometry = new THREE.SphereGeometry(0.072, 12, 8);
  const capGeometry = new THREE.CylinderGeometry(0.028, 0.034, 0.039, 10);
  const bandGeometry = new THREE.TorusGeometry(0.071, 0.005, 4, 12);
  const leverGeometry = new THREE.BoxGeometry(0.021, 0.12, 0.013);
  const ringGeometry = new THREE.TorusGeometry(0.020, 0.003, 4, 10);
  function makeModel() {
    const root = new THREE.Group();
    root.name = 'Thrown grenade';
    const body = new THREE.Mesh(bodyGeometry, casing);
    body.scale.y = 1.25;
    root.add(body);
    const cap = new THREE.Mesh(capGeometry, metal);
    cap.position.y = 0.095;
    root.add(cap);
    for (const y of [-0.035, 0.035]) {
      const band = new THREE.Mesh(bandGeometry, metal);
      band.rotation.x = Math.PI / 2;
      band.position.y = y;
      root.add(band);
    }
    const lever = new THREE.Mesh(leverGeometry, metal);
    lever.position.set(0.046, 0.055, 0);
    lever.rotation.z = 0.28;
    root.add(lever);
    const ring = new THREE.Mesh(ringGeometry, metal);
    ring.position.set(-0.028, 0.11, 0);
    root.add(ring);
    root.visible = false;
    root.traverse((mesh) => {
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    scene.add(root);
    return root;
  }

  const motion = createGrenadeMotion(collider, onImpact);
  const bodies = Array.from({ length: grenadeStock }, () => {
    const root = makeModel();
    return { root, ...createGrenadeBody(root.position, root.rotation) };
  });
  const remoteBodies = new Map();
  const remotePool = [];
  const positions = new Float32Array(particleCapacity * 3);
  const appearance = new Float32Array(particleCapacity * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('appearance', new THREE.BufferAttribute(appearance, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0, 0);
  const focal = { value: 740 };
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { focal },
    vertexShader: /* glsl */`
      attribute vec3 appearance;
      uniform float focal;
      varying vec3 vAppearance;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(focal * appearance.x / max(0.1, -view.z), 1.0, 100.0);
        vAppearance = appearance;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vAppearance;
      void main() {
        float radius = length(gl_PointCoord - 0.5);
        float alpha = (1.0 - smoothstep(0.12, 0.5, radius)) * vAppearance.y;
        vec3 smoke = vec3(0.17, 0.15, 0.12);
        vec3 ember = mix(vec3(1.0, 0.18, 0.025), vec3(3.4, 1.9, 0.68), vAppearance.z);
        gl_FragColor = vec4(mix(smoke, ember, smoothstep(0.0, 0.5, vAppearance.z)), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const particlesMesh = new THREE.Points(geometry, material);
  particlesMesh.name = 'Grenade explosion particles';
  particlesMesh.frustumCulled = false;
  particlesMesh.visible = false;
  scene.add(particlesMesh);
  const particles = Array.from({ length: particleCapacity }, () => ({
    position: new THREE.Vector3(), velocity: new THREE.Vector3(), age: 0, life: 0, size: 0, spark: false,
  }));
  const flash = new THREE.PointLight(0xffbe75, 0, 7, 2);
  flash.name = 'Grenade flash';
  scene.add(flash);
  let flashTime = 0;
  let flashStart;
  let available = grenadeStock;
  let recharge = 0;
  let throwCooldown = 0;
  let cursor = 0;
  const explosionSound = createGameSound(0.55, (data, sampleRate) => {
    let filtered = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / sampleRate;
      filtered = filtered * 0.87 + (Math.random() * 2 - 1) * 0.13;
      data[i] = filtered * Math.exp(-t * 7) * 0.6
        + Math.sin(t * 2 * Math.PI * (72 - t * 42)) * Math.exp(-t * 12) * 0.16;
    }
  });
  const direction = new THREE.Vector3();

  function burst(point, seed) {
    const { seededRandom } = THREE.MathUtils;
    if (seed !== undefined) {
      seededRandom(seed);
    }
    const random = seed === undefined ? Math.random : seededRandom;
    const started = seed === undefined ? undefined : performance.now() / 1000;
    for (let i = 0; i < 96; i++) {
      const particle = particles[cursor];
      cursor = (cursor + 1) % particleCapacity;
      particle.started = started;
      particle.spark = i % 3 !== 0;
      particle.life = particle.age = particle.spark ? 0.35 + random() * 0.55 : 1.2 + random() * 0.5;
      particle.size = particle.spark ? 0.025 + random() * 0.07 : 0.28 + random() * 0.3;
      particle.position.copy(point);
      particle.position.y += 0.04;
      particle.velocity.set(random() - 0.5, random() * 0.8, random() - 0.5)
        .normalize().multiplyScalar(particle.spark ? 2.5 + random() * 5.4 : 0.7 + random() * 1.3);
    }
    flash.position.copy(point);
    flash.position.y += 0.12;
    flashTime = 0.17;
    flashStart = started;
    explosionSound(Math.min(0.9, 3 / Math.max(3, camera.position.distanceTo(point))));
  }

  return {
    get count() { return available; },
    get rechargeTime() { return recharge; },
    setFocalLength(pixels) { focal.value = pixels; },
    throw() {
      const body = bodies.find((candidate) => candidate.fuse === 0);
      if (available === 0 || throwCooldown > 0 || !body) {
        return false;
      }
      camera.getWorldDirection(direction);
      motion.launch(body, camera.position, direction);
      body.root.visible = true;
      available--;
      throwCooldown = grenadeThrowInterval;
      recharge ||= grenadeRechargeSeconds;
      return true;
    },
    receive(records) {
      for (const body of remoteBodies.values()) {
        body.present = false;
      }
      for (const [id, x, y, z, tumble, roll] of records) {
        let body = remoteBodies.get(id);
        if (!body) {
          body = remotePool.pop() ?? { root: makeModel(), target: new THREE.Vector3() };
          body.root.position.set(x, y, z);
          body.root.rotation.set(tumble, 0.6, roll);
          body.root.visible = true;
          remoteBodies.set(id, body);
        }
        body.present = true;
        body.target.set(x, y, z);
        body.tumble = tumble;
        body.roll = roll;
      }
      for (const [id, body] of remoteBodies) {
        if (!body.present) {
          body.root.visible = false;
          remotePool.push(body);
          remoteBodies.delete(id);
        }
      }
    },
    burst,
    update(dt, online = false) {
      if (online) {
        const blend = 1 - Math.exp(-dt * 33);
        for (const { root, target, tumble, roll } of remoteBodies.values()) {
          root.position.lerp(target, blend);
          root.rotation.x += (tumble - root.rotation.x) * blend;
          root.rotation.z += (roll - root.rotation.z) * blend;
        }
      } else {
        throwCooldown = Math.max(0, throwCooldown - dt);
        if (available < grenadeStock) {
          recharge = Math.max(0, recharge - dt);
          if (recharge === 0) {
            available++;
            recharge = available < grenadeStock ? grenadeRechargeSeconds : 0;
          }
        }
        for (const body of bodies) {
          if (body.fuse > 0 && motion.update(body, dt)) {
            body.root.visible = false;
            burst(body.position);
            onExplode(body.position, grenadeRadius);
          }
        }
      }
      const clock = online ? performance.now() / 1000 : 0;
      flashTime = Math.max(0, flashStart === undefined ? flashTime - dt : .17 - (clock - flashStart));
      flash.intensity = 95 * (flashTime / 0.17) ** 2;
      let active = 0;
      for (const particle of particles) {
        if (particle.life <= 0) {
          continue;
        }
        particle.life = Math.max(0, particle.started === undefined
          ? particle.life - dt : particle.age - (clock - particle.started));
        if (particle.life === 0) {
          continue;
        }
        const elapsed = particle.age - particle.life;
        const ratio = particle.life / particle.age;
        positions[active * 3] = particle.position.x + particle.velocity.x * elapsed;
        positions[active * 3 + 1] = particle.position.y + particle.velocity.y * elapsed
          + (particle.spark ? -4.25 : 0.35) * elapsed ** 2;
        positions[active * 3 + 2] = particle.position.z + particle.velocity.z * elapsed;
        appearance[active * 3] = particle.size * (particle.spark ? 1 : 1 + (1 - ratio) * 2.8);
        appearance[active * 3 + 1] = ratio * (particle.spark ? 1 : 0.34);
        appearance[active * 3 + 2] = particle.spark ? ratio : Math.max(0, ratio * 1.8 - 1.25);
        active++;
      }
      particlesMesh.visible = active > 0;
      geometry.setDrawRange(0, active);
      if (active > 0) {
        geometry.getAttribute('position').needsUpdate = true;
        geometry.getAttribute('appearance').needsUpdate = true;
      }
    },
    reset() {
      this.receive([]);
      available = grenadeStock;
      recharge = throwCooldown = flashTime = 0;
      flashStart = undefined;
      flash.intensity = 0;
      for (const body of bodies) {
        body.fuse = 0;
        body.root.visible = false;
      }
      for (const particle of particles) {
        particle.life = 0;
      }
      particlesMesh.visible = false;
      geometry.setDrawRange(0, 0);
    },
  };
}
