import { Raycaster } from 'three';
import { bazooka } from './bazooka-rules.js';

const surfaceClearance = .035;

export function createRocket(origin, heading) {
  return { position: origin.clone(), heading: heading.clone().normalize(), remaining: bazooka.range };
}

export function createRocketMotion(collider, actorDistance) {
  const ray = new Raycaster();
  ray.firstHitOnly = true;
  ray.roomProps = true;
  const hits = [];

  return function advance(rocket, dt, owner) {
    const distance = Math.min(rocket.remaining, bazooka.speed * dt);
    if (distance <= 0) {
      return false;
    }
    ray.set(rocket.position, rocket.heading);
    ray.far = distance;
    hits.length = 0;
    ray.intersectObject(collider, false, hits);
    const wall = hits[0];
    const boundary = wall?.distance ?? distance;
    ray.far = boundary;
    const actor = actorDistance(ray, owner);
    if (actor < boundary || (!wall && actor === boundary)) {
      rocket.position.addScaledVector(rocket.heading, actor);
      return true;
    }
    if (wall) {
      // Leave the blast center in front of the hit surface for the existing cover checks.
      const clearance = Math.min(surfaceClearance, bazooka.range - rocket.remaining + boundary);
      rocket.position.addScaledVector(rocket.heading, boundary - clearance);
      return true;
    }
    rocket.position.addScaledVector(rocket.heading, distance);
    rocket.remaining -= distance;
    return rocket.remaining === 0;
  };
}
