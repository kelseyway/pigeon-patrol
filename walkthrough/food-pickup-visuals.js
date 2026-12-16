import {
  AdditiveBlending, DataTexture, DoubleSide, ExtrudeGeometry, Group, LatheGeometry,
  LinearFilter, Mesh, MeshStandardMaterial, Shape, SphereGeometry, Sprite, SpriteMaterial,
  TorusGeometry, Vector2,
} from 'three';

function glowTexture() {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot((x + .5) / size - .5, (y + .5) / size - .5) * 2;
      const offset = (y * size + x) * 4;
      const centerFalloff = .2 + .8 * Math.min(1, (radius / .44) ** 2);
      const alpha = centerFalloff * Math.max(0, 1 - radius ** 2) ** 2.5;
      pixels.set([255, 255, 255, Math.round(255 * alpha)], offset);
    }
  }
  const texture = new DataTexture(pixels, size, size);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

let haloTexture;
export function createPickupHalo(color, depthOffset = .24) {
  const material = new SpriteMaterial({
    map: haloTexture ??= glowTexture(), color, opacity: .7, blending: AdditiveBlending,
    depthTest: true, depthWrite: false, toneMapped: false,
  });
  material.onBeforeCompile = shader => {
    // Keep the billboard behind the model at every viewing angle.
    shader.uniforms.haloDepth = { value: depthOffset };
    shader.vertexShader = 'uniform float haloDepth;\n' + shader.vertexShader.replace(
      'gl_Position = projectionMatrix * mvPosition;',
      'mvPosition.z -= haloDepth;\ngl_Position = projectionMatrix * mvPosition;',
    );
  };
  const halo = new Sprite(material);
  halo.scale.set(.92, .92, 1);
  return halo;
}

function foodMaterial(color, roughness = .55) {
  return new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .28, roughness });
}

function part(group, geometry, material, position, scale = [1, 1, 1]) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.scale.set(...scale);
  group.add(mesh);
  return mesh;
}

function apple() {
  const group = new Group();
  const profile = [
    [0, -.145], [.07, -.17], [.121, -.145], [.158, -.07], [.18, .025],
    [.175, .103], [.133, .155], [.088, .168], [.041, .145], [0, .134],
  ].map(([x, y]) => new Vector2(x, y));
  part(group, new LatheGeometry(profile, 32), foodMaterial(0xa5df26, .32), [0, 0, 0]);
  const sphere = new SphereGeometry(1, 12, 8);
  part(group, sphere, foodMaterial(0x854f26), [0, .167, 0], [.012, .058, .012]).rotation.z = -.32;
  part(group, sphere, foodMaterial(0x4c9d26), [.062, .191, 0], [.062, .016, .029]).rotation.z = .38;
  return group;
}

function sandwich() {
  const group = new Group();
  const slice = new Shape();
  slice.moveTo(-.19, -.135);
  slice.lineTo(.15, -.135);
  slice.quadraticCurveTo(.21, -.135, .178, -.082);
  slice.lineTo(.025, .176);
  slice.quadraticCurveTo(0, .215, -.032, .175);
  slice.lineTo(-.207, -.071);
  slice.quadraticCurveTo(-.25, -.135, -.19, -.135);
  const layer = new ExtrudeGeometry(slice, {
    depth: .026, bevelEnabled: true, bevelThickness: .014, bevelSize: .014, bevelSegments: 2,
  });
  layer.rotateX(-Math.PI / 2);
  layer.translate(0, -.013, 0);
  const crust = foodMaterial(0xc97829);
  const bread = foodMaterial(0xffcd83);
  part(group, layer, crust, [0, -.082, 0], [1, .85, 1]);
  part(group, layer, bread, [0, -.057, 0], [.97, .70, .97]);
  part(group, layer, foodMaterial(0xfbd050), [0, -.026, 0], [1.04, .43, .97]).rotation.y = -.12;
  part(group, layer, foodMaterial(0xd94b27), [0, .002, 0], [.98, .64, .98]).rotation.y = .07;
  part(group, layer, foodMaterial(0x71a832), [0, .027, 0], [1.04, .42, 1.03]).rotation.y = .12;
  part(group, layer, crust, [0, .059, 0], [1, .86, 1]);
  part(group, layer, bread, [0, .083, 0], [.96, .7, .96]);
  group.rotation.x = .23;
  return group;
}

function doughnut() {
  const group = new Group();
  const radius = .133;
  const tube = .064;
  const dough = new TorusGeometry(radius, tube, 12, 32);
  part(group, dough, foodMaterial(0xce803a), [0, 0, 0], [1, 1, .92]);
  const icing = new TorusGeometry(radius, tube * 1.018, 8, 32);
  const vertices = icing.attributes.position;
  // Collapse the back half of the icing onto its rippled edge.
  for (let i = 0; i < vertices.count; i++) {
    const angle = Math.atan2(vertices.getY(i), vertices.getX(i));
    const edge = -.014 + .011 * Math.cos(angle * 7);
    vertices.setZ(i, Math.max(vertices.getZ(i), edge) + .007);
  }
  icing.computeVertexNormals();
  const frosting = foodMaterial(0x9654df, .35);
  frosting.side = DoubleSide;
  part(group, icing, frosting, [0, 0, 0]);
  const sprinkle = new SphereGeometry(1, 8, 5);
  const colors = [0xffe288, 0xffa9d9, 0xe6f6ff].map(color => foodMaterial(color));
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI * .2;
    const distance = radius + .024 * Math.sin(i * 2.8);
    const height = Math.sqrt((tube * 1.018) ** 2 - (distance - radius) ** 2) + .007;
    part(group, sprinkle, colors[i % colors.length],
      [distance * Math.cos(angle), distance * Math.sin(angle), height],
      [.016, .0045, .0045]).rotation.z = angle + .65 * Math.cos(i * 1.9);
  }
  group.rotation.x = -.38;
  return group;
}

export function createFoodPickupVisuals(scene) {
  const root = new Group();
  root.name = 'Food pickups';
  scene.add(root);

  const foods = new Map([
    ['fleetFeet', { model: apple(), glow: 0x9dff30 }],
    ['bottomlessMagazine', { model: sandwich(), glow: 0xffa23e }],
    ['birdwatcher', { model: doughnut(), glow: 0xbc76ff }],
  ]);
  for (const food of foods.values()) {
    food.halo = createPickupHalo(food.glow);
  }

  const active = new Map();
  let time = 0;
  let nextPhase = 0;

  function remove(id) {
    active.get(id).anchor.removeFromParent();
    active.delete(id);
  }

  return {
    sync(samples) {
      const seen = new Set();
      for (const { id, key, position } of samples) {
        const food = foods.get(key);
        if (!food) continue;
        seen.add(id);
        let visual = active.get(id);
        if (visual?.key !== key) {
          if (visual) remove(id);
          const anchor = new Group();
          const animated = new Group();
          const model = food.model.clone();
          animated.add(model, food.halo.clone());
          anchor.add(animated);
          root.add(anchor);
          visual = { key, anchor, animated, model, phase: nextPhase++ * 2.4 };
          active.set(id, visual);
        }
        // The sample already describes the pickup's world visual center.
        visual.anchor.position.set(...position);
      }
      for (const id of active.keys()) {
        if (!seen.has(id)) remove(id);
      }
    },
    update(dt) {
      time += dt;
      for (const { animated, model, phase } of active.values()) {
        animated.position.y = .036 * Math.sin(time * 2.4 + phase);
        model.rotation.y = .48 * Math.sin(time * 1.25 + phase) + .22 * Math.sin(phase);
      }
    },
  };
}
