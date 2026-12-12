import { Box3 } from 'three';

export function floorVisibility(model, stair, upperHeight) {
  const ground = [];
  const upper = [];
  const bounds = new Box3();
  model.updateWorldMatrix(true, true);
  for (const object of model.children) {
    bounds.setFromObject(object);
    if (bounds.isEmpty()) {
      continue;
    }
    if (bounds.max.y <= upperHeight - 0.34) {
      ground.push(object);
    } else if (bounds.min.y >= upperHeight - 0.015) {
      upper.push(object);
    }
  }
  let activeFloor = 0;
  return (feet) => {
    const nearStair = (feet.x - stair.x) ** 2 + (feet.z - stair.z) ** 2 < 64;
    const floor = nearStair ? 0 : feet.y > upperHeight - 0.16 ? 2 : 1;
    if (activeFloor === floor) {
      return;
    }
    activeFloor = floor;
    for (const object of ground) {
      object.visible = floor !== 2;
    }
    for (const object of upper) {
      object.visible = floor !== 1;
    }
  };
}
