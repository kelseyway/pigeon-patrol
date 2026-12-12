import { pigeonStandHeight, sprinterSightRange } from './pigeon-variants.js';

const stride = .66;

function choice(items, random) {
  return items[Math.floor(random() * items.length)];
}

function hasExit(line, canMove) {
  return [line[0], line.at(-1)].some(node => node.edges.some(next => !line.includes(next) && canMove(node, next)));
}

function findHidingLine(ground, zone, count, random) {
  const nodes = ground.routes(zone).filter(node => node.hide);
  const available = new Set(nodes);
  function extend(line) {
    if (line.length === count) {
      return hasExit(line, () => true) ? line : undefined;
    }
    const tail = line.at(-1);
    for (const next of tail.edges) {
      if (available.has(next) && !line.includes(next)) {
        const result = extend([...line, next]);
        if (result) {
          return result;
        }
      }
    }
  }
  const offset = Math.floor(random() * nodes.length);
  const starts = [...nodes.slice(offset), ...nodes.slice(0, offset)];
  if (random() < .65) {
    starts.sort((a, b) => Number(b.under) - Number(a.under));
  }
  for (const start of starts) {
    const line = extend([start]);
    if (line) {
      return { zone, line };
    }
  }
}

function pathsFrom(start, limit, canMove, blocked = []) {
  const paths = new Map([[start, []]]);
  for (const [node, path] of paths) {
    if (path.length >= limit) {
      continue;
    }
    for (const next of node.edges) {
      if (!paths.has(next) && !blocked.includes(next) && canMove(node, next)) {
        paths.set(next, [...path, next]);
      }
    }
  }
  return paths;
}

