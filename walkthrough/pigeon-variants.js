export const rarePigeonFlag = 1 << 2;

export function setPigeonVariant(bird, rare) {
  bird.rare = rare;
  const { baseScale, root } = bird;
  if (rare) {
    root.scale.set(baseScale * 1.8, baseScale * 1.46, baseScale * 1.55);
  } else {
    root.scale.setScalar(baseScale);
  }
}

export function rollPigeonVariant(bird) {
  setPigeonVariant(bird, Math.random() < .1);
  bird.health = bird.rare ? 3 : 1;
}
