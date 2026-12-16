import assert from 'node:assert/strict';
import { createFoodPickups } from '../walkthrough/bird-buffs.js';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, Raycaster, Vector3 } from 'three';
import { createRoom } from './room.js';
import { loadWorldTemplate } from './world.js';
import { bazooka, bazookaUnlock } from '../walkthrough/bazooka-rules.js';
import { angleUnit, arsenal, birdStates, birdWords, buySeconds, coordinatesUnit, resultsSeconds } from '../walkthrough/match-rules.js';
import { eyeHeight, WalkingBody } from '../walkthrough/physics.js';
import { createPigeonBreeds } from '../walkthrough/pigeon-breeds.js';
import { applyPigeonPose, createFlightController, pigeonSpawnSlots } from '../walkthrough/pigeon-flight.js';
import { createPigeonFlock } from '../walkthrough/pigeon-model.js';
import { jackpotBonus, jackpotPigeonFlag, pigeonBreeds, pigeonFlags, rarePigeonFlag, receivePigeonVariant } from '../walkthrough/pigeon-variants.js';
import { createRocket, createRocketMotion } from '../walkthrough/rocket-motion.js';
import {
  alleyPickupPosition, alleyPickupReach, alleyShotgun, createAlleyPickupCheck,
} from '../walkthrough/weapon-rules.js';

function client() {
  const messages = [];
  const packets = [];
  return {
    messages, packets, readyState: 1, bufferedAmount: 0,
    send(data, options) {
      if (options?.binary) {
        packets.push(data);
      } else {
        messages.push(JSON.parse(data));
      }
    },
  };
}

test('rocket motion sweeps a thin surface that moves into the path after launch', () => {
  const wall = new Mesh(new BoxGeometry(.02, 3, 3), new MeshBasicMaterial());
  wall.position.x = 12;
  wall.updateMatrixWorld();
  const rocket = createRocket(new Vector3(), new Vector3(1, 0, 0));
  const advance = createRocketMotion(wall, ray => {
    assert.equal(ray.roomProps, true);
    return Infinity;
  });
  assert.equal(advance(rocket, .1), false);
  assert.equal(rocket.position.x, bazooka.speed * .1);
  wall.position.x = 6;
  wall.updateMatrixWorld();
  assert.equal(advance(rocket, .4), true);
  assert(Math.abs(rocket.position.x - 5.955) < 1e-6);
});

test('an unobstructed rocket keeps flying until the exact range limit', () => {
  const rocket = createRocket(new Vector3(2, 2, 2), new Vector3(0, 0, -2));
  const advance = createRocketMotion(new Object3D(), () => Infinity);
  assert.equal(advance(rocket, (bazooka.range - .1) / bazooka.speed), false);
  assert.equal(advance(rocket, .1), true);
  assert.equal(rocket.remaining, 0);
  assert(Math.abs(rocket.position.z - (2 - bazooka.range)) < 1e-9);
});

test('an authoritative rocket hits an opponent who steps into the path after launch', () => {
  const floor = new Mesh(new BoxGeometry(50, .1, 50), new MeshBasicMaterial());
  floor.position.y = -.05;
  floor.updateMatrixWorld();
  const room = createRoom('TEST4', {
    collision: floor, doors: [], map: { zones: [] },
    roomPhysics: {
      reset() {}, update() {}, dispose() {}, takeNetworkState() {},
      explode() {},
    },
    spawns: [new Vector3(), new Vector3(.8, 0, -8)].map(position => ({ position, yaw: 0 })),
  });
  const amber = client();
  const blue = client();
  const shooter = room.add(amber, 'Amber', '');
  const opponent = room.add(blue, 'Blue', '');
  const blasts = peer => peer.messages.filter(message => message.type === 'blast');

  try {
    room.tick(0);
    room.tick(buySeconds + .01);
    shooter.roundPigeons = bazookaUnlock;
    room.action(shooter, { type: 'swapWeapon' });
    room.action(shooter, { type: 'fire', yaw: 0, pitch: -.018 });
    room.tick(.12);
    assert.equal(opponent.health, 100);
    assert.deepEqual(blasts(blue), []);
    opponent.walk.place(0, 0, -8);
    room.tick(.3);
    const [blast] = blasts(blue);
    assert.equal(blast.weapon, 'bazooka');
    assert.equal(blast.hit, true);
    assert(blast.point[2] > -8 && blast.point[2] < -7.7);
    assert.equal(opponent.health, 0);
    assert.equal(shooter.health, 100);
    assert.deepEqual(blasts(amber), [blast]);
  } finally {
    room.dispose();
  }
});