export function createPigeonBreeds(ground, random, onCall, pose) {
  let nextFlock = 0;
  const canMove = (node, next) => ground.path(node.position, next.position);

  function chooseHidingLine(places) {
    const first = Math.floor(random() * places.length);
    return [...places.slice(first), ...places.slice(0, first)].find(({ line }) =>
      line.every((node, i) => ground.clear(node.position) && (i === 0 || canMove(line[i - 1], node)))
        && hasExit(line, canMove));
  }

  function assign(birds, now) {
    const sprinterZones = new Set(ground?.corridors.filter(zone => ground.routes(zone).length > 2));
    const assigned = new Set();
    for (const bird of birds) {
      bird.flockId = 0;
      bird.loaferFlock = null;
      bird.groundSpawn = null;
      bird.breed = 'common';
      if (assigned.has(bird.startZone)) {
        continue;
      }
      if (sprinterZones.has(bird.startZone)) {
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
      const audience = { x: -8.897, y: 1.62, z: -68.766 };
      const spots = ground.routes(ground.alley).filter(node => ground.clear(node.position))
        .sort((a, b) => a.position.distanceToSquared(audience) - b.position.distanceToSquared(audience));
      const front = spots.find(node => node.position.z > audience.z + 3.2);
      const partner = front && spots.find(node => node.position.z > audience.z + 2.9
        && node.position.distanceToSquared(front.position) > .8 ** 2
        && node.position.distanceToSquared(front.position) < 2.2 ** 2 && canMove(front, node));
      if (partner) {
        const duet = birds.filter(bird => bird.breed === 'common').slice(-2);
        duet.forEach((bird, index) => {
          bird.breed = 'busker';
          bird.groundSpawn = { zone: ground.alley, node: index ? partner : front };
          bird.beatOffset = index * .6;
        });
      }
    }

    const count = 3 + Math.floor(random() * 3);
    const rooms = ground.hiding;
    const small = [];
    const large = [];
    for (const zone of rooms) {
      const place = findHidingLine(ground, zone, count, random);
      if (place) {
        large.push(place);
      }
      const pair = findHidingLine(ground, zone, 2, random);
      if (pair) {
        small.push(pair);
      }
    }
    // Keep the existing population size and reserve its ordinary slots for the round's jackpot birds.
    const slots = birds.filter(bird => bird.breed === 'common');
    if (slots.length < count) {
      return;
    }
    const selected = [];
    if (random() < .5 || !large.length) {
      const split = rooms.flatMap(zone => {
        const rest = findHidingLine(ground, zone, count - 2, random);
        return rest && small.some(place => place.zone !== zone) ? [rest] : [];
      });
      if (split.length) {
        const first = chooseHidingLine(split);
        const second = first && chooseHidingLine(small.filter(place => place.zone !== first.zone));
        if (second) {
          selected.push(first, second);
        }
      }
    }
    if (!selected.length) {
      const place = chooseHidingLine(large);
      if (place) {
        selected.push(place);
      }
    }

    let slot = Math.floor(random() * slots.length);
    for (const { zone, line } of selected) {
      nextFlock = nextFlock % 65535 + 1;
      const flock = { members: [], trail: line, callAt: now + 5 + random() * 7, fleeAt: now, moveAt: now };
      for (const node of line) {
        const bird = slots[slot++ % slots.length];
        bird.breed = 'loafer';
        bird.flockId = nextFlock;
        bird.loaferFlock = flock;
        bird.groundSpawn = { zone, node };
        flock.members.push(bird);
      }
    }
  }

  function spawn(bird, now) {
    const fixed = bird.breed === 'loafer' || bird.breed === 'busker';
    const zone = fixed ? bird.groundSpawn.zone : bird.startZone;
    const node = fixed ? bird.groundSpawn.node : choice(
      ground.routes(zone).filter(node => ground.clear(node.position)), random);
    if (!node || (bird.breed === 'busker' && !ground.clear(node.position))) {
      return false;
    }
    bird.zone = zone;
    bird.floorY = node.position.y - pigeonStandHeight;
    bird.position.copy(node.position);
    bird.groundNode = node;
    bird.groundPath = [];
    bird.groundAhead = null;
    bird.observerNear = false;
    bird.groundWait = now + .7 + random() * 1.7;
    if (bird.breed === 'busker') bird.callAt = now + 2 + bird.beatOffset;
    bird.state = 'ground';
    bird.velocity.set(0, 0, 0);
    bird.yaw = random() * 2 * Math.PI;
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
    if (bird.breed === 'sprinter') {
      if (bird.state === 'ground') {
        bird.groundWait = now;
      }
      return;
    }
    const flock = bird.loaferFlock;
    const live = flock.members.filter(member => member.alive);
    if (now < flock.fleeAt || live.some(member => member.groundPath.length)) {
      return;
    }
    flock.fleeAt = now + 3.5;
    // Only either end of the existing line can lead. The flock follows one trail around cover.
    const indices = live.map(member => flock.trail.indexOf(member.groundNode));
    const trail = flock.trail.slice(Math.min(...indices), Math.max(...indices) + 1);
    let best = -Infinity;
    let route;
    for (const line of [trail, [...trail].reverse()]) {
      const leader = line.at(-1);
      const paths = pathsFrom(leader, 7, canMove, line.slice(0, -1));
      for (const [node, escape] of paths) {
        const score = node.position.distanceToSquared(origin) + escape.length * .30;
        if (escape.length && score > best) {
          best = score;
          route = [...line, ...escape];
        }
      }
    }
    if (!route) {
      return;
    }
    flock.moveAt = now + .45;
    const ordered = live.sort((a, b) => route.indexOf(b.groundNode) - route.indexOf(a.groundNode));
    for (let i = 0; i < ordered.length; i++) {
      const member = ordered[i];
      member.groundPath = route.slice(route.indexOf(member.groundNode) + 1, route.length - i);
      member.groundAhead = ordered[i - 1] ?? null;
      member.state = 'frozen';
    }
    flock.trail = route;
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
      if (observer.distanceToSquared(bird.position) < 2.05 ** 2 && sees(observer, bird.position)) {
        startle(bird, observer, now);
      }
      if (now >= flock.callAt && !flock.members.some(member => member.alive && member.groundPath.length)) {
        flock.callAt = now + 9 + random() * 9;
        onCall('coo', bird);
      }
    } else {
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
    }

    const goal = bird.groundPath[0];
    bird.velocity.set(0, 0, 0);
    if (bird.loaferFlock && now < bird.loaferFlock.moveAt) {
      bird.state = 'frozen';
      pose(bird, dt);
      return;
    }
    bird.state = 'ground';
    if (goal && dt > 0) {
      const distance = bird.position.distanceTo(goal.position);
      const speed = bird.breed === 'loafer' ? .84 : 3.5;
      const fraction = distance ? Math.min(1, speed * dt / distance) : 1;
      const step = bird.velocity.copy(bird.position).lerp(goal.position, fraction);
      const ahead = bird.groundAhead;
      if (ahead?.alive && step.distanceToSquared(ahead.position) < (stride * .79) ** 2) {
        bird.velocity.set(0, 0, 0);
      } else if (ground.path(bird.position, step)) {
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
        const members = bird.loaferFlock?.members ?? [bird];
        for (const member of members) {
          member.groundPath = [];
        }
      }
      if (!bird.groundPath.length) {
        bird.groundWait = now + .85 + random() * 1.8;
      }
    }
    pose(bird, dt);
  }

  return { assign, spawn, startle, update };
}
