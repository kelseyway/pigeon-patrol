import { Frustum, Group, Matrix4, Mesh, MeshBasicMaterial, OctahedronGeometry, Vector3 } from 'three';

export function createJackpotGlints(scene, camera, map) {
  const group = new Group();
  group.name = 'Medlo Pigeon jackpot glints';
  scene.add(group);

  const geometry = new OctahedronGeometry(1);
  const material = new MeshBasicMaterial({
    color: 0xffce72, transparent: true, opacity: .8, depthTest: true, depthWrite: false,
  });
  const glints = new Map();
  const clip = new Matrix4();
  const view = new Frustum();
  const anchor = new Vector3();
  const point = new Vector3();
  const floorBoundary = map.upper / 2;

  return {
    clear() {
      glints.clear();
      group.clear();
    },
    update(birds, feetY, now) {
      for (const glint of glints.values()) glint.visible = false;

      const upper = feetY >= floorBoundary;
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      view.setFromProjectionMatrix(clip);
      for (const bird of birds) {
        if (bird.breed !== 'loafer' || !bird.flockId || bird.alive === false || bird.state === 'down'
            || !bird.root.visible || (bird.position.y >= floorBoundary) !== upper) {
          continue;
        }
        let glint = glints.get(bird.flockId);
        if (glint?.visible) continue;

        const phase = now * 2.2 + bird.flockId * 2.39996;
        anchor.copy(bird.position);
        anchor.y += .09;
        point.copy(bird.position);
        point.x += .08 * Math.sin(phase);
        point.y += .31 + .055 * Math.sin(phase * 1.3);
        point.z += .08 * Math.cos(phase);
        if (!view.containsPoint(point) || !map.clearSegment(camera.position, anchor, false, 'all', 0, 0)
            || !map.clearSegment(camera.position, point, false, 'all', 0, 0)) {
          continue;
        }

        if (!glint) {
          glint = new Mesh(geometry, material);
          glints.set(bird.flockId, glint);
          group.add(glint);
        }
        const pulse = 1 + .18 * Math.sin(phase * 1.7);
        glint.position.copy(point);
        glint.rotation.set(.5, phase, .45 * Math.sin(phase));
        glint.scale.set(.026 * pulse, .076 * pulse, .014 * pulse);
        glint.visible = true;
      }
    },
  };
}
