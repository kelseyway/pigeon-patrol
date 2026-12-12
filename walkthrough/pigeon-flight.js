import { MathUtils, Raycaster, Vector3 } from 'three';
import { roofPigeonPerches } from './gallery-roof.js';
import { createPigeonBreeds } from './pigeon-breeds.js';
import { createPigeonGround } from './pigeon-ground.js';
import { fatFootDrop, perchHeight } from './pigeon-model.js';
import { isGroundBreed, pigeonStandHeight, pigeonWingRate, rollPigeonVariant } from './pigeon-variants.js';

const up = new Vector3(0, 1, 0);
const down = new Vector3(0, -1, 0);
const clamp = MathUtils.clamp;
const tau = Math.PI * 2;
const cellSize = 3;
const axes = [up, down, new Vector3(1, 0, 0), new Vector3(-1, 0, 0),
  new Vector3(0, 0, 1), new Vector3(0, 0, -1)];
const worldPoint = ([x, north, y]) => new Vector3(x, y, -north);

function turn(current, desired, maximum) {
  const change = MathUtils.euclideanModulo(desired - current + Math.PI, tau) - Math.PI;
  return clamp(change, -maximum, maximum);
}

function label(name) {
  return name.replace(/^L\d+ \/ /, '').replace(/^L2-OFF-/, 'Private office ');
}

export function pigeonSpawnSlots(map) {
  const slots = map.zones.flatMap(startZone => Array.from({ length: Math.min(startZone.count, startZone.nodes.length) },
    () => ({ startZone })));
  const roofZone = { name: 'Gallery roof', floor: 1 };
  for (const [index, roofPerch] of (map.roofPerches ?? []).entries()) {
    slots.push({ startZone: roofZone, roofPerch, giant: index === 0 });
  }
  return slots;
}

