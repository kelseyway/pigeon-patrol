export const birdBuffs = Object.freeze({
  fleetFeet: { name: 'Fleet Feet', seconds: 12 },
  bottomlessMagazine: { name: 'Bottomless Magazine', seconds: 8 },
  birdwatcher: { name: 'Birdwatcher', seconds: 15 },
});

const discoveryRange = 10;
const approachRange = 2.5;
export const cooRange = 12;
const sightCosine = .8;
const scanInterval = .15;
const cooInterval = .75;

export function createBirdBuffs() {
  const startedAt = {};
  const discovered = new Set();
  const cued = new Set();
  let nextScanAt = 0;
  let nextCooAt = 0;

  function remaining(key, now) {
    const start = startedAt[key];
    return start === undefined ? 0 : Math.max(0, birdBuffs[key].seconds - (now - start));
  }

  function grant(key, now) {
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
    rewardKill(bird, now) {
      if (bird.breed === 'sprinter') {
        grant('fleetFeet', now);
        return 'fleetFeet';
      }
      if (bird.breed === 'lookout') {
        grant('bottomlessMagazine', now);
        return 'bottomlessMagazine';
      }
    },
    updateBirdwatcher(birds, eye, heading, map, now) {
      if (now < nextScanAt) {
        return;
      }
      nextScanAt = now + scanInterval;
      for (const bird of birds) {
        if (bird.breed !== 'loafer' || !bird.alive || bird.flockId == null || discovered.has(bird.flockId)) {
          continue;
        }
        const distance = eye.distanceTo(bird.position);
        const discoveredBird = distance <= approachRange
          ? map.clearSegment(eye, bird.position, false, false, 0)
          : distance <= discoveryRange && inSight(eye, heading, bird.position, distance, map);
        if (discoveredBird) {
          discovered.add(bird.flockId);
          if (!remaining('birdwatcher', now)) {
            cued.clear();
            nextCooAt = now;
          }
          grant('birdwatcher', now);
        }
      }
      if (!remaining('birdwatcher', now) || now < nextCooAt) {
        return;
      }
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
    reset() {
      clearActive();
      discovered.clear();
    },
  };
}

export const hasBottomlessMagazine = (weapon, seconds) => weapon !== 'bazooka' && seconds > 0;
