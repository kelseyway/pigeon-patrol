import { Raycaster, Vector3 } from 'three';

const isCarpet = (material) => /\bcarpet\b/i.test(material?.name ?? '');
const finishDepth = .04;

export function createFootstepSurface(model, levels) {
  const carpets = [];
  model.updateWorldMatrix(true, true);
  model.traverse((object) => {
    if (!object.isMesh) {
      return;
    }
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.some(isCarpet)) {
      carpets.push(object);
    }
  });

  const origin = new Vector3();
  const normal = new Vector3();
  const ray = new Raycaster(origin, new Vector3(0, -1, 0), 0, 2 * finishDepth);
  const hits = [];

  return ({ x, y, z }) => {
    // The collision slabs support the player. The thin render meshes supply their floor finish.
    if (!levels.some(level => Math.abs(y - level.elevation_m) <= finishDepth)) {
      return 'hard';
    }
    ray.ray.origin.set(x, y + finishDepth, z);
    hits.length = 0;
    ray.intersectObjects(carpets, false, hits);
    const carpet = hits.some(({ object, face }) => {
      const material = Array.isArray(object.material) ? object.material[face.materialIndex] : object.material;
      return isCarpet(material) && normal.copy(face.normal).transformDirection(object.matrixWorld).y > .43;
    });
    return carpet ? 'carpet' : 'hard';
  };
}