export function createFlightMap(collider, metadata, doors = []) {
  const upper = metadata.levels[1].elevation_m;
  const ray = new Raycaster();
  ray.firstHitOnly = true;
  const hits = [];
  const grid = new Map();
  const zones = [];
  const vector = new Vector3();
  const lateral = new Vector3();
  const point = new Vector3();
  const slope = new Vector3();

  function contact(origin, direction, distance, planning = false, props = false) {
    ray.set(origin, direction);
    ray.near = 0.005;
    ray.far = distance;
    ray.flightPlanning = planning;
    ray.propFloor = props === true;
    ray.roomProps = props === 'all';
    hits.length = 0;
    ray.intersectObject(collider, false, hits);
    return hits[0];
  }

  function nearby(position, distance) {
    const nodes = [];
    for (let x = Math.floor((position.x - distance) / cellSize);
      x <= Math.floor((position.x + distance) / cellSize); x++) {
      for (let z = Math.floor((position.z - distance) / cellSize);
        z <= Math.floor((position.z + distance) / cellSize); z++) {
        for (const node of grid.get(x + ',' + z) ?? []) {
          const squared = position.distanceToSquared(node.position);
          if (squared <= distance * distance) {
            nodes.push({ node, squared });
          }
        }
      }
    }
    return nodes.sort((a, b) => a.squared - b.squared);
  }

  function zone(name, floor, count, bounds) {
    const result = { name, floor, count, bounds, nodes: [] };
    zones.push(result);
    return result;
  }

  function add(position, area, stair = false) {
    if (nearby(position, 0.58).length) {
      return;
    }
    const floor = area.floor ? upper : 0;
    const support = contact(position, down, stair ? 2.1 : position.y - floor + 0.26, true);
    if (!support || axes.some(direction => contact(position, direction, 0.25, true, true))) {
      return;
    }
    const key = Math.floor(position.x / cellSize) + ',' + Math.floor(position.z / cellSize);
    if (!grid.has(key)) {
      grid.set(key, []);
    }
    const node = { position, zone: area, floor, stair, neighbours: undefined };
    grid.get(key).push(node);
    area.nodes.push(node);
  }

  const rooms = metadata.room_layout.filter(room => !/solid wall/i.test(room.name))
    .sort((a, b) => {
      const size = ({ bounds_blender_xy_m: [west, east, south, north] }) => (east - west) * (north - south);
      return size(a) - size(b);
    });
  for (const room of rooms) {
    const [west, east, south, north] = room.bounds_blender_xy_m;
    const floor = room.floor === 2 ? upper : 0;
    const width = east - west;
    const depth = north - south;
    const name = label(room.name);
    const minCount = /^(Team office|Boardroom A|Ground lift gallery|Upper lift and pinboard gallery)$/.test(name) ? 2 : 1;
    const count = clamp(Math.ceil(width * depth / 66), minCount, 4);
    const area = zone(name, room.floor - 1, count, room.bounds_blender_xy_m);
    const columns = Math.max(2, Math.ceil(width / 2.35));
    const rows = Math.max(2, Math.ceil(depth / 2.35));
    for (let col = 0; col < columns; col++) {
      for (let row = 0; row < rows; row++) {
        const x = west + (col + 0.5) / columns * width;
        const z = -(south + (row + 0.5) / rows * depth);
        add(new Vector3(x, floor + ((col + row) % 2 ? 1.56 : 1.93), z), area);
      }
    }
  }

  const groundHall = zone('Ground-floor corridors', 0, 3);
  const upperHall = zone('Upper-floor corridors', 1, 3);
  const stairwell = zone('Stairwell', 0, 2);
  for (const [name, route] of Object.entries(metadata.routes)) {
    const stair = name === 'stair_bottom_to_top_blender_xyz_m';
    const vertices = route.map(worldPoint);
    for (let i = 0; i < vertices.length; i++) {
      const from = vertices[i];
      const to = vertices[i + 1] ?? from;
      const samples = Math.max(1, Math.ceil(from.distanceTo(to) / 1.5));
      for (let j = 0; j < samples; j++) {
        const position = from.clone().lerp(to, j / samples);
        const floor = position.y > upper * 0.75 ? 1 : 0;
        const area = stair ? stairwell : zones.find(area => {
          if (area.floor !== floor || !area.bounds) {
            return false;
          }
          const [west, east, south, north] = area.bounds;
          return position.x > west + .16 && position.x < east - .16
            && -position.z > south + .16 && -position.z < north - .16;
        }) ?? (floor ? upperHall : groundHall);
        position.y += stair ? 0.88 : 1.62;
        add(position, area, stair);
      }
    }
  }

  function clearSegment(from, to, planning, props = false, width = .16, groundPadding) {
    vector.subVectors(to, from);
    const length = vector.length();
    if (length < (groundPadding === undefined ? .12 : .005)) {
      return true;
    }
    vector.divideScalar(length);
    if (contact(from, vector, length + (groundPadding ?? .075), planning, props)) {
      return false;
    }
    if (width) {
      lateral.crossVectors(vector, up).normalize();
      for (const offset of [-width, width]) {
        point.copy(from).addScaledVector(lateral, offset);
        if (contact(point, vector, length + (groundPadding ?? 0), planning, props)) {
          return false;
        }
      }
    }
    return true;
  }

  function edges(node) {
    if (node.neighbours) {
      return node.neighbours;
    }
    const local = [];
    const distant = [];
    for (const { node: next, squared } of nearby(node.position, 6.6)) {
      const hops = squared > 3.2 ** 2 ? distant : local;
      if (hops.length >= (hops === local ? 5 : 3) || squared < .62 ** 2
          || Math.abs(next.position.y - node.position.y) > Math.sqrt(squared) * .58
          || (!next.stair && !node.stair && next.floor !== node.floor)) {
        continue;
      }
      if (clearSegment(node.position, next.position, true)) {
        hops.push(next);
        if (local.length >= 5 && distant.length >= 3) {
          break;
        }
      }
    }
    node.neighbours = [...local, ...distant];
    return node.neighbours;
  }

  const activeZones = zones.filter(area => {
    area.nodes = area.nodes.filter(node => edges(node).length > 0);
    return area.nodes.length;
  });
  function spawnClear(position, clearance) {
    return !axes.some(direction => contact(position, direction, clearance, false, 'all'));
  }
  return {
    upper,
    roofPerches: roofPigeonPerches,
    ground: createPigeonGround(activeZones, upper, contact, clearSegment, doors),
    sees(from, to) {
      vector.subVectors(to, from);
      const distance = vector.length();
      return distance < .08 || !contact(from, vector.divideScalar(distance), distance - .04, false, 'all');
    },
    zones: activeZones,
    edges,
    clearSegment,
    spawnClear,
    nearest(position, distance) { return nearby(position, distance); },
    sweep(from, direction, length, props = true, width = 0) {
      let hit = contact(from, direction, length, false, props)?.distance;
      if (width) {
        lateral.crossVectors(direction, up).normalize();
        for (const offset of [-width, width]) {
          point.copy(from).addScaledVector(lateral, offset);
          hit = Math.min(hit ?? Infinity, contact(point, direction, length, false, props)?.distance ?? Infinity);
        }
      }
      return hit === Infinity ? undefined : hit;
    },
    surface(origin, low) {
      const hit = contact(origin, down, origin.y - low, false, 'all');
      if (hit && slope.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y > 0.68) {
        return hit;
      }
    },
    safe(start, finish, width) {
      return clearSegment(start, finish, false, true, width) && !contact(finish, up, 0.26, false, true);
    },
  };
}