test('a live grenade shares damage, the blast and moving furniture with the room', async () => {
  const metadata = JSON.parse(await readFile(new URL('../scene-index.json', import.meta.url), 'utf8'));
  const kinds = new Map(metadata.physics_props.map(prop => [prop.id, prop.kind]));
  const world = await openOffice();
  const room = createRoom('TEST2', world);

  function advance(seconds) {
    for (let tick = 0; tick < seconds * 30; tick++) {
      room.tick(1 / 30);
    }
  }

  try {
    const amber = client();
    const blue = client();
    const victim = room.add(amber, 'Amber', '');
    const thrower = room.add(blue, 'Blue', '');
    const waiting = decodeBirds(amber.packets[0]);
    assert.deepEqual(new Set(waiting.map(bird => bird.breed)), new Set(pigeonBreeds));
    assert(waiting.filter(bird => bird.breed === 'sprinter').every(bird => bird.state === 'ground'));
    assert.deepEqual(blue.packets[0], amber.packets[0]);
    // From Blue's spawn this throw lands inside the team office.
    const action = { type: 'throw', yaw: -Math.PI / 2, pitch: -.35 };
    advance(.2);
    room.action(thrower, action);
    advance(.2);
    assert.equal(blue.messages.at(-1).phase, 'buy');
    assert.equal(thrower.grenades, 2);
    assert.deepEqual(blue.messages.at(-1).grenades, []);

    advance(buySeconds);
    assert.equal(blue.messages.at(-1).phase, 'live');
    victim.walk.place(-9.88, 0, -37.175);
    room.action(thrower, action);
    advance(.6);
    assert.equal(thrower.grenades, 1);
    assert.equal(blue.messages.at(-1).grenades.length, 1);
    assert.deepEqual(amber.messages.at(-1).grenades, blue.messages.at(-1).grenades);

    advance(3);
    const [blast] = blue.messages.filter(message => message.type === 'blast');
    assert.equal(blast.player, thrower.id);
    assert.equal(blast.hit, true);
    assert.equal(victim.health, 0);
    assert.equal(thrower.eliminations, 1);
    assert.deepEqual(amber.messages.filter(message => message.type === 'blast'), [blast]);
    assert.deepEqual(blue.messages.at(-1).grenades, []);
    assert.deepEqual(blue.messages.at(-1).scores, [0, 1]);

    const movement = blue.messages.filter(message => message.office?.props.length);
    assert.deepEqual(amber.messages.filter(message => message.office?.props.length), movement);
    const poses = new Map(movement.flatMap(message => message.office.props).map(pose => [pose[0], pose]));
    assert([...poses.keys()].some(id => kinds.get(id) === 'desk'));
    assert([...poses.keys()].some(id => kinds.get(id) === 'cup'));

    const late = client();
    room.add(late, 'Late', '');
    const currentOffice = late.messages[0].state.office;
    assert(currentOffice.glass.length > 0);
    assert.deepEqual(new Map(currentOffice.props.map(pose => [pose[0], pose])), poses);
    assert.deepEqual(late.packets[0], blue.packets.at(-1));

    advance(resultsSeconds);
    assert.equal(blue.messages.at(-1).phase, 'buy');
    assert.equal(thrower.grenades, 2);
    assert.deepEqual(world.roomPhysics.takeNetworkState(true), { props: [], glass: [], furniture: [] });
  } finally {
    room.dispose();
  }
});

let officeTemplate;
const openOffice = async () => (await (officeTemplate ??= loadWorldTemplate()))();

test('the alley shotgun is visible from the supplied ground-floor pose and reachable by walking', async () => {
  const { collision, doors, roomPhysics } = await openOffice();
  try {
    const body = new WalkingBody(collision, doors, roomPhysics);
    const start = new Vector3(-8.897, 0, -68.766);
    const facing = new Vector3(-.025, -.042, .999).normalize();
    body.place(...start);
    const eye = body.feet.clone().add(new Vector3(0, eyeHeight, 0));
    const towardsPickup = alleyPickupPosition.clone().sub(eye).normalize();
    const ray = new Raycaster(eye, towardsPickup, 0, eye.distanceTo(alleyPickupPosition) - .005);
    ray.roomProps = true;
    assert(towardsPickup.dot(facing) > .98);
    assert.deepEqual(ray.intersectObject(collision), []);
    const reachable = createAlleyPickupCheck(collision);
    assert.equal(reachable(eye, facing), false);
    assert(eye.distanceTo(alleyPickupPosition) > alleyPickupReach);
    body.walk(alleyPickupPosition.x - start.x, 2.45, 2.75);
    assert(body.feet.distanceTo(new Vector3(alleyPickupPosition.x, 0, start.z + 2.45)) < .001);
    eye.copy(body.feet).y += eyeHeight;
    assert.equal(reachable(eye, facing), true);
    assert.equal(reachable(eye, facing.negate()), false);

    const wall = new Mesh(new BoxGeometry(2, 2, .1), new MeshBasicMaterial());
    wall.position.copy(eye).lerp(alleyPickupPosition, .5);
    wall.updateMatrixWorld();
    assert.equal(createAlleyPickupCheck(wall)(eye, facing.negate()), false);
  } finally {
    roomPhysics.dispose();
  }
});

