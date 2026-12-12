import { Vector3 } from 'three';

const names = ['Left fatigues', 'Right fatigues', 'Left boot', 'Right boot', 'Jacket hem'];

export function createLegsVisual({ draw, renderScene, renderer, camera, root, physics, getPose }) {
  const sample = document.createElement('canvas');
  sample.width = 640;
  sample.height = 400;
  const context = sample.getContext('2d', { willReadFrequently: true });
  const vertex = new Vector3();
  const projected = new Vector3();
  const lowest = new Vector3();
  let time = performance.now();

  function pixels() {
    context.drawImage(renderer.domElement, 0, 0, sample.width, sample.height);
    return context.getImageData(0, 0, sample.width, sample.height).data;
  }

  function measure(part, withPart) {
    if (!part) return { missing: true };
    const bounds = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, near: Infinity };
    lowest.y = Infinity;
    let vertices = 0;
    part.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      const count = mesh.geometry.getAttribute('position').count;
      vertices += count;
      for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld);
        if (vertex.y < lowest.y) lowest.copy(vertex);
        projected.copy(vertex).applyMatrix4(camera.matrixWorldInverse);
        bounds.near = Math.min(bounds.near, -projected.z);
        projected.applyMatrix4(camera.projectionMatrix);
        bounds.left = Math.min(bounds.left, projected.x);
        bounds.right = Math.max(bounds.right, projected.x);
        bounds.bottom = Math.min(bounds.bottom, projected.y);
        bounds.top = Math.max(bounds.top, projected.y);
      }
    });
    const floor = vertices ? physics.floor(lowest.x, physics.feet.y, lowest.z, .2) : undefined;
    const visible = part.visible;
    part.visible = false;
    let withoutPart;
    try {
      renderScene();
      withoutPart = pixels();
    } finally {
      part.visible = visible;
    }
    let changedPixels = 0;
    for (let i = 0; i < withPart.length; i += 4) {
      const delta = Math.max(
        Math.abs(withPart[i] - withoutPart[i]),
        Math.abs(withPart[i + 1] - withoutPart[i + 1]),
        Math.abs(withPart[i + 2] - withoutPart[i + 2]),
      );
      changedPixels += Number(delta > 24);
    }
    return { vertices, changedPixels, bounds, clearance: floor === undefined ? null : lowest.y - floor };
  }

  return {
    step(frames = 1) {
      for (let i = 0; i < frames; i++) {
        time += 1000 / 60;
        draw(time);
      }
    },
    inspect() {
      try {
        renderScene();
        const fullFrame = pixels();
        const parts = Object.fromEntries(names.map(name => [name, measure(root.getObjectByName(name), fullFrame)]));
        return {
          ...getPose(), pitch: camera.rotation.x, yaw: camera.rotation.y,
          cameraNear: camera.near, feet: physics.feet.toArray(), rootVisible: root.visible, parts,
        };
      } finally {
        renderScene();
      }
    },
  };
}
