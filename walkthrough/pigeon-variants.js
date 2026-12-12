export const rarePigeonFlag = 1 << 2;
export const jackpotPigeonFlag = 1 << 3;
export const jackpotBonus = 2;

export function setPigeonVariant(bird, rare, jackpot) {
  const { baseScale, root, joints, wings } = bird;
  bird.rare = rare;
  bird.jackpot = jackpot;
  root.scale.setScalar(baseScale * (rare ? 1.16 : jackpot ? 1.12 : 1));
  joints.body.visible = !rare;
  joints.belly.visible = rare;
  joints.head.position.set(0, rare ? .153 : .087, rare ? -.123 : -.105);
  joints.head.scale.setScalar(rare ? 1.08 : 1);
  joints.tail.position.set(0, rare ? -.042 : -.024, rare ? .165 : .114);
  joints.feet.scale.x = rare ? 1.64 : 1;
  joints.folded.scale.set(rare ? 2.72 : 1, rare ? 1.9 : 1, rare ? 1.30 : 1);
  joints.folded.position.z = rare ? .012 : 0;
  for (const { side, shoulder } of wings) {
    shoulder.position.set(side * (rare ? .148 : .045), rare ? .037 : .019, -.024);
  }
}

export function rollPigeonVariant(bird) {
  setPigeonVariant(bird, Math.random() < .1, Boolean(bird.jackpotSlot));
  bird.health = bird.rare ? 3 : 1;
}

export function pigeonWingRate(bird) {
  if (bird.state === 'perched') {
    return .85;
  }
  if (bird.rare) {
    return bird.takeoff ? 6 : 4.7;
  }
  if (bird.jackpot) {
    return 3.8;
  }
  return bird.takeoff ? 9.15 : bird.state === 'landing' ? 6.35 : 7.5;
}
