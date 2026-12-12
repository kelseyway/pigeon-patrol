import { Euler, Raycaster, Vector3 } from 'three';

export const grenadeStock = 2;
export const grenadeRechargeSeconds = 8;
export const grenadeThrowInterval = 0.3;
export const grenadeRadius = 4.2;
const fuseSeconds = 2.2;
const bodyRadius = 0.078;

export function createGrenadeBody(position = new Vector3(), rotation = new Euler()) {
  return { position, rotation, velocity: new Vector3(), fuse: 0, grounded: false };
}

export function createGrenadeMotion(collider, onImpact) {
  const ray = new Raycaster();
  ray.firstHitOnly = true;
  ray.roomProps = true;
  const hits = [];
  const step = new Vector3();
  const normal = new Vector3();
  const start = new Vector3();
  const down = new Vector3(0, -1, 0);

  function contact(origin, travel, distance) {
    ray.set(origin, travel);
    ray.near = 0.002;
    ray.far = distance;
    hits.length = 0;
    ray.intersectObject(collider, false, hits);
    return hits[0];
  }

  return {
    launch(body, origin, heading) {
      start.copy(origin).addScaledVector(heading, 0.26);
      start.y -= 0.12;
      step.copy(start).sub(origin);
      const length = step.length();
      const hit = contact(origin, step.normalize(), length + bodyRadius);
      body.position.copy(origin).addScaledVector(step,
        hit ? Math.max(0, hit.distance - bodyRadius - 0.006) : length);
      body.velocity.copy(heading).multiplyScalar(8.2);
      body.velocity.y += 2.1;
      body.rotation.set(0.3, 0.6, 0.2);
      body.grounded = false;
      body.fuse = fuseSeconds;
    },
    update(body, dt) {
      body.fuse = Math.max(0, body.fuse - dt);
      if (body.fuse === 0) {
        return true;
      }
      if (body.grounded) {
        if (contact(body.position, down, bodyRadius + 0.009)) {
          return false;
        }
        body.grounded = false;
      }
      const substeps = Math.max(1, Math.ceil(dt / 0.018));
      const interval = dt / substeps;
      for (let i = 0; i < substeps; i++) {
        body.velocity.y -= 9.8 * interval;
        step.copy(body.velocity).multiplyScalar(interval);
        const distance = step.length();
        const hit = distance > 0 ? contact(body.position, step.normalize(), distance + bodyRadius) : null;
        if (hit) {
          normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
          if (normal.dot(step) > 0) {
            normal.negate();
          }
          onImpact(hit, body.velocity, normal);
          body.position.copy(hit.point).addScaledVector(normal, bodyRadius + 0.002);
          body.velocity.reflect(normal).multiplyScalar(normal.y > 0.5 ? 0.48 : 0.6);
          if (normal.y > 0.5 && body.velocity.lengthSq() < 0.24) {
            body.velocity.set(0, 0, 0);
            body.grounded = true;
            break;
          }
        } else {
          body.position.addScaledVector(body.velocity, interval);
        }
        // A shallow travelling ray reaches a floor later than the body's lower edge.
        const support = contact(body.position, down, bodyRadius + 0.002);
        if (support) {
          normal.copy(support.face.normal).transformDirection(support.object.matrixWorld);
          if (normal.y < 0) {
            normal.negate();
          }
          if (normal.y > 0.5) {
            body.position.copy(support.point).addScaledVector(normal, bodyRadius + 0.002);
            if (body.velocity.dot(normal) < 0) {
              body.velocity.reflect(normal).multiplyScalar(0.48);
            }
            if (body.velocity.lengthSq() < 0.24) {
              body.velocity.set(0, 0, 0);
              body.grounded = true;
              break;
            }
          }
        }
        body.rotation.x += interval * 7;
        body.rotation.z += interval * 5;
      }
      return false;
    },
  };
}