export function applyPigeonPose(bird) {
  const { root, joints, wings } = bird;
  const perched = bird.state === 'perched';
  const landing = bird.state === 'landing';
  const grounded = bird.state === 'ground' || bird.state === 'running' || bird.state === 'frozen';
  const running = bird.state === 'running';
  const quiet = bird.quiet ?? 0;
  const stroke = Math.sin(bird.phase);
  const amplitude = (bird.glide > 0 ? .065 : bird.takeoff > 0 ? 1.07 : .82)
    * (bird.rare ? .69 : 1) * (1 - bird.fold);
  const wobble = running ? stroke * (bird.breed === 'loafer' ? .14 : .065)
    : bird.breed === 'busker' ? stroke * .18 : bird.rare ? stroke * .10 * (1 - quiet) : 0;
  root.rotation.set(landing ? clamp(bird.pitch + quiet * .50, -.34, .34) : perched ? .016 : bird.pitch,
    bird.yaw, bird.bank + wobble, 'YXZ');
  const folded = bird.fold > .83;
  joints.folded.visible = folded;
  for (const { side, shoulder, wrist } of wings) {
    shoulder.visible = wrist.visible = !folded;
    shoulder.rotation.set(.08 + stroke * .117 * (1 - bird.fold) + bird.fold * .68,
      side * (.28 * Math.max(0, -stroke) * (1 - bird.fold) - 1.56 * bird.fold),
      side * (stroke * amplitude - .035 - bird.fold * .24), 'YXZ');
    shoulder.scale.x = 1 - bird.fold * .27;
    wrist.rotation.set(-.07 + Math.cos(bird.phase - .62) * .20 * (1 - bird.fold),
      side * (-.34 * bird.fold + .19 * Math.max(0, -stroke)),
      side * (Math.sin(bird.phase - .77) * .40 * (1 - bird.fold) - .18 * bird.fold));
  }
  joints.feet.position.y = 0.048 * (1 - quiet) - (bird.rare ? fatFootDrop : 0);
  joints.feet.rotation.x = running ? Math.sin(bird.phase * 2) * .16 : -.68 * (1 - quiet);
  if (grounded) {
    joints.feet.position.y += perchHeight(bird) - pigeonStandHeight / bird.root.scale.y;
  }
  joints.tail.scale.x = 1 + quiet * .53 + Math.abs(bird.bank) * .34;
  if (bird.breed === 'busker') joints.tail.scale.x += .4 * (1 + stroke);
  joints.tail.rotation.y = bird.breed === 'loafer' ? .30 : 0;
  joints.tail.rotation.z = bird.breed === 'loafer' ? -.20 : 0;
  joints.tail.rotation.x = -.12 * Math.sin(bird.phase * .5) * (1 - bird.fold) + quiet * .15;
  joints.head.rotation.y = perched ? .42 * Math.sin(bird.phase + bird.number * 5.9) : -root.rotation.z * .35;
  const peck = bird.state === 'ground' && bird.breed === 'loafer' ? Math.max(0, stroke) ** 6 : 0;
  joints.head.rotation.x = grounded ? -.84 * peck + (running ? .14 * stroke : 0)
    : perched ? .12 * stroke : -root.rotation.x * .69;
  joints.head.position.y = (bird.rare ? .153 : .087) - peck * .047;
  joints.head.position.z = (bird.rare ? -.123 : -.105) - peck * .038;
}

