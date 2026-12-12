import { Vector3 } from 'three';

export function createHandsVisual({ draw, renderScene, renderer, scene, camera, giveWeapons, readWeapon }) {
  const sample = document.createElement('canvas');
  sample.width = 640;
  sample.height = 400;
  const context = sample.getContext('2d', { willReadFrequently: true });
  const vertex = new Vector3();
  let time = performance.now();

  function pixels() {
    context.drawImage(renderer.domElement, 0, 0, sample.width, sample.height);
    return context.getImageData(0, 0, sample.width, sample.height).data;
  }

  function measure(name, reference) {
    const hand = scene.getObjectByName(name);
    if (!hand) return null;
    let near = Infinity;
    let triangles = 0;
    let meshes = 0;
    hand.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      meshes++;
      const positions = mesh.geometry.getAttribute('position');
      triangles += (mesh.geometry.index?.count ?? positions.count) / 3;
      for (let i = 0; i < positions.count; i++) {
        mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        near = Math.min(near, -vertex.z);
      }
    });
    const visible = hand.visible;
    hand.visible = false;
    let masked;
    try {
      renderScene();
      masked = pixels();
    } finally {
      hand.visible = visible;
    }
    let changedPixels = 0;
    for (let i = 0; i < reference.length; i += 4) {
      if (Math.max(Math.abs(reference[i] - masked[i]), Math.abs(reference[i + 1] - masked[i + 1]),
        Math.abs(reference[i + 2] - masked[i + 2])) > 18) changedPixels++;
    }
    return {
      near, triangles, meshes, changedPixels, parent: hand.parent.name,
      local: hand.position.toArray(), world: hand.getWorldPosition(vertex).toArray(),
    };
  }

  return {
    giveWeapons,
    step(frames) {
      for (let i = 0; i < frames; i++) {
        time += 1000 / 60;
        draw(time);
      }
    },
    inspect() {
      try {
        renderScene();
        const reference = pixels();
        const shell = scene.getObjectByName('Alley shotgun shell');
        return {
          ...readWeapon(), nearPlane: camera.near,
          pumpZ: scene.getObjectByName('Alley shotgun pump')?.position.z,
          shell: shell?.visible ? shell.getWorldPosition(vertex).toArray() : null,
          right: measure('Right glove', reference),
          left: measure('Left glove', reference),
        };
      } finally {
        renderScene();
      }
    },
  };
}