test('the room owns the single live-round pickup, independent weapon slots, and late-join snapshots', async () => {
  const room = createRoom('ALLEY', await openOffice(), []);
  const amber = client();
  const blue = client();
  const shooter = room.add(amber, 'Amber', '');
  const other = room.add(blue, 'Blue', '');
  const state = (peer = amber) => peer.messages.findLast(message => message.type === 'state');
  const self = () => state().players.find(player => player.id === shooter.id);
  const act = (type, rest = {}, player = shooter) => room.action(player, { type, ...rest });
  const step = (seconds = 0) => {
    room.tick(seconds);
    room.tick(0);
  };
  const aim = { yaw: Math.PI, pitch: -.3 };
  const near = player => player.walk.place(alleyPickupPosition.x, 0, alleyPickupPosition.z - 1.5);
  const events = type => amber.messages.filter(message => message.type === type);
  try {
    step();
    act('buy', { weapon: 'alleyShotgun' });
    assert.equal(shooter.primary.weapon, 'sidearm');
    act('buy', { weapon: 'scatter' });
    near(shooter);
    act('pickupShotgun', aim);
    step();
    assert.equal(state().alleyShotgunAvailable, false);
    assert.equal(self().weapon, 'scatter');
    assert.equal(self().hasAlleyShotgun, false);
    step(buySeconds + .01);
    assert.equal(state().alleyShotgunAvailable, true);
    const early = client();
    const observer = room.add(early, 'Early', '');
    assert.equal(early.messages[0].state.alleyShotgunAvailable, true);
    near(observer);
    act('pickupShotgun', aim, observer);
    assert.equal(observer.health, 0);
    shooter.walk.place(0, 0, 0);
    act('pickupShotgun', { ...aim, p: alleyPickupPosition.toArray(), player: other.id });
    near(shooter);
    act('pickupShotgun', { yaw: 0, pitch: 0 });
    act('selectFieldWeapon', { slot: 'shotgun' });
    assert.equal(shooter.shotgun, null);
    act('fire', { yaw: Math.PI, pitch: .7 });
    step(arsenal.scatter.interval + .01);
    act('pickupShotgun', aim);
    near(other);
    act('pickupShotgun', aim, other);
    other.walk.place(-8.997, 0, -63);
    step();
    assert.equal(other.shotgun, null);
    assert.equal(state(blue).alleyShotgunAvailable, false);
    assert.deepEqual(events('pickupShotgun'), [{ type: 'pickupShotgun', player: shooter.id }]);
    assert.equal(self().weapon, 'alleyShotgun');
    assert.equal(self().ammo, alleyShotgun.capacity);
    assert.equal(self().primaryWeapon, 'scatter');
    assert.equal(self().roundPigeons, 0);
    assert.equal(self().bazookaUnlocked, false);
    const late = client();
    room.add(late, 'Late', '');
    assert.equal(late.messages[0].state.alleyShotgunAvailable, false);
    assert.equal(late.messages[0].state.players.find(player => player.id === shooter.id).hasAlleyShotgun, true);

    act('swapWeapon');
    step();
    assert.equal(self().weapon, 'alleyShotgun');
    act('fire', { yaw: 0, pitch: .2 });
    act('fire', { yaw: 0, pitch: .2 });
    step();
    const shot = events('fire').at(-1);
    assert.equal(shot.weapon, 'alleyShotgun');
    assert.equal(shot.paths.length, alleyShotgun.pellets);
    assert.equal(new Set(shot.paths.map(path => JSON.stringify(path.point))).size, alleyShotgun.pellets);
    assert.equal(events('fire').length, 2);
    assert.equal(self().ammo, alleyShotgun.capacity - 1);
    act('reload');
    act('selectFieldWeapon', { slot: 'primary' });
    step();
    assert.equal(self().weapon, 'scatter');
    assert.equal(self().ammo, arsenal.scatter.capacity - 1);
    step(alleyShotgun.reload + .01);
    act('selectFieldWeapon', { slot: 'shotgun' });
    step();
    assert.equal(self().ammo, alleyShotgun.capacity);

    shooter.shotgun.ammo = 0;
    const { position: [x, y, z] } = state().foodPickups.find(pickup => pickup.key === 'bottomlessMagazine');
    observer.walk.place(x, y - .5, z);
    step();
    assert.deepEqual(state().players.find(player => player.id === observer.id).buffs, {});
    assert(state().foodPickups.some(pickup => pickup.key === 'bottomlessMagazine'));
    shooter.walk.place(x, y - .5, z);
    step();
    assert.equal(self().buffs.bottomlessMagazine, 8);
    near(shooter);
    act('reload');
    act('fire', { yaw: 0, pitch: .2 });
    step();
    assert.equal(events('fire').length, 3);
    assert.equal(self().ammo, 0);
    assert.equal(self().reload, false);
    assert(self().buffs.bottomlessMagazine > 0);
    shooter.roundPigeons = bazookaUnlock;
    act('swapWeapon');
    step();
    assert.equal(self().weapon, 'bazooka');
    act('swapWeapon');
    step();
    assert.equal(self().weapon, 'alleyShotgun');
    step(8.01);
    act('fire', { yaw: 0, pitch: .2 });
    step();
    assert.equal(events('fire').length, 3);
    assert.equal(self().reload, true);

    other.health = 0;
    step();
    assert.equal(state().phase, 'results');
    assert.equal(state().alleyShotgunAvailable, false);
    step(resultsSeconds + .01);
    assert.equal(state().phase, 'buy');
    assert.equal(self().hasAlleyShotgun, false);
    assert.equal(self().weapon, 'scatter');
    near(shooter);
    step(buySeconds + .01);
    assert.equal(state().alleyShotgunAvailable, true);
    act('pickupShotgun', aim);
    step();
    assert.equal(events('pickupShotgun').length, 2);
  } finally {
    room.dispose();
  }
});
const seeded = initial => () => {
  initial = (Math.imul(initial, 1664525) + 1013904223) >>> 0;
  return initial / 2 ** 32;
};

