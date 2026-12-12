import { Vector3 } from 'three';
import { WalkingBody, playerRadius } from './physics.js';

export const birdBuffs = Object.freeze({
  fleetFeet: { name: 'Fleet Feet', seconds: 12 },
  bottomlessMagazine: { name: 'Bottomless Magazine', seconds: 8 },
  birdwatcher: { name: 'Birdwatcher', seconds: 15 },
});

export const cooRange = 12;
const sightCosine = .8;
const scanInterval = .15;
const cooInterval = .75;

export function createBirdBuffs() {
  const startedAt = {};
  const cued = new Set();
  let nextScanAt = 0;
  let nextCooAt = 0;

  function remaining(key, now) {
    const start = startedAt[key];
    return start === undefined ? 0 : Math.max(0, birdBuffs[key].seconds - (now - start));
  }

  function grant(key, now) {
    if (key === 'birdwatcher' && !remaining(key, now)) {
      cued.clear();
      nextScanAt = nextCooAt = now;
    }
    startedAt[key] = now;
  }

  function clearActive() {
    for (const key of Object.keys(startedAt)) {
      delete startedAt[key];
    }
    cued.clear();
    nextCooAt = nextScanAt = 0;
  }

  function inSight(eye, heading, point, distance, map) {
    const facing = (point.x - eye.x) * heading.x + (point.y - eye.y) * heading.y + (point.z - eye.z) * heading.z;
    return facing >= distance * sightCosine && map.clearSegment(eye, point, false, 'all', 0);
  }

  return {
    remaining,
    snapshot(now) {
      const active = {};
      for (const key of Object.keys(startedAt)) {
        const seconds = remaining(key, now);
        if (seconds > 0) {
          active[key] = seconds;
        }
      }
      return active;
    },
    grant,
    updateBirdwatcher(birds, eye, heading, map, now) {
      if (!remaining('birdwatcher', now) || now < nextScanAt || now < nextCooAt) {
        return;
      }
      nextScanAt = now + scanInterval;
      let closest = cooRange;
      let next;
      for (const bird of birds) {
        if (bird.breed !== 'loafer' || !bird.alive || cued.has(bird)) {
          continue;
        }
        const distance = eye.distanceTo(bird.position);
        // Furniture can conceal a bird, but a cue still needs an open path through the room.
        if (distance < closest && map.clearSegment(eye, bird.position, false, false, 0)
            && !inSight(eye, heading, bird.position, distance, map)) {
          closest = distance;
          next = bird;
        }
      }
      if (next) {
        cued.add(next);
        nextCooAt = now + cooInterval;
        return next.position;
      }
    },
    clearActive,
  };
}

export const hasBottomlessMagazine = (weapon, seconds) => weapon !== 'bazooka' && seconds > 0;

const foodHeight = .5;
const pickupRange = .8;
const pickupSpacing = 2 * pickupRange;
const respawnMinimum = 6;
const respawnJitter = 3;

export function createFoodPickups(map, collider, metadata, random = Math.random) {
  const support = new WalkingBody(collider);
  const candidates = [[], []];
  const slots = Object.keys(birdBuffs).map(key => ({ key }));
  const approach = new Vector3();
  let nextId = 0;

  // The marked walking routes connect to the office circulation and stairs.
  for (const [name, route] of Object.entries(metadata?.routes ?? {})) {
    const match = /^level_([12])_/.exec(name);
    if (!match) continue;
    const floorIndex = Number(match[1]) - 1;
    const floor = floorIndex ? map.upper : 0;
    const points = route.map(([x, north, y]) => new Vector3(x, y, -north));
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1];
      const end = points[i];
      const distance = start.distanceTo(end);
      if (Math.abs(start.y - floor) > .05 || Math.abs(end.y - floor) > .05) continue;
      for (let offset = .65; offset <= distance - .65; offset += 1.3) {
        const center = start.clone().lerp(end, offset / distance);
        if (candidates[floorIndex].some(point =>
          Math.hypot(point.x - center.x, point.z - center.z) < 1.1)) continue;
        const before = start.clone().lerp(end, (offset - .55) / distance);
        const after = start.clone().lerp(end, (offset + .55) / distance);
        const footing = [before, center, after].map(({ x, z }) => support.floor(x, floor, z, .1));
        if (footing.some(y => y === undefined || Math.abs(y - floor) > .09)) continue;
        if (![.13, foodHeight, 1.05, 1.65].every(height => {
          before.y = after.y = floor + height;
          return map.clearSegment(before, after, false, 'all', playerRadius, 0);
        })) continue;
        center.y = footing[1] + foodHeight;
        candidates[floorIndex].push(center);
      }
    }
  }

  function spawn(slot) {
    const choices = candidates[slot.floor].filter(point =>
      (!slot.previous || slot.previous.distanceToSquared(point) > pickupSpacing ** 2)
      && slots.every(other => !other.active || other.center.distanceToSquared(point) > pickupSpacing ** 2)
      && map.spawnClear(point, .24));
    if (!choices.length) return false;
    slot.center = choices[Math.floor(random() * choices.length)];
    slot.previous = slot.center;
    slot.active = { id: ++nextId, key: slot.key, position: slot.center.toArray() };
    return true;
  }

  return {
    reset(now) {
      const first = Math.floor(random() * slots.length);
      const floor = random() < .5 ? 0 : 1;
      for (const slot of slots) {
        slot.active = null;
        slot.readyAt = now;
      }
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[(first + i) % slots.length];
        const preferred = i === 1 ? 1 - floor : floor;
        slot.floor = candidates[preferred].length ? preferred : 1 - preferred;
        spawn(slot);
      }
    },
    snapshot() {
      return slots.flatMap(slot => slot.active ? [slot.active] : []);
    },
    respawn(now) {
      let changed = false;
      for (const slot of slots) {
        if (!slot.active && now >= slot.readyAt) {
          if (spawn(slot)) changed = true;
          else slot.readyAt = now + respawnMinimum;
        }
      }
      return changed;
    },
    claim(feet, grounded, now, collect) {
      if (!grounded || !slots.some(slot => slot.active
        && Math.hypot(feet.x - slot.center.x, feet.z - slot.center.z) <= pickupRange)) return false;
      const floor = support.floor(feet.x, feet.y, feet.z, .02);
      if (floor === undefined || Math.abs(feet.y - floor) > .005) return false;
      let changed = false;
      for (const slot of slots) {
        if (!slot.active || Math.abs(feet.y + foodHeight - slot.center.y) > .12) continue;
        approach.copy(feet).y += foodHeight;
        if (approach.distanceToSquared(slot.center) > pickupRange ** 2
          || !map.clearSegment(approach, slot.center, false, false, 0, 0)) continue;
        slot.active = null;
        slot.readyAt = now + respawnMinimum + random() * respawnJitter;
        collect(slot.key);
        changed = true;
      }
      return changed;
    },
  };
}