export function createFlightController(map, camera, { random = Math.random, onCall = () => {} } = {}) {
  let population = [];
  const sees = map.sees ?? (() => true);
  const breeds = createPigeonBreeds(map.ground, random, onCall, poseGround);
  const desired = new Vector3();
  const heading = new Vector3();
  const forward = new Vector3();
  const left = new Vector3();
  const detour = new Vector3();
  const perchProbe = new Vector3();
  const supportOrigin = new Vector3();
  const escape = new Vector3();
  const cameraHeading = new Vector3();
  const nearCamera = new Vector3();
  const occupied = new Map();
  const spawnPositions = [];

  function poseGround(bird, dt) {
    bird.phase += dt * tau * pigeonWingRate(bird);
    applyPigeonPose(bird);
  }

  function pose(bird, dt) {
    const perched = bird.state === 'perched';
    const landing = bird.state === 'landing';
    const quiet = perched ? 1 : landing ? clamp(1 - bird.position.distanceTo(bird.landing.point) / 1.4, 0, 1) : 0;
    bird.fold = MathUtils.damp(bird.fold, perched ? 1 : Math.max(bird.tuck, quiet * .44), 12, dt);
    bird.phase += dt * tau * pigeonWingRate(bird);
    bird.quiet = quiet;
    applyPigeonPose(bird);
  }


  function nextNode(bird, options, repel, width = null) {
    heading.set(-Math.sin(bird.yaw), 0, -Math.cos(bird.yaw));
    let best;
    let bestScore = -Infinity;
    for (const node of options) {
      desired.subVectors(node.position, bird.position);
      const distance = desired.length();
      if (distance < .33 || ((width !== null || node.zone !== bird.zone)
          && !map.clearSegment(bird.position, node.position, false, true, width ?? .15))) {
        continue;
      }
      desired.divideScalar(distance);
      let score = heading.dot(desired) * 1.55 + random() * 1.55 + Math.min(distance, 5.8) * .16;
      if (node === bird.previous) {
        score -= 2.1;
      }
      if (repel) {
        escape.subVectors(bird.position, repel).normalize();
        score += escape.dot(desired) * 2.15;
      }
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
    }
    return best;
  }

  function redirect(bird, repel) {
    const options = map.nearest(bird.position, 4.8).slice(0, 15).map(({ node }) => node);
    if (bird.rare) {
      return nextNode(bird, options, repel, .24);
    }
    return nextNode(bird, options, repel, .13) ?? nextNode(bird, options, repel, 0);
  }

  function recover(bird) {
    let best = .37;
    let target;
    const width = bird.rare ? .19 : 0;
    const padding = bird.rare ? .25 : .17;
    for (const angle of [Math.PI, 1.55, -1.55, 2.28, -2.28]) {
      detour.set(-Math.sin(bird.yaw + angle), .18, -Math.cos(bird.yaw + angle)).normalize();
      const space = (map.sweep(bird.position, detour, 1.35, true, width) ?? 1.35) - padding;
      if (space > best) {
        best = space;
        target = {
          position: bird.position.clone().addScaledVector(detour, space),
          zone: bird.zone, floor: bird.floorY, stair: false,
        };
      }
    }
    return target;
  }

  function landCandidate(bird, origin) {
    const floor = bird.floorY;
    const rightX = Math.cos(bird.yaw);
    const rightZ = -Math.sin(bird.yaw);
    let ground;
    for (const offset of [0, -.52, .52]) {
      perchProbe.set(origin.x + rightX * offset, origin.y, origin.z + rightZ * offset);
      supportOrigin.copy(perchProbe).y = Math.max(origin.y, floor + 1.42);
      const hit = map.surface(supportOrigin, floor - .09);
      if (!hit || hit.point.y > origin.y - .13 || hit.point.y - floor > 1.85) {
        continue;
      }
      const scale = bird.root.scale;
      const backX = Math.sin(bird.yaw) * .026 * scale.z;
      const backZ = Math.cos(bird.yaw) * .026 * scale.z;
      let footHeight = hit.point.y;
      let footing = true;
      for (const side of [-1, 1]) {
        const footOffset = .025 * scale.x * bird.joints.feet.scale.x * side;
        supportOrigin.set(hit.point.x + backX + rightX * footOffset,
          hit.point.y + .10, hit.point.z + backZ + rightZ * footOffset);
        const foot = map.surface(supportOrigin, hit.point.y - .024);
        if (!foot || foot.point.y > hit.point.y + .024) {
          footing = false;
          break;
        }
        footHeight = Math.max(footHeight, foot.point.y);
      }
      if (!footing) {
        continue;
      }
      const point = hit.point.clone();
      point.y = footHeight + perchHeight(bird) * scale.y;
      if (!map.safe(bird.position, point, bird.rare ? .24 : .16)) {
        continue;
      }
      const perch = { point, surface: hit.object, contactY: hit.point.y, checkAt: 0 };
      if (hit.point.y > floor + .31) {
        return perch;
      }
      ground ??= perch;
    }
    return bird.breed === 'lookout' ? undefined : ground;
  }

  function takeOff(bird, now, repel) {
    bird.state = 'flight';
    bird.perch = null;
    bird.landing = null;
    bird.takeoff = .56;
    bird.landAt = now + (bird.breed === 'lookout' ? 4 + random() * 4 : bird.rare ? 3 + random() * 4 : 8 + random() * 12);
    const target = redirect(bird, repel);
    if (target) {
      bird.goal = target;
    }
  }

  function park(bird, perch, now) {
    bird.state = 'perched';
    bird.perch = perch;
    bird.position.copy(perch.point);
    bird.velocity.set(0, 0, 0);
    bird.speed = bird.bank = bird.pitch = 0;
    bird.landing = null;
    bird.restUntil = now + (bird.breed === 'lookout' ? 15 + random() * 9 : bird.rare ? 5 + random() * 5 : 2.4 + random() * 4.1);
    perch.checkAt = now + 0.2 + random() * 0.25;
  }

  function chooseSpawn(bird, preferred) {
    let best;
    let bestScore = -Infinity;
    const spacing = 2.2;
    camera.getWorldDirection(cameraHeading);
    for (const zone of preferred ? [preferred] : map.zones) {
      const population = occupied.get(zone) ?? 0;
      for (const node of zone.nodes) {
        if (!map.edges(node).length
            || spawnPositions.some(p => p.distanceToSquared(node.position) < spacing ** 2)) {
          continue;
        }
        nearCamera.subVectors(node.position, camera.position);
        const distance = nearCamera.length();
        let score = random() * 3 - population * (preferred ? 0 : 2.8);
        if (!preferred) {
          if (node.zone === bird.zone) {
            score -= 1.5;
          }
          if (distance < 8.5 && nearCamera.dot(cameraHeading) > distance * .35) {
            score -= 4.8;
          }
        }
        if (distance < 1.4) {
          score -= 20;
        }
        if (score > bestScore && (!bird.rare || map.spawnClear(node.position, .29))) {
          best = node;
          bestScore = score;
        }
      }
    }
    return best ?? preferred?.nodes[0] ?? map.zones[0].nodes[0];
  }

  function perchIsStable(perch) {
    const prop = perch.surface.userData.prop;
    if (prop?.dynamic && !prop.body.isSleeping()) {
      const velocity = prop.body.linvel();
      const spin = prop.body.angvel();
      if (velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2 > .17 ** 2
          || spin.x ** 2 + spin.y ** 2 + spin.z ** 2 > .55 ** 2) {
        return false;
      }
    }
    supportOrigin.copy(perch.point).y += .06;
    const hit = map.surface(supportOrigin, perch.contactY - .075);
    return hit?.object === perch.surface && Math.abs(hit.point.y - perch.contactY) < .035;
  }

  function fly(bird, dt, now) {
    if (bird.state === 'perched') {
      const perch = bird.perch;
      const lookout = bird.breed === 'lookout';
      const near = bird.position.distanceToSquared(camera.position) < (lookout ? 3.4 : bird.rare ? 1.18 : 1.7) ** 2;
      if (lookout && near && sees(camera.position, bird.position)) {
        controller.scare(bird, camera.position, now);
        onCall('alarm', bird);
        for (const neighbour of population) {
          if (neighbour !== bird && neighbour.alive && Math.abs(neighbour.floorY - bird.floorY) < .1
              && neighbour.position.distanceToSquared(bird.position) < 4.8 ** 2
              && sees(bird.position, neighbour.position)) {
            controller.scare(neighbour, bird.position, now);
          }
        }
      } else if (now >= bird.restUntil || (!lookout && near)) {
        takeOff(bird, now, camera.position);
      } else if (now >= perch.checkAt) {
        perch.checkAt = now + .38;
        if (!perchIsStable(perch)) {
          takeOff(bird, now);
        }
      }
      if (bird.state === 'perched') {
        pose(bird, dt);
        return;
      }
    }

    bird.fright = Math.max(0, bird.fright - dt);
    if (bird.fright <= 0 && bird.position.distanceToSquared(camera.position) < (bird.rare ? 1.03 : 1.28) ** 2) {
      controller.scare(bird, camera.position, now);
    }
    if (now >= bird.wingCheckAt) {
      left.set(Math.cos(bird.yaw), 0, -Math.sin(bird.yaw));
      const wingRoom = bird.rare ? .46 : .36;
      const rightHit = map.sweep(bird.position, left, wingRoom);
      const leftHit = map.sweep(bird.position, left.negate(), wingRoom);
      bird.tuck = rightHit !== undefined || leftHit !== undefined ? .32 : 0;
      bird.wingCheckAt = now + .18 + random() * .16;
    }
    bird.glide = Math.max(0, bird.glide - dt);
    bird.takeoff = Math.max(0, bird.takeoff - dt);
    const landing = bird.state === 'landing';
    let distance = bird.position.distanceTo(landing ? bird.landing.point : bird.goal.position);
    if (landing && distance < .095) {
      if (perchIsStable(bird.landing)) {
        park(bird, bird.landing, now);
      } else {
        takeOff(bird, now);
      }
      pose(bird, dt);
      return;
    }
    if (!landing && distance < .42) {
      const reached = bird.goal;
      bird.zone = reached.zone;
      bird.floorY = reached.stair ? (bird.position.y > map.upper + .1 ? map.upper : 0) : reached.floor;
      if (now > bird.landAt && bird.fright <= 0 && !reached.stair) {
        bird.landAt = now + 4 + random() * 6;
        const perch = landCandidate(bird, reached.position);
        if (perch) {
          bird.state = 'landing';
          bird.landing = perch;
        }
      }
      if (bird.state !== 'landing') {
        const next = nextNode(bird, map.edges(reached), null, bird.rare ? .25 : null) ?? redirect(bird);
        if (next) {
          bird.previous = reached;
          bird.goal = next;
        }
        if (bird.speed > 4.9 && bird.fright <= 0 && random() < .23) {
          bird.glide = .25 + random() * .38;
        }
      }
    }

    const target = bird.state === 'landing' ? bird.landing.point : bird.goal.position;
    desired.subVectors(target, bird.position);
    distance = desired.length();
    const horizontal = Math.hypot(desired.x, desired.z);
    const desiredYaw = horizontal > .045 ? Math.atan2(-desired.x, -desired.z) : bird.yaw;
    const yawError = turn(bird.yaw, desiredYaw, Math.PI);
    const pitch = horizontal < .17 && bird.state !== 'landing'
      ? clamp(Math.atan2(desired.y, horizontal), -.49, .49)
      : clamp(Math.atan2(desired.y, Math.max(.045, horizontal)), -.84, .73);
    const angular = Math.abs(yawError);
    const straight = clamp(1 - angular * .62, .15, 1);
    const landingNow = bird.state === 'landing';
    const braking = clamp(distance * 2.15, 2.05, 11);
    const cruise = (bird.fright > 0 ? bird.cruise + (bird.rare ? .8 : 2.5) : bird.cruise) * straight;
    const speed = landingNow ? clamp(distance * 2.8, .54, bird.rare ? 2 : 3.8)
      : Math.min(cruise, braking + (angular < .40 ? 1.6 : 0));
    bird.speed = MathUtils.damp(bird.speed, speed, speed < bird.speed ? 7.2 : 3.7, dt);
    const deltaYaw = clamp(yawError, -(2.6 + 3.1 * (1 - straight)) * dt, (2.6 + 3.1 * (1 - straight)) * dt);
    bird.yaw += deltaYaw;
    bird.pitch = MathUtils.damp(bird.pitch, pitch, 6.4, dt);
    bird.bank = MathUtils.damp(bird.bank, landingNow ? 0 : clamp(deltaYaw / Math.max(.001, dt) * .17, -.71, .71), 8, dt);

    forward.set(-Math.sin(bird.yaw) * Math.cos(bird.pitch), Math.sin(bird.pitch),
      -Math.cos(bird.yaw) * Math.cos(bird.pitch));
    if (landingNow && horizontal < .55) {
      heading.copy(desired).normalize();
      forward.lerp(heading, .8).normalize();
    }
    bird.velocity.copy(forward).multiplyScalar(bird.speed);
    const step = Math.min(bird.speed * dt, distance + .08);
    const padding = landingNow ? .052 : bird.rare ? .24 : .13;
    const hit = map.sweep(bird.position, forward, step + padding, true, bird.rare ? .19 : 0);
    if (hit !== undefined) {
      const contactMargin = padding - (landingNow ? .004 : .020);
      bird.position.addScaledVector(forward, Math.max(0, hit - contactMargin));
      bird.speed *= .55;
      if (now >= bird.repathAt) {
        bird.repathAt = now + .13 + random() * .09;
        if (landingNow) {
          takeOff(bird, now);
        } else {
          const next = redirect(bird) ?? recover(bird);
          if (next) {
            bird.goal = next;
          }
        }
      }
    } else {
      bird.position.addScaledVector(forward, step);
    }
    pose(bird, dt);
  }

  const controller = {
    startRound(birds, now) {
      population = birds;
      spawnPositions.length = 0;
      occupied.clear();
      breeds.assign(birds, now);
      for (const bird of birds) {
        controller.spawn(bird, now, bird.startZone);
      }
    },
    spawn(bird, now, preferred) {
      rollPigeonVariant(bird, random);
      bird.alive = true;
      bird.falling = false;
      bird.pitch = bird.bank = bird.speed = bird.takeoff = bird.glide = bird.fright = 0;
      bird.phase = random() * tau;
      if (bird.roofPerch) {
        bird.zone = bird.startZone;
        bird.position.fromArray(bird.roofPerch);
        bird.floorY = bird.position.y;
        bird.position.y += perchHeight(bird) * bird.root.scale.y;
        bird.state = 'perched';
        bird.fold = bird.quiet = 1;
        bird.yaw = bird.nextYaw = random() * tau;
        bird.turnAt = now + 2 + random() * 6;
        bird.velocity.set(0, 0, 0);
        applyPigeonPose(bird);
        return;
      }
      if (isGroundBreed(bird.breed) && breeds.spawn(bird, now)) {
        return;
      }
      if (isGroundBreed(bird.breed)) {
        // A moved prop can briefly cover all the running lanes.
        bird.alive = false;
        bird.state = 'down';
        bird.respawnAt = now + 1;
        return;
      }
      const node = chooseSpawn(bird, preferred);
      if (!node) {
        bird.alive = false;
        bird.state = 'down';
        bird.respawnAt = now + .5;
        return;
      }
      bird.position.copy(node.position);
      bird.floorY = node.floor;
      bird.zone = node.zone;
      bird.previous = node;
      const options = map.edges(node);
      bird.goal = options[Math.floor(random() * options.length)] ?? node;
      desired.subVectors(bird.goal.position, node.position);
      bird.yaw = Math.atan2(-desired.x, -desired.z);
      bird.goal = nextNode(bird, options, null, bird.rare ? .25 : null) ?? bird.goal;
      desired.subVectors(bird.goal.position, node.position);
      bird.yaw = Math.atan2(-desired.x, -desired.z);
      bird.speed = bird.rare ? 1.45 : 2.5 + random() * 2;
      bird.cruise = bird.rare ? 2.4 + random() * .65 : 4.7 + random() * 2.8;
      bird.fold = 0;
      bird.repathAt = 0;
      bird.wingCheckAt = random() * .2;
      bird.tuck = 0;
      bird.landAt = now + (bird.breed === 'lookout' ? .25 : bird.rare ? 2 + random() * 4 : 4 + random() * 13);
      bird.state = 'flight';
      bird.landing = bird.perch = null;
      bird.velocity.set(-Math.sin(bird.yaw) * bird.speed, 0, -Math.cos(bird.yaw) * bird.speed);
      if (preferred && !node.stair && (bird.breed === 'lookout' || random() < (bird.rare ? .65 : .29))) {
        const perch = landCandidate(bird, node.position);
        if (perch) {
          park(bird, perch, now);
          bird.fold = 1;
        }
      }
      pose(bird, .05);
      if (preferred) {
        occupied.set(node.zone, (occupied.get(node.zone) ?? 0) + 1);
        spawnPositions.push(bird.position);
      }
    },
    refreshPopulation(birds) {
      occupied.clear();
      spawnPositions.length = 0;
      for (const bird of birds) {
        if (bird.alive) {
          occupied.set(bird.zone, (occupied.get(bird.zone) ?? 0) + 1);
          spawnPositions.push(bird.position);
        }
      }
    },
    scare(bird, origin, now) {
      if (!bird.alive || bird.fright > .22) {
        return;
      }
      if (bird.roofPerch) {
        bird.nextYaw = Math.atan2(bird.position.x - origin.x, bird.position.z - origin.z);
        bird.turnAt = now + 2;
        return;
      }
      if (isGroundBreed(bird.breed)) {
        breeds.startle(bird, origin, now);
        return;
      }
      bird.fright = 1.15 + random() * .55;
      bird.glide = 0;
      bird.landAt = now + 9;
      if (bird.state !== 'flight') {
        takeOff(bird, now, origin);
      } else {
        const next = redirect(bird, origin);
        if (next) {
          bird.goal = next;
        }
      }
    },
    update(bird, dt, now) {
      if (bird.roofPerch) {
        if (now >= bird.turnAt) {
          bird.nextYaw = bird.yaw + (random() - .5) * Math.PI;
          bird.turnAt = now + 4 + random() * 8;
          if (bird.giant) onCall('coo', bird);
        }
        bird.yaw += turn(bird.yaw, bird.nextYaw, dt * (bird.giant ? .5 : 1.6));
        poseGround(bird, dt);
      } else if (isGroundBreed(bird.breed)) {
        breeds.update(bird, dt, now, camera.position, sees);
      } else {
        fly(bird, dt, now);
      }
    },
  };
  return controller;
}