function decodeBirds(packet) {
  const count = packet.readUInt16LE(0);
  assert.equal(packet.length, 2 + count * birdWords * 2);
  return Array.from({ length: count }, (_, index) => {
    const word = offset => packet.readInt16LE(2 + (index * birdWords + offset) * 2);
    const flags = word(10);
    return { index, flags, breed: pigeonBreeds[(flags >> 4) & 7], flockId: word(11) & 0xffff,
      state: birdStates[word(9)], position: new Vector3(word(0), word(1), word(2)).divideScalar(coordinatesUnit) };
  });
}

test('seeded food placement uses supported walking routes on both office floors', async () => {
  const { map, collision, metadata } = await openOffice();
  const locations = new Set();
  const keys = ['fleetFeet', 'bottomlessMagazine', 'birdwatcher'];
  for (let seed = 0; seed < 12; seed++) {
    const food = createFoodPickups(map, collision, metadata, seeded(232 + 7919 * seed));
    food.reset(0);
    const samples = food.snapshot();
    assert.deepEqual(samples.map(sample => sample.key), keys);
    assert.equal(new Set(samples.map(({ position }) => position[1] > 1)).size, 2);
    for (const { key, id, position } of samples) {
      const center = new Vector3(...position);
      const floor = center.y > 1 ? map.upper : 0;
      assert(Math.abs(center.y - floor - .5) < .09);
      assert(map.spawnClear(center, .22));
      assert(food.claim(center.clone().setY(center.y - .5), true, 0, collected => assert.equal(collected, key)));
      locations.add(position.join(','));
      assert(food.snapshot().every(sample => sample.id !== id));
    }
    assert.equal(food.respawn(5.99), false);
    assert.equal(food.respawn(9), true);
    assert.equal(food.snapshot().length, 3);
    for (const [i, { id, position }] of food.snapshot().entries()) {
      assert.notEqual(id, samples[i].id);
      assert.notDeepEqual(position, samples[i].position);
    }
  }
  assert(locations.size >= 20);
});

