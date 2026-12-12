import { Group, MathUtils, Mesh, Quaternion, Vector3 } from 'three';
import { ankleHeight, createBootGeometry, createJacketHem, createTrouserLeg, shinLength, thighLength } from './first-person-uniform.js';

const down = new Vector3(0, -1, 0);
const forward = new Vector3(0, 0, -1);
const standingHipHeight = .998;
const hipDepth = .105;
const hipWidth = .119;
const ankleDepth = -.127;
const ankleWidth = .133;

function createLeg(root, side) {
  const trousers = createTrouserLeg(side);
  const boot = new Group();
  boot.name = side < 0 ? 'Left boot' : 'Right boot';
  boot.scale.z = .91;
  for (const [geometry, material] of createBootGeometry(side)) {
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    boot.add(mesh);
  }
  root.add(trousers.mesh, boot);
  return { ...trousers, boot, side };
}

export function createFirstPersonLegs() {
  const root = new Group();
  const jacket = createJacketHem();
  root.add(jacket);
  const legs = [-1, 1].map(side => createLeg(root, side));
  const axis = new Vector3();
  const bend = new Vector3();
  const joint = new Vector3();
  const direction = new Vector3();
  const shinRotation = new Quaternion();
  let strideX = 0;
  let strideZ = 0;
  let swingHeight = .074;
  root.name = 'First-person legs';
  root.visible = false;

  function pose(phase) {
    const stride = Math.hypot(strideX, strideZ);
    const lift = Math.min(1, stride / .21) * swingHeight;
    let hipHeight = standingHipHeight;
    for (const [index, { boot, side }] of legs.entries()) {
      const cycle = (phase + index) % 2;
      // Match the alternating planted contacts from walking-gait.js.
      const reach = cycle < 1 ? 1 - 2 * cycle : Math.cos(cycle * Math.PI);
      const rise = cycle < 1 ? 0 : -Math.sin(cycle * Math.PI) * lift;
      const travel = reach * strideZ;
      boot.position.set(side * ankleWidth + reach * strideX, ankleHeight + rise + .002,
        ankleDepth + side * .013 + travel * (travel > 0 ? .77 : 1));
      boot.rotation.set(rise * MathUtils.clamp(-strideZ * 6, -1.4, 1.4) * reach, -side * .14, 0);

      // Drop the hips as the feet spread. The thigh and shin keep their lengths at full stride.
      const span = Math.hypot(boot.position.x - side * hipWidth, boot.position.z - hipDepth);
      const reachLimit = thighLength + shinLength - .005;
      hipHeight = Math.min(hipHeight, boot.position.y + Math.sqrt(reachLimit ** 2 - span ** 2));
    }
    jacket.position.y = hipHeight - .015;
    for (const { boot, mesh, hip, knee, side } of legs) {
      mesh.position.set(side * hipWidth, hipHeight, hipDepth);
      axis.subVectors(boot.position, mesh.position);
      const distance = axis.length();
      axis.divideScalar(distance);
      const along = (thighLength ** 2 - shinLength ** 2 + distance ** 2) / (2 * distance);
      bend.copy(forward).addScaledVector(axis, -forward.dot(axis)).normalize();
      joint.copy(mesh.position).addScaledVector(axis, along)
        .addScaledVector(bend, Math.sqrt(Math.max(0, thighLength ** 2 - along ** 2)));
      hip.quaternion.setFromUnitVectors(down, direction.subVectors(joint, mesh.position).normalize());
      shinRotation.setFromUnitVectors(down, direction.subVectors(boot.position, joint).normalize());
      knee.quaternion.copy(hip.quaternion).invert().multiply(shinRotation);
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
      const side = MathUtils.clamp((cos * dx - sin * dz) / distance, -1, 1) * .047;
      const ahead = MathUtils.clamp((sin * dx + cos * dz) / distance, -1, 1) * (sprint ? .31 : .253);
      strideX = MathUtils.damp(strideX, side, 18, seconds);
      strideZ = MathUtils.damp(strideZ, ahead, 18, seconds);
      swingHeight = MathUtils.damp(swingHeight, sprint ? .104 : .074, 18, seconds);
      pose(phase);
    },
    reset() {
      strideX = strideZ = 0;
      swingHeight = .074;
      pose(0);
    },
  };
}
