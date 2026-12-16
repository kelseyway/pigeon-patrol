export const rarePigeonFlag = 1 << 2;
export const jackpotPigeonFlag = 1 << 3;
const giantPigeonFlag = 1 << 7;
export const jackpotBonus = 2;
export const pigeonBreeds = ['common', 'loafer', 'sprinter', 'lookout', 'busker', 'toilet'];
export const isGroundBreed = breed => ['loafer', 'sprinter', 'busker', 'toilet'].includes(breed);
export const pigeonStandHeight = .21;
export const sprinterSightRange = 2;

export function pigeonFlags(bird) {
  return Number(bird.glide > 0) | Number(bird.takeoff > 0) << 1
    | (bird.rare ? rarePigeonFlag : 0) | (bird.jackpot ? jackpotPigeonFlag : 0)
    | pigeonBreeds.indexOf(bird.breed) << 4 | (bird.giant ? giantPigeonFlag : 0);
}

export function receivePigeonVariant(bird, flags, flockId) {
  const rare = Boolean(flags & rarePigeonFlag);
  const jackpot = Boolean(flags & jackpotPigeonFlag);
  const breed = pigeonBreeds[(flags >> 4) & 7];
  const giant = Boolean(flags & giantPigeonFlag);
  if (bird.rare !== rare || bird.jackpot !== jackpot || bird.breed !== breed || bird.giant !== giant) {
    bird.giant = giant;
    setPigeonVariant(bird, rare, breed);
    bird.jackpot = jackpot;
  }
  bird.flockId = flockId & 0xffff;
}

export function setPigeonVariant(bird, rare, breed = 'common') {
  const { baseScale, root, joints, wings } = bird;
  bird.rare = rare;
  bird.breed = breed;
  bird.jackpot = breed === 'loafer';
  // The folded fat-pigeon mesh measures 0.420 × 0.480 m in its local X/Z axes.
  if (bird.giant) root.scale.set(4.76, 4.4, 4.17);
  else root.scale.setScalar(baseScale * (rare ? 1.16 : 1));
  joints.body.visible = !rare;
  joints.belly.visible = rare;
  joints.neck.visible = !rare || breed !== 'common';
  joints.neck.position.set(0, rare ? .068 : 0, rare ? -.068 : 0);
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

export function rollPigeonVariant(bird, random) {
  setPigeonVariant(bird, bird.giant || random() < .1, bird.breed);
  const baseHealth = bird.breed === 'toilet' ? 12 : 1;
  bird.health = baseHealth + (bird.rare ? 2 : 0);
}

export function pigeonWingRate(bird) {
  if (bird.state === 'frozen') {
    return 0;
  }
  if (bird.state === 'ground') {
    return bird.breed === 'busker' ? 1.8 : .45;
  }
  if (bird.state === 'running') {
    return bird.breed === 'loafer' || bird.breed === 'toilet' ? 2.7 : 6.8;
  }
  if (bird.state === 'perched') {
    return .85;
  }
  if (bird.rare) {
    return bird.takeoff ? 6 : 4.7;
  }
  return bird.takeoff ? 9.15 : bird.state === 'landing' ? 6.35 : 7.5;
}