test('seeded office rounds place three compact jackpot flocks across both floors', async () => {
  const { map, roomPhysics } = await openOffice();
  try {
    const slots = pigeonSpawnSlots(map);
    const observer = new Object3D();
    observer.position.y = -40;
    const calls = [];
    let random = seeded(232);
    const flight = createFlightController(map, observer, {
      random: () => random(), onCall: (kind, bird) => calls.push([kind, bird.number]),
    });
    const models = createPigeonFlock(null, slots.length);
    const birds = slots.map((slot, number) => {
      const rig = models.bird(number);
      return { ...rig, ...slot, number, position: rig.root.position, velocity: new Vector3() };
    });

    const sizes = new Set();
    const floorSplits = new Set();
    const rooms = new Set();
    const ids = new Set();
    let fatLoafer = false;
    let exercised = false;
    const preserved = new Set();
    for (let round = 0; round < 24; round++) {
      if (round % 4 === 0) random = seeded(232 + 7919 * round);
      const now = round * 30;
      flight.startRound(birds, now);
      const loafers = birds.filter(bird => bird.breed === 'loafer');
      const residents = birds.filter(bird => bird.breed === 'toilet');
      assert.equal(residents.length, 1);
      const resident = residents[0];
      assert.equal(resident.zone.name, 'Toilets');
      assert.equal(resident.health, resident.rare ? 14 : 12);
      assert.equal(resident.floorY, 0);
      assert.equal(resident.state, 'ground');
      assert(map.ground.clear(resident.position));
      if (!round) {
        const start = resident.position.clone();
        for (let step = 1; step <= 55; step++) {
          flight.update(resident, .1, now + step * .1);
          assert(resident.position.x > -33 && resident.position.x < -17);
          assert(resident.position.z > -25.4 && resident.position.z < -21.2);
        }
        assert(resident.position.distanceTo(start) > .2);
      }
      const buskers = birds.filter(bird => bird.breed === 'busker');
      const alleyEye = new Vector3(-8.897, 1.620, -68.766);
      assert.equal(buskers.length, 2);
      assert(buskers.some(bird => bird.position.x > alleyPickupPosition.x + .7));
      assert(buskers.some(bird => bird.position.x < alleyPickupPosition.x - .7));
      for (const bird of buskers) {
        assert(bird.alive && !bird.jackpot && bird.state === 'ground');
        assert(map.ground.clear(bird.position) && map.sees(alleyEye, bird.position));
        assert(bird.position.z > alleyEye.z + 2.9 && bird.position.distanceToSquared(alleyEye) < 5 ** 2);
      }
      if (round === 0) {
        observer.position.copy(alleyEye);
        for (const elapsed of [2.1, 2.7]) {
          for (const bird of buskers) flight.update(bird, .1, now + elapsed);
        }
        assert.deepEqual(calls.splice(0), buskers.map(bird => ['coo', bird.number]));
        flight.scare(buskers[0], alleyEye, now + 3);
        const pausedPhase = buskers[0].phase;
        flight.update(buskers[0], .1, now + 4);
        assert.equal(buskers[0].phase, pausedPhase);
        flight.update(buskers[0], .1, now + 6);
        assert(buskers[0].phase > pausedPhase);
        observer.position.set(0, -40, 0);
      }
      assert.equal(birds.length, slots.length);
      assert(birds.every((bird, number) => bird.startZone === slots[number].startZone));
      const specialists = birds.filter(bird => ['sprinter', 'lookout', 'busker'].includes(bird.breed))
        .map(bird => bird.number);
      if (round === 0) specialists.forEach(number => preserved.add(number));
      assert.deepEqual(specialists, [...preserved]);
      assert(birds.some(bird => bird.breed === 'common' && bird.alive));
      const flocks = new Map();
      assert(loafers.length >= 15 && loafers.length <= 18);
      for (const bird of loafers) {
        assert(bird.alive && bird.jackpot && bird.flockId > 0);
        assert.equal(bird.state, 'ground');
        assert(bird.position.y - bird.floorY < .25);
        assert(map.ground.clear(bird.position), bird.zone.name);
        assert.equal(bird.health, bird.rare ? 3 : 1);
        fatLoafer ||= bird.rare;
        rooms.add(bird.zone.name);
        const members = flocks.get(bird.flockId) ?? [];
        members.push(bird);
        flocks.set(bird.flockId, members);
      }
      assert.equal(flocks.size, 3);
      assert.equal(new Set(loafers.map(bird => bird.zone)).size, 3);
      const upperFlocks = [...flocks.values()].filter(([bird]) => bird.zone.floor === 1).length;
      assert(upperFlocks === 1 || upperFlocks === 2);
      floorSplits.add(upperFlocks);
      for (const [id, members] of flocks) {
        assert(!ids.has(id));
        ids.add(id);
        const [{ zone }] = members;
        assert(members.every(bird => bird.zone === zone));
        assert(members.length === 5 || members.length === 6);
        sizes.add(members.length);
        for (const bird of members) {
          for (const other of members.filter(other => other !== bird)) {
            const distance = other.position.distanceTo(bird.position);
            assert(distance >= .65 && distance <= 2.7);
          }
        }
        const entrance = map.ground.encounters(zone).find(({ entry }) =>
          members.every(bird => map.sees(entry, bird.position)));
        assert(entrance, 'Flock should be visible on entering ' + zone.name);
      }
      for (const bird of birds.filter(bird => bird.breed !== 'loafer')) {
        assert(!bird.jackpot && bird.flockId === 0);
      }
      const stationaryFlock = [...flocks.values()].find(members => members.length >= 3);
      const perchedLookout = birds.find(bird => bird.breed === 'lookout' && bird.state === 'perched');
      if (exercised || !stationaryFlock || !perchedLookout) {
        continue;
      }

      const first = stationaryFlock[0];
      const start = new Map(stationaryFlock.map(bird => [bird, bird.position.clone()]));
      for (const bird of stationaryFlock) {
        flight.update(bird, 1 / 30, now + 13);
        assert.equal(bird.state, 'ground');
        assert(bird.position.equals(start.get(bird)));
      }
      assert.deepEqual(calls.map(([kind]) => kind), ['coo']);
      observer.position.copy(first.position).y += eyeHeight - (first.position.y - first.floorY);
      const phases = stationaryFlock.map(bird => bird.phase);
      for (let tick = 1; tick <= 360; tick++) {
        if (tick % 30 === 1) {
          for (const bird of stationaryFlock) flight.scare(bird, observer.position, now + 14 + tick / 30);
        }
        for (const bird of stationaryFlock) {
          flight.update(bird, 1 / 30, now + 14 + tick / 30);
          assert.equal(bird.state, 'ground');
          assert.equal(bird.velocity.lengthSq(), 0);
          assert(bird.position.equals(start.get(bird)));
          assert.equal(bird.flockId, first.flockId);
          assert.equal(bird.fold, 1);
        }
      }
      assert(stationaryFlock.every((bird, index) => bird.phase !== phases[index]));
      observer.position.y = -40;

      const sprinter = birds.find(bird => bird.breed === 'sprinter');
      const runStart = sprinter.position.clone();
      let ran = false;
      let stopped = false;
      for (let tick = 1; tick <= 200; tick++) {
        flight.update(sprinter, 1 / 30, now + tick / 30);
        assert.equal(sprinter.position.y, runStart.y);
        ran ||= sprinter.state === 'running' && sprinter.velocity.length() > 3;
        stopped ||= ran && sprinter.state === 'ground' && sprinter.velocity.length() === 0;
      }
      assert(ran && stopped);

      const perch = perchedLookout.position;
      assert(perch.y > perchedLookout.floorY + .45);
      const approach = [[.7, .2, 0], [-.7, .2, 0], [0, .35, .7], [0, .35, -.7]]
        .map(offset => perch.clone().add(new Vector3(...offset))).find(point => map.sees(point, perch));
      assert(approach);
      const nearby = birds.find(bird => bird.breed === 'common' && bird.state === 'flight');
      nearby.position.copy(approach);
      nearby.floorY = perchedLookout.floorY;
      observer.position.copy(approach);
      flight.update(perchedLookout, 1 / 30, now + .2);
      assert.equal(perchedLookout.state, 'flight');
      assert(nearby.fright > 0);
      assert.deepEqual(calls.at(-1), ['alarm', perchedLookout.number]);
      observer.position.y = -40;
      exercised = true;
    }
    assert(exercised);
    assert.deepEqual([...sizes].sort(), [5, 6]);
    assert.deepEqual([...floorSplits].sort(), [1, 2]);
    assert(rooms.size > 3);
    assert(fatLoafer);
  } finally {
    roomPhysics.dispose();
  }
});

