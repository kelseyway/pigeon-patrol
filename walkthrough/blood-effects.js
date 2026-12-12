import * as THREE from 'three';

const capacity = 480;
const stains = 28;

function splatterTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const ctx = canvas.getContext('2d');
  let seed = 3079;
  const rand = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const edge = [];
  for (let i = 0; i < 56; i++) {
    const a = i * Math.PI / 28;
    const r = 24 + 14 * rand() + 8 * Math.sin(a * 3);
    edge.push([96 + Math.cos(a) * r * 1.33, 96 + Math.sin(a) * r * 0.87]);
  }
  const pool = ctx.createRadialGradient(95, 94, 6, 96, 96, 59);
  pool.addColorStop(0, '#390305');
  pool.addColorStop(0.66, '#6b0509');
  pool.addColorStop(1, '#930c1360');
  ctx.fillStyle = pool;
  ctx.beginPath();
  edge.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fill();
  for (let i = 0; i < 95; i++) {
    const a = rand() * Math.PI * 2;
    const r = 19 + 70 * rand() ** 1.8;
    const s = 0.55 + 3.7 * (1 - r / 106) * rand() ** 2;
    ctx.fillStyle = i % 4 === 0 ? '#8a0f18ad' : '#57070de1';
    ctx.beginPath();
    ctx.ellipse(96 + Math.cos(a) * r, 96 + Math.sin(a) * r, s * (1.3 + rand()), s, a, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createBloodEffects(scene) {
  const sizes = new Float32Array(capacity);
  const positions = new Float32Array(capacity * 3);
  const appearance = new Float32Array(capacity * 3);
  const velocity = new Float32Array(capacity * 3);
  const particles = new Array(capacity).fill(null);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('appearance', new THREE.BufferAttribute(appearance, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('velocity', new THREE.BufferAttribute(velocity, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0, 0);
  const focal = { value: 740 };
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      focal,
      darkBlood: { value: new THREE.Color(0x38060a) },
      brightBlood: { value: new THREE.Color(0xa01920) },
    },
    vertexShader: /* glsl */`
      attribute vec3 appearance;
      attribute vec3 velocity;
      attribute float size;
      uniform float focal;
      varying vec3 vAppearance;
      varying vec2 vStreak;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(focal * size / max(0.1, -view.z), 1.0, 38.0);
        vAppearance = appearance;
        vec2 direction = (viewMatrix * vec4(velocity, 0.0)).xy * vec2(1.0, -1.0);
        vStreak = normalize(direction + vec2(0.0001));
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 darkBlood;
      uniform vec3 brightBlood;
      varying vec3 vAppearance;
      varying vec2 vStreak;
      void main() {
        vec2 offset = gl_PointCoord - 0.5;
        vec2 uv = vec2(dot(offset, vec2(vStreak.y, -vStreak.x)), dot(offset, vStreak));
        float radius = length(vec2(uv.x * vAppearance.z, uv.y));
        float alpha = (1.0 - smoothstep(0.22, 0.48, radius)) * vAppearance.y;
        vec3 blood = mix(darkBlood, brightBlood, vAppearance.x);
        float glint = 1.0 - smoothstep(0.02, 0.15, length(uv + vec2(0.12, 0.11)));
        gl_FragColor = vec4(blood + vec3(0.12, 0.028, 0.027) * glint, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const spray = new THREE.Points(geometry, material);
  spray.frustumCulled = false;
  spray.visible = false;
  spray.renderOrder = 5;
  scene.add(spray);

  const marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: splatterTexture(), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), stains);
  marks.count = 0;
  marks.frustumCulled = false;
  marks.renderOrder = 2;
  marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(marks);
  const pose = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3(0, 0, 1);
  let cursor = 0;
  let stampCursor = 0;

  return {
    setFocalLength(pixels) { focal.value = pixels; },
    burst(point, direction, floorY, count, intensity = 1) {
      for (let i = 0; i < count; i++) {
        const mist = i % 4 === 0;
        const age = (mist ? 0.28 : 0.55) + Math.random() * 0.49;
        const speed = (mist ? 2.2 : 3.1) * intensity;
        const p = particles[cursor] ?? {};
        Object.assign(p, {
          x: point.x, y: point.y, z: point.z, floorY,
          vx: (direction.x * (1.25 + Math.random() * 2.7) + (Math.random() - 0.5) * speed * 1.8),
          vy: (direction.y * 1.7 + (Math.random() - 0.42) * speed * 1.42),
          vz: (direction.z * (1.25 + Math.random() * 2.7) + (Math.random() - 0.5) * speed * 1.8),
          life: age, age, mist, shade: Math.random() * 0.91 + 0.08,
          size: mist ? 0.035 + Math.random() * 0.052 : 0.011 + Math.random() * 0.036,
        });
        particles[cursor] = p;
        cursor = (cursor + 1) % capacity;
      }
      spray.visible = true;
    },
    stain(point, normal = up, size = 0.75) {
      pose.position.copy(point).addScaledVector(normal, 0.003 + stampCursor * 0.00008);
      pose.quaternion.setFromUnitVectors(axis, normal);
      pose.rotateZ(Math.random() * Math.PI * 2);
      pose.scale.set(size * (0.93 + Math.random() * 0.38), size, 1);
      pose.updateMatrix();
      marks.setMatrixAt(stampCursor, pose.matrix);
      marks.count = Math.min(stains, marks.count + 1);
      marks.instanceMatrix.needsUpdate = true;
      stampCursor = (stampCursor + 1) % stains;
    },
    update(seconds) {
      if (!spray.visible) {
        return;
      }
      let displayed = 0;
      const drag = Math.exp(-2.6 * seconds);
      for (const p of particles) {
        if (!p || p.life <= 0) {
          continue;
        }
        p.life -= seconds;
        p.vy -= (p.mist ? 3.7 : 9.1) * seconds;
        p.vx *= drag;
        p.vz *= drag;
        p.x += p.vx * seconds;
        p.y += p.vy * seconds;
        p.z += p.vz * seconds;
        if (p.y < p.floorY || p.life <= 0) {
          p.life = 0;
          continue;
        }
        const index = displayed * 3;
        positions[index] = p.x;
        positions[index + 1] = p.y;
        positions[index + 2] = p.z;
        velocity[index] = p.vx;
        velocity[index + 1] = p.vy;
        velocity[index + 2] = p.vz;
        appearance[index] = p.shade;
        appearance[index + 1] = Math.min(1, p.life * 4) * (p.mist ? 0.36 : 0.96);
        appearance[index + 2] = p.mist ? 1 : 1.28 + p.shade * 0.87;
        sizes[displayed] = p.size * (p.mist ? 1.45 - p.life / p.age * 0.45 : 1);
        displayed++;
      }
      geometry.setDrawRange(0, displayed);
      for (const a of Object.values(geometry.attributes)) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, displayed * a.itemSize);
        a.needsUpdate = displayed > 0;
      }
      spray.visible = displayed > 0;
    },
    reset() {
      spray.visible = false;
      particles.fill(null);
      marks.count = 0;
      cursor = stampCursor = 0;
    },
  };
}
