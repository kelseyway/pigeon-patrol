import {
  CylinderGeometry, DoubleSide, DynamicDrawUsage, Group, Mesh, MeshStandardMaterial,
  PlaneGeometry, RingGeometry, Vector3,
} from 'three';
import { pigeonStandHeight } from './pigeon-variants.js';
import { createPickupHalo } from './food-pickup-visuals.js';

export function createToiletPaper(scene) {
  const paper = new MeshStandardMaterial({ color: 0xfffcf3, roughness: 1, side: DoubleSide });
  const cardboard = new MeshStandardMaterial({ color: 0x916445, side: DoubleSide });
  const roll = new Group();
  roll.name = 'Bathroom pigeon roll';
  for (const [radius, material] of [[.063, paper], [.023, cardboard]]) {
    const tube = new Mesh(new CylinderGeometry(radius, radius, .13, 24, 1, true), material);
    tube.rotation.z = Math.PI / 2;
    roll.add(tube);
  }
  const end = new RingGeometry(.023, .063, 24);
  for (const side of [-1, 1]) {
    const rim = new Mesh(end, paper);
    rim.rotation.y = side * Math.PI / 2;
    rim.position.x = side * .065;
    roll.add(rim);
  }

  const segments = 32;
  const strip = new Mesh(new PlaneGeometry(.12, 1, 1, segments), paper);
  strip.name = 'Bathroom pigeon paper trail';
  strip.frustumCulled = false;
  const { position, normal } = strip.geometry.attributes;
  position.setUsage(DynamicDrawUsage);
  normal.setUsage(DynamicDrawUsage);
  // Ground-level birds need less setback than the floating food to avoid clipping into the tiles.
  const halo = createPickupHalo(0x26eaff, .045);
  halo.name = 'Bathroom pigeon glow';
  scene.add(roll, strip, halo);
  const points = Array.from({ length: segments + 1 }, () => new Vector3());
  const back = new Vector3();
  const delta = new Vector3();
  const direction = new Vector3();
  let owner;

  return bird => {
    roll.visible = strip.visible = halo.visible = !!bird;
    if (!bird) {
      owner = undefined;
      return;
    }
    const floor = bird.position.y - pigeonStandHeight;
    halo.position.copy(bird.position);
    halo.position.y += .07;
    const diameter = bird.rare ? 1.34 : 1.08;
    halo.scale.set(diameter, diameter * .78, 1);
    halo.material.opacity = .82 + .13 * Math.sin(bird.phase);
    back.set(Math.sin(bird.yaw), 0, Math.cos(bird.yaw));
    roll.position.copy(bird.position).addScaledVector(back, bird.rare ? .23 : .14);
    roll.position.y += (bird.rare ? .15 : .094) + .008 * Math.sin(bird.phase);
    roll.rotation.y = bird.yaw;
    const reset = owner !== bird || points[0].distanceToSquared(roll.position) > .6 ** 2;
    owner = bird;
    points[0].copy(roll.position).addScaledVector(back, .062);
    direction.copy(back);
    // Pull each link behind its predecessor, preserving the route around turns.
    for (let i = 0; i <= segments; i++) {
      const p = points[i];
      if (i) {
        const prev = points[i - 1];
        delta.subVectors(p, prev).setY(0);
        if (reset || delta.lengthSq() < .000001) delta.copy(back);
        // Limit the bend so the two sides of the sheet don't cross on tight turns.
        const bend = Math.atan2(delta.x * direction.z - delta.z * direction.x, delta.dot(direction));
        const angle = Math.atan2(direction.x, direction.z) + Math.max(-.36, Math.min(.36, bend));
        direction.set(Math.sin(angle), 0, Math.cos(angle));
        p.copy(prev).addScaledVector(direction, i < 8 ? .016 : .044);
        const drop = Math.max(0, 1 - i / 9);
        p.y = floor + .015 + (points[0].y - floor - .015) * drop ** 1.5
          + .016 * Math.sin(i * .65 - bird.phase) ** 2;
      }
      for (let edge = 0; edge < 2; edge++) {
        const width = edge ? .058 : -.058;
        const curl = width * .22 * Math.sin(i * .7 + bird.phase);
        position.setXYZ(i * 2 + edge, p.x + direction.z * width, p.y + curl, p.z - direction.x * width);
      }
    }
    position.needsUpdate = true;
    strip.geometry.computeVertexNormals();
  };
}
