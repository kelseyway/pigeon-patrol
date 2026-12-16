import { pigeonStandHeight, sprinterSightRange } from './pigeon-variants.js';

function choice(items, random) {
  return items[Math.floor(random() * items.length)];
}

function pathsFrom(start, limit, canMove) {
  const paths = new Map([[start, []]]);
  for (const [node, path] of paths) {
    if (path.length >= limit) {
      continue;
    }
    for (const next of node.edges) {
      if (!paths.has(next) && canMove(node, next)) {
        paths.set(next, [...path, next]);
      }
    }
  }
  return paths;
}

export function createPigeonBreeds(ground, random, onCall, pose) {
  let nextFlock = 0;
  function chooseEncounters() {
    const floors = new Map();
    for (const zone of ground.flockRooms) {
      const encounters = ground.encounters(zone);
      const candidates = new Set(encounters.flatMap(({ nodes }) => nodes));
      const clear = new Set([...candidates].filter(node => ground.clear(node.position)));
      const clusters = encounters.map(({ nodes }) => nodes.filter(node => clear.has(node)))
        .filter(nodes => nodes.length >= 5);
      if (!clusters.length) continue;
      const rooms = floors.get(zone.floor) ?? [];
      rooms.push({ zone, clusters });
      floors.set(zone.floor, rooms);
    }
    const pools = [...floors.values()];
    if (pools.flat().length < 3) return [];
    const takeRoom = rooms => rooms.splice(Math.floor(random() * rooms.length), 1)[0];
    // On the two-floor office map, reserve a room on each floor before drawing the extra floor.
    const chosen = [];
    const unusedFloors = [...pools];
    while (chosen.length < 3) {
      const rooms = unusedFloors.length ? takeRoom(unusedFloors) : choice(pools.filter(rooms => rooms.length), random);
      chosen.push(takeRoom(rooms));
    }
    return chosen;
  }

  function assign(birds, now) {
    const sprinterZones = new Set(ground?.corridors.filter(zone => ground.routes(zone).length > 2));
    const assigned = new Set();
    for (const bird of birds) {
      bird.flockId = 0;
      bird.loaferFlock = null;
      bird.groundSpawn = null;
      bird.breed = 'common';
      if (bird.roofPerch) continue;
      if (assigned.has(bird.startZone)) {
        continue;
      }
      if (ground?.bathroom && bird.startZone === ground.bathroom && ground.routes(ground.bathroom).length) {
        bird.breed = 'toilet';
      } else if (sprinterZones.has(bird.startZone)) {
        bird.breed = 'sprinter';
      } else if (bird.number % 5 === 2 && !/stair|corridor|passage/i.test(bird.startZone.name)) {
        bird.breed = 'lookout';
      }
      assigned.add(bird.startZone);
    }
    if (!ground) {
      return;
    }
    if (ground.alley) {
      const spots = ground.routes(ground.alley).filter(node => ground.clear(node.position))
        .filter(node => Math.abs(node.position.z + 64.16) < .4);
      // Leave the centre of the alley open for the pickup and its approach.
      const front = spots.find(node => node.position.x > -8.3);
      const partner = front && spots.find(node => node.position.x < -9.9 && ground.path(front.position, node.position));
      if (partner) {
        const duet = birds.filter(bird => bird.breed === 'common' && !bird.roofPerch).slice(-2);
        duet.forEach((bird, index) => {
          bird.breed = 'busker';
          bird.groundSpawn = { zone: ground.alley, node: index ? partner : front };
          bird.beatOffset = index * .6;
        });
      }
    }

    // Keep the existing population and leave the other breeds in their assigned slots.
    const slots = birds.filter(bird => bird.breed === 'common' && !bird.roofPerch);
    if (slots.length < 15) return;
    let slot = Math.floor(random() * slots.length);
    let extra = Math.min(3, slots.length - 15);
    for (const { zone, clusters } of chooseEncounters()) {
      const large = clusters.filter(nodes => nodes.length >= 6);
      const count = extra && large.length && random() < .5 ? 6 : 5;
      extra -= count - 5;
      const nodes = choice(count === 6 ? large : clusters, random);
      nextFlock = nextFlock % 65535 + 1;
      const flock = { callAt: now + 5 + random() * 7 };
      for (const node of nodes.slice(0, count)) {
        const bird = slots[slot++ % slots.length];
        bird.breed = 'loafer';
        bird.flockId = nextFlock;
        bird.loaferFlock = flock;
        bird.groundSpawn = { zone, node };
      }
    }
  }

  function spawn(bird, now) {
    const fixed = bird.breed === 'loafer' || bird.breed === 'busker';
    const zone = fixed ? bird.groundSpawn.zone : bird.startZone;
    const lanes = fixed ? [] : ground.routes(zone).filter(node => ground.clear(node.position));
    // The two open cubicles opposite the downstairs entrance lead into the aisle.
    const stalls = bird.breed === 'toilet' ? lanes.filter(({ position: p }) =>
      p.x > -21 && p.x < -19 && Math.abs(p.z + 22.88) < .1) : [];
    const node = fixed ? bird.groundSpawn.node : choice(stalls.length ? stalls : lanes, random);
    if (!node || (bird.breed === 'busker' && !ground.clear(node.position))) {
      return false;
    }
    bird.zone = zone;
    bird.floorY = node.position.y - pigeonStandHeight;
    bird.position.copy(node.position);
    bird.groundNode = node;
    bird.groundPath = [];
    bird.observerNear = false;
    bird.groundWait = now + .7 + random() * 1.7;
    if (bird.breed === 'busker') bird.callAt = now + 2 + bird.beatOffset;
    bird.state = 'ground';
    bird.velocity.set(0, 0, 0);
    bird.yaw = bird.breed === 'toilet' ? Math.PI : random() * 2 * Math.PI;
    bird.fold = bird.quiet = 1;
    pose(bird, 0);
    return true;
  }

  function startle(bird, origin, now) {
    if (bird.breed === 'busker') {
      bird.groundWait = now + 2;
      bird.yaw = Math.atan2(origin.x - bird.position.x, origin.z - bird.position.z);
      return;
    }
    if (bird.breed === 'sprinter' && bird.state === 'ground') {
      bird.groundWait = now;
    }
  }

  function update(bird, dt, now, observer, sees) {
    if (bird.breed === 'busker') {
      if (now >= bird.groundWait) {
        if (observer.distanceToSquared(bird.position) < 5 ** 2 && sees(observer, bird.position)) {
          bird.yaw = Math.atan2(bird.position.x - observer.x, bird.position.z - observer.z);
        }
        if (now >= bird.callAt) {
          onCall('coo', bird);
          bird.callAt = now + 7;
        }
        pose(bird, dt);
      }
      return;
    }
    if (bird.breed === 'loafer') {
      const flock = bird.loaferFlock;
      if (now >= flock.callAt) {
        flock.callAt = now + 9 + random() * 9;
        onCall('coo', bird);
      }
      pose(bird, dt);
      return;
    }
    const near = observer.distanceToSquared(bird.position) < sprinterSightRange ** 2 && sees(observer, bird.position);
    const approached = near && !bird.observerNear;
    bird.observerNear = near;
    if (!bird.groundPath.length && (approached || now >= bird.groundWait)) {
      const start = bird.groundNode;
      const exits = new Set(start.edges.filter(node => ground.path(bird.position, node.position)));
      const paths = pathsFrom(start, 6, (node, next) => node !== start || exits.has(next));
      const runs = [...paths.values()].filter(path => path.length >= 2);
      const bends = runs.filter(path => path.some(node => node.i !== start.i && node.j !== start.j));
      const cover = near && bends.find(path => !sees(observer, path.at(-1).position));
      bird.groundPath = cover || choice(bends.length ? bends : runs, random) || [];
      bird.groundWait = now + 1;
    }

    const goal = bird.groundPath[0];
    bird.velocity.set(0, 0, 0);
    bird.state = 'ground';
    if (goal && dt > 0) {
      const distance = bird.position.distanceTo(goal.position);
      const speed = bird.breed === 'toilet' ? .78 : 3.5;
      const fraction = distance ? Math.min(1, speed * dt / distance) : 1;
      const step = bird.velocity.copy(bird.position).lerp(goal.position, fraction);
      if (ground.path(bird.position, step)) {
        bird.yaw = Math.atan2(bird.position.x - goal.position.x, bird.position.z - goal.position.z);
        bird.velocity.sub(bird.position);
        bird.position.add(bird.velocity);
        bird.velocity.multiplyScalar(1 / Math.max(dt, .001));
        bird.state = 'running';
        if (fraction === 1) {
          bird.groundNode = bird.groundPath.shift();
        }
      } else {
        bird.velocity.set(0, 0, 0);
        bird.groundPath = [];
      }
      if (!bird.groundPath.length) {
        bird.groundWait = now + .85 + random() * 1.8;
      }
    }
    pose(bird, dt);
  }

  return { assign, spawn, startle, update };
}
