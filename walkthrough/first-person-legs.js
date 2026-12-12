import { BoxGeometry, CapsuleGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Vector3 } from 'three';

const block = new BoxGeometry();
const rounded = new CapsuleGeometry(.5, .55, 4, 8);
const cloth = new MeshStandardMaterial({ color: 0x66684a, roughness: .96 });
const pocket = new MeshStandardMaterial({ color: 0x4c533a, roughness: .94 });
const pad = new MeshStandardMaterial({ color: 0x3c4234, roughness: .89 });
const leather = new MeshStandardMaterial({ color: 0x37332a, roughness: .85 });
const sole = new MeshStandardMaterial({ color: 0x242421, roughness: .98 });
const lace = new MeshStandardMaterial({ color: 0x77705a, roughness: .92 });
const down = new Vector3(0, -1, 0);
const forward = new Vector3(0, 0, -1);
const segmentLength = .415;

function piece(group, geometry, material, x, y, z, width, height, depth) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  group.add(mesh);
  return mesh;
}

function createLeg(root, side) {
  const thigh = new Group();
  const shin = new Group();
  const boot = new Group();
  thigh.position.set(side * .115, .91, .055);
  piece(thigh, rounded, cloth, 0, -.189, 0, .191, .295, .193);
  piece(thigh, block, pocket, side * .084, -.169, -.018, .067, .16, .131);
  piece(thigh, block, cloth, side * .093, -.111, -.028, .069, .043, .142);
  piece(shin, rounded, cloth, 0, -.167, 0, .15, .244, .153);
  piece(shin, block, pocket, 0, -.061, 0, .162, .034, .158);
  piece(shin, rounded, pad, 0, -.029, -.077, .148, .102, .062);
  piece(boot, rounded, leather, 0, .008, -.005, .145, .14, .144);
  piece(boot, block, sole, 0, -.092, -.061, .151, .045, .274);
  const toe = piece(boot, rounded, leather, 0, -.028, -.089, .144, .153, .143);
  toe.rotation.x = Math.PI / 2;
  for (let row = 0; row < 3; row++) {
    piece(boot, block, lace, 0, .039 - row * .005, -.079 - row * .016, .078, .009, .013);
  }
  root.add(thigh, shin, boot);
  return { thigh, shin, boot, side };
}

export function createFirstPersonLegs() {
  const root = new Group();
  const legs = [-1, 1].map(side => createLeg(root, side));
  const axis = new Vector3();
  const bend = new Vector3();
  const direction = new Vector3();
  let strideX = 0;
  let strideZ = 0;
  root.name = 'First-person legs';
  root.visible = false;

  function pointDown(group, target) {
    direction.subVectors(target, group.position);
    group.scale.y = direction.length() / segmentLength;
    group.quaternion.setFromUnitVectors(down, direction.normalize());
  }

  function pose(phase) {
    const lift = Math.min(1, Math.hypot(strideX, strideZ) / .24) * .14;
    for (let index = 0; index < legs.length; index++) {
      const { thigh, shin, boot, side } = legs[index];
      const cycle = (phase + index) % 2;
      // The stance foot travels backward at a constant rate before lifting into the next contact.
      const reach = cycle < 1 ? 1 - 2 * cycle : Math.cos(cycle * Math.PI);
      const rise = cycle < 1 ? 0 : -Math.sin(cycle * Math.PI) * lift;
      boot.position.set(side * .115 + reach * strideX, .121 + rise, -.016 + reach * strideZ);
      boot.rotation.set(rise * 1.65, side * -.09, 0);

      // Bend the knee forward between the hip and ankle, with a straight leg at full extension.
      axis.subVectors(boot.position, thigh.position);
      const halfLength = axis.length() / 2;
      axis.normalize();
      bend.copy(forward).addScaledVector(axis, -forward.dot(axis)).normalize();
      const kneeOffset = Math.sqrt(Math.max(0, segmentLength ** 2 - halfLength ** 2));
      shin.position.copy(thigh.position).lerp(boot.position, .5).addScaledVector(bend, kneeOffset);
      pointDown(thigh, shin.position);
      pointDown(shin, boot.position);
    }
  }

  pose(0);
  return {
    root,
    update(seconds, phase, dx, dz, pace, sprint) {
      if (seconds <= 0) {
        return;
      }
      const cos = Math.cos(root.rotation.y);
      const sin = Math.sin(root.rotation.y);
      const distance = pace * seconds;
      // Limit inward travel on a strafe so the boots never cross.
      const side = MathUtils.clamp((cos * dx - sin * dz) / distance, -1, 1) * .052;
      const ahead = MathUtils.clamp((sin * dx + cos * dz) / distance, -1, 1) * (sprint ? .36 : .28);
      strideX = MathUtils.damp(strideX, side, 18, seconds);
      strideZ = MathUtils.damp(strideZ, ahead, 18, seconds);
      pose(phase);
    },
    reset() {
      strideX = strideZ = 0;
      pose(0);
    },
  };
}