test('an approached Sprinter takes the nearest safe bend out of sight and pauses', () => {
  const nodes = [[0, 0], [1, 0], [1, 1], [1, 2], [-1, 0], [-1, 1]].map(([i, j]) => ({
    i, j, position: new Vector3(i * .66, .21, j * .66), edges: [],
  }));
  for (const [a, b] of [[0, 1], [1, 2], [2, 3], [0, 4], [4, 5]]) {
    nodes[a].edges.push(nodes[b]);
    nodes[b].edges.push(nodes[a]);
  }
  const ground = { routes: () => nodes, clear: () => true, path: () => true };
  const breeds = createPigeonBreeds(ground, () => 0, () => {}, () => {});
  const bird = { breed: 'sprinter', position: new Vector3(), velocity: new Vector3() };
  breeds.spawn(bird, 0);
  const observer = new Vector3(0, eyeHeight, -.4);
  breeds.update(bird, .05, .05, observer, () => false);
  assert.equal(bird.state, 'ground');
  breeds.update(bird, .05, .1, observer, (_, to) => to.x <= 0 || to.z === 0);
  assert.equal(bird.state, 'running');
  assert.deepEqual(bird.groundPath, nodes.slice(1, 3));
  for (let tick = 3; tick <= 12; tick++) {
    breeds.update(bird, .05, tick * .05, observer, (_, to) => to.x <= 0 || to.z === 0);
  }
  assert.equal(bird.state, 'ground');
  assert(bird.position.equals(nodes[2].position));
  assert.equal(bird.velocity.lengthSq(), 0);
});

test('the rooftop resident stays giant on respawn and a remote rig reproduces its footprint', () => {
  const map = { zones: [], roofPerches: [[0, 4, 0], [3, 4, 2], [-3, 4, 2], [2, 4, -3]] };
  const slots = pigeonSpawnSlots(map);
  const models = createPigeonFlock(null, slots.length);
  const birds = slots.map((slot, number) => {
    const rig = models.bird(number);
    return { ...rig, ...slot, number, position: rig.root.position, velocity: new Vector3() };
  });
  const flight = createFlightController(map, new Object3D(), { random: () => .5 });
  flight.startRound(birds, 0);
  assert.equal(birds.length, 4);
  assert.equal(birds.filter(b => b.giant).length, 1);
  for (const bird of birds) {
    const [x, floor, z] = bird.roofPerch;
    assert.equal(bird.state, 'perched');
    assert.equal(bird.floorY, floor);
    flight.scare(bird, new Vector3(), 2);
    flight.update(bird, .25, 3);
    assert.equal(bird.position.x, x);
    assert.equal(bird.position.z, z);
  }
  const giant = birds[0];
  flight.spawn(giant, 15);
  assert(giant.rare && giant.alive && giant.health === 3);
  const remote = birds[1];
  receivePigeonVariant(remote, pigeonFlags(giant), 0);
  assert(remote.giant && remote.root.scale.equals(giant.root.scale));
  receivePigeonVariant(remote, 0, 0);
  assert(!remote.giant && remote.root.scale.x === remote.baseScale);
});

test('a fat Loafer retains the belly hit geometry and clears its breed pose when reused', () => {
  const models = createPigeonFlock(null, 1);
  const rig = models.bird(0, 1);
  const bird = { ...rig, number: 0, position: rig.root.position, state: 'ground',
    yaw: 0, pitch: 0, bank: 0, phase: 0, fold: 1, quiet: 1 };
  const ray = new Raycaster(new Vector3(.165, -.055, 2), new Vector3(0, 0, -1));
  receivePigeonVariant(bird, (1 << 4) | rarePigeonFlag | jackpotPigeonFlag, -1);
  applyPigeonPose(bird);
  assert.equal(bird.breed, 'loafer');
  assert.equal(bird.flockId, 65535);
  assert(bird.rare && bird.jackpot && bird.joints.neck.visible);
  assert(bird.joints.tail.rotation.y > .2);
  assert(Number.isFinite(models.hit(bird, ray)));
  receivePigeonVariant(bird, 0, 0);
  applyPigeonPose(bird);
  assert.equal(bird.breed, 'common');
  assert.equal(bird.flockId, 0);
  assert(!bird.rare && !bird.jackpot);
  assert.equal(bird.joints.tail.rotation.y, 0);
  assert.equal(models.hit(bird, ray), Infinity);
});

test('the room awards jackpot points once on a lethal hit and requires ten actual kills for the bazooka', (t) => {
  const random = t.mock.method(Math, 'random', () => .05);
  const nodes = Array.from({ length: 26 }, (_, i) => {
    const node = { position: new Vector3(-112 + i * 4, 1.5, 0), floor: 0 };
    node.zone = { name: 'Test corridor', nodes: [node], count: 1 };
    return node;
  });
  const flockRooms = Array.from({ length: 3 }, (_, room) => ({
    name: 'Test meeting room ' + room, floor: Number(room > 0),
    nodes: Array.from({ length: 6 }, (_, index) => ({
      position: new Vector3(4 + room * 36 + index * 6, 1.5, 0),
    })),
  }));
  const collision = new Object3D();
  const room = createRoom('TEST3', {
    collision, doors: [],
    map: {
      zones: nodes.map(node => node.zone), edges: node => [node], nearest: () => [],
      sweep: () => 0, surface: () => undefined, spawnClear: () => true, clearSegment: () => true,
      sees: () => false,
      ground: { flockRooms, corridors: [], routes: zone => zone.nodes, clear: () => true,
        encounters: zone => [{ nodes: zone.nodes }] },
    },
    roomPhysics: {
      reset() {},
      update() {}, dispose() {}, takeNetworkState() {}, explode() {},
    },
    spawns: [new Vector3(-8, 0, 5), new Vector3(-25, 0, 5)]
      .map(position => ({ position, yaw: 0 })),
  });
  const amber = client();
  const player = room.add(amber, 'Amber', '');
  const state = () => amber.messages.findLast(message => message.type === 'state');
  const current = () => state().players.find(entry => entry.id === player.id);
  const latestFire = () => amber.messages.findLast(message => message.type === 'fire');
  const poses = () => decodeBirds(amber.packets.at(-1));
  const jackpots = () => amber.messages.filter(message => message.type === 'jackpot');
  const step = seconds => {
    room.tick(seconds);
    room.tick(0);
  };
  const swap = () => room.action(player, { type: 'swapWeapon' });
  function aimAt({ position }) {
    player.walk.place(position.x, position.y - eyeHeight, 3);
  }
  function shoot(bird) {
    aimAt(bird);
    room.action(player, { type: 'fire', yaw: 0, pitch: 0 });
    step(.31);
  }

  try {
    const waitingLoafers = poses().filter(bird => bird.breed === 'loafer');
    assert.equal(waitingLoafers.length, 18);
    assert.equal(new Set(waitingLoafers.map(bird => bird.flockId)).size, 3);
    const [target] = waitingLoafers;
    const poseWord = (bird, offset) => amber.packets.at(-1).readInt16LE(2 + (bird.index * birdWords + offset) * 2);
    const initialPhases = waitingLoafers.map(bird => poseWord(bird, 6));
    step(.1);
    assert.equal(poses().length, nodes.length);
    assert.deepEqual(poses().filter(bird => bird.breed === 'loafer'), waitingLoafers);
    assert(waitingLoafers.every((bird, index) => poseWord(bird, 6) !== initialPhases[index]
      && poseWord(bird, 7) === angleUnit));
    assert.equal(target.flags & (rarePigeonFlag | jackpotPigeonFlag), rarePigeonFlag | jackpotPigeonFlag);
    for (let hit = 1; hit <= 3; hit++) {
      shoot(target);
      const [impact] = latestFire().paths;
      assert.equal(impact.rarePigeon, true);
      assert.equal(impact.downed, hit === 3);
      assert.equal(current().pigeons, Number(hit === 3));
      assert.equal(current().huntScore, hit === 3 ? 1 + jackpotBonus : 0);
      assert.equal(current().roundPigeons, 0);
      assert.equal(jackpots().length, Number(hit === 3));
    }
    assert.deepEqual(jackpots()[0], { type: 'jackpot', player: player.id, bonus: jackpotBonus });
    step(6);
    const down = poses()[target.index];
    assert.deepEqual(down, { ...target, state: 'down' });
    const [coo] = amber.messages.filter(message => message.type === 'birdCall');
    assert.equal(coo.kind, 'coo');
    assert(waitingLoafers.slice(1).some(bird => bird.position.equals(new Vector3(...coo.point))));

    random.mock.mockImplementation(() => .5);
    const blue = client();
    const opponent = room.add(blue, 'Blue', '');
    step(.1);
    step(buySeconds + .01);
    assert.equal(state().phase, 'live');
    const loafers = poses().filter(bird => bird.breed === 'loafer');
    assert.equal(loafers.length, 15);
    assert(loafers.every(bird => bird.state === 'ground' && bird.flockId !== target.flockId
      && (bird.flags & (rarePigeonFlag | jackpotPigeonFlag)) === jackpotPigeonFlag));
    assert.deepEqual(blue.packets.at(-1), amber.packets.at(-1));
    const [rocketTarget, ...firstTargets] = loafers.slice(0, 4);
    const shotTargets = [...firstTargets, ...poses().filter(bird => bird.breed === 'common')];

    for (const bird of shotTargets.slice(0, 9)) {
      shoot(bird);
    }
    swap();
    step(0);
    assert.equal(current().roundPigeons, 9);
    assert.equal(current().huntScore, 10 + 4 * jackpotBonus);
    assert.equal(current().bazookaUnlocked, false);
    assert.equal(current().credits, 800 + 10 * 75);
    assert.equal(current().weapon, 'sidearm');
    shoot(shotTargets[9]);
    assert.equal(current().roundPigeons, 10);
    assert.equal(current().bazookaUnlocked, true);
    assert.equal(state().players.find(entry => entry.id === opponent.id).bazookaUnlocked, false);

    swap();
    step(0);
    assert.equal(current().weapon, 'bazooka');
    assert.equal(current().primaryWeapon, 'sidearm');
    assert.equal(current().ammo, 1);
    aimAt(rocketTarget);
    room.action(player, { type: 'fire', yaw: 0, pitch: 0 });
    step(.04);
    assert.equal(latestFire().weapon, 'bazooka');
    assert.deepEqual(latestFire().paths, []);
    assert.equal(current().roundPigeons, 10);
    assert.equal(amber.messages.some(message => message.type === 'blast'), false);
    const [inFlight] = state().rockets;
    assert.deepEqual(inFlight.slice(1), [rocketTarget.position.x, rocketTarget.position.y, 3 - bazooka.speed * .04, 0, 0, -1]);
    assert.deepEqual(blue.messages.findLast(message => message.type === 'state').rockets, [inFlight]);
    const late = client();
    const observer = room.add(late, 'Observer', '');
    assert.deepEqual(late.messages[0].state.rockets, [inFlight]);
    assert.deepEqual(late.packets[0], amber.packets.at(-1));

    step(.15);
    const blast = amber.messages.findLast(message => message.type === 'blast');
    assert.equal(blast.id, inFlight[0]);
    assert.equal(blast.weapon, 'bazooka');
    assert.equal(blast.radius, bazooka.radius);
    assert.equal(blast.pigeonHits.length, 1);
    assert.deepEqual(state().rockets, []);
    for (const peer of [amber, blue, late]) {
      assert.deepEqual(peer.messages.filter(message => message.type === 'blast'), [blast]);
    }
    room.remove(observer);
    assert.equal(jackpots().length, 5);
    assert.equal(current().roundPigeons, 11);
    assert.equal(current().huntScore, 12 + 5 * jackpotBonus);
    assert.deepEqual(blue.messages.filter(message => message.type === 'jackpot'), jackpots().slice(1));
    assert.equal(current().ammo, 0);

    room.action(player, { type: 'reload' });
    swap();
    step(0);
    assert.equal(current().weapon, 'sidearm');
    assert.equal(current().ammo, 2);
    swap();
    step(0);
    assert.equal(current().reload, true);
    swap();
    step(bazooka.reload + .01);
    swap();
    step(0);
    assert.equal(current().reload, false);
    assert.equal(current().ammo, 1);

    room.action(player, { type: 'fire', yaw: 0, pitch: .3 });
    step(.04);
    assert.equal(state().rockets.length, 1);
    opponent.health = 0;
    step(0);
    assert.equal(state().phase, 'results');
    assert.deepEqual(state().rockets, []);
    assert.deepEqual(amber.messages.filter(message => message.type === 'blast'), [blast]);
    step(resultsSeconds + .01);
    assert.equal(state().phase, 'buy');
    assert.equal(current().roundPigeons, 0);
    assert.equal(current().bazookaUnlocked, false);
    assert.equal(current().weapon, 'sidearm');
    const nextLoafers = poses().filter(bird => bird.breed === 'loafer');
    assert.equal(nextLoafers.length, 15);
    assert(nextLoafers.every(bird => bird.state === 'ground' && bird.flockId !== rocketTarget.flockId));
  } finally {
    room.dispose();
  }
});
