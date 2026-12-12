import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, Raycaster, Vector3 } from 'three';
import { createRoom } from './room.js';
import { loadWorldTemplate } from './world.js';
import { bazooka, bazookaUnlock } from '../walkthrough/bazooka-rules.js';
import { birdWords, buySeconds, resultsSeconds } from '../walkthrough/match-rules.js';
import { eyeHeight } from '../walkthrough/physics.js';
import { applyPigeonPose, createFlightController, pigeonSpawnSlots } from '../walkthrough/pigeon-flight.js';
import { createPigeonFlock } from '../walkthrough/pigeon-model.js';
import { jackpotBonus, jackpotPigeonFlag, rarePigeonFlag, setPigeonVariant } from '../walkthrough/pigeon-variants.js';
import { createRocket, createRocketMotion } from '../walkthrough/rocket-motion.js';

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
  const createWorld = await loadWorldTemplate();
  const world = await createWorld();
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

    advance(resultsSeconds);
    assert.equal(blue.messages.at(-1).phase, 'buy');
    assert.equal(thrower.grenades, 2);
    assert.deepEqual(world.roomPhysics.takeNetworkState(true), { props: [], glass: [], furniture: [] });
  } finally {
    room.dispose();
  }
});

test('jackpot pigeons spawn and patrol at eye level in the named meeting rooms', async () => {
  const createWorld = await loadWorldTemplate();
  const { map, roomPhysics } = await createWorld();
  try {
    const slots = pigeonSpawnSlots(map).filter(slot => slot.jackpotSlot);
    assert.deepEqual(slots.map(slot => slot.startZone.name).sort(),
      ['Boardroom A', 'Meeting H', 'Meeting Room B', 'Meeting Room E', 'Meeting Room O']);
    const observer = new Object3D();
    const flight = createFlightController(map, observer);
    const models = createPigeonFlock(null, slots.length);
    const birds = slots.map((slot, number) => {
      const rig = models.bird(number);
      return { ...rig, ...slot, number, position: rig.root.position, velocity: new Vector3() };
    });
    for (const bird of birds) {
      flight.spawn(bird, 0, bird.startZone);
      assert(bird.alive);
      assert(map.spawnClear(bird.position, .29), bird.zone.name);
      const start = bird.position.clone();
      let furthest = 0;
      const [west, east, south, north] = bird.startZone.bounds;
      for (let tick = 1; tick <= 360; tick++) {
        const now = tick / 30;
        observer.position.copy(bird.position).x += .7;
        flight.scare(bird, observer.position, now);
        flight.update(bird, 1 / 30, now);
        assert.equal(bird.zone, bird.startZone);
        assert(bird.position.x > west + .25 && bird.position.x < east - .25, bird.zone.name);
        assert(-bird.position.z > south + .25 && -bird.position.z < north - .25, bird.zone.name);
        assert(bird.position.y - bird.floorY > 1.35 && bird.position.y - bird.floorY < 2.15, bird.zone.name);
        assert(bird.velocity.length() <= 1.36, bird.zone.name);
        furthest = Math.max(furthest, bird.position.distanceTo(start));
      }
      assert(furthest > 1, bird.zone.name);
      bird.alive = false;
      flight.refreshPopulation(birds);
      flight.spawn(bird, 14);
      assert(bird.alive);
      assert.equal(bird.zone, bird.startZone);
      assert(map.spawnClear(bird.position, .29), bird.zone.name);
    }
  } finally {
    roomPhysics.dispose();
  }
});

test('the fat belly and jackpot crown share the visible hit geometry', () => {
  const models = createPigeonFlock(null, 1);
  const rig = models.bird(0, 1);
  const bird = { ...rig, number: 0, position: rig.root.position, state: 'perched',
    yaw: 0, pitch: 0, bank: 0, phase: 0, fold: 1, quiet: 1 };
  const ray = new Raycaster(new Vector3(.165, -.055, 2), new Vector3(0, 0, -1));
  setPigeonVariant(bird, true, true);
  applyPigeonPose(bird);
  assert(Number.isFinite(models.hit(bird, ray)));
  ray.ray.origin.set(0, .27, -2);
  ray.ray.direction.z = 1;
  assert(Number.isFinite(models.hit(bird, ray)));
  setPigeonVariant(bird, true, false);
  applyPigeonPose(bird);
  assert.equal(models.hit(bird, ray), Infinity);
  setPigeonVariant(bird, false, false);
  applyPigeonPose(bird);
  ray.ray.origin.set(.165, -.055, 2);
  ray.ray.direction.z = -1;
  assert.equal(models.hit(bird, ray), Infinity);
});

test('the room awards jackpot points once on a lethal hit and requires ten actual kills for the bazooka', (t) => {
  const random = t.mock.method(Math, 'random', () => .05);
  const nodes = Array.from({ length: 11 }, (_, i) => {
    const node = { position: new Vector3(i * 8, 1.5, 0), floor: 0 };
    const jackpot = i === 0 || i === 10;
    node.zone = { nodes: [node], count: 1, jackpot };
    if (jackpot) {
      node.patrol = [node];
    }
    return node;
  });
  const collision = new Object3D();
  const room = createRoom('TEST3', {
    collision, doors: [],
    map: {
      zones: nodes.map(node => node.zone), edges: node => [node], nearest: () => [],
      sweep: () => 0, surface: () => undefined, spawnClear: () => true, clearSegment: () => true,
    },
    roomPhysics: {
      reset() {}, update() {}, dispose() {}, takeNetworkState() {},
      explode() {},
    },
    spawns: [new Vector3(-8, 0, 5), new Vector3(-25, 0, 5)]
      .map(position => ({ position, yaw: 0 })),
  });
  const amber = client();
  const player = room.add(amber, 'Amber', '');
  const state = () => amber.messages.findLast(message => message.type === 'state');
  const current = () => state().players.find(entry => entry.id === player.id);
  const latestFire = () => amber.messages.findLast(message => message.type === 'fire');
  const flags = index => amber.packets.at(-1).readInt16LE(2 + (index * birdWords + 10) * 2);
  const jackpots = () => amber.messages.filter(message => message.type === 'jackpot');
  const step = seconds => {
    room.tick(seconds);
    room.tick(0);
  };
  const swap = () => room.action(player, { type: 'swapWeapon' });
  function shoot(index) {
    player.walk.place(nodes[index].position.x, nodes[index].position.y - eyeHeight, 3);
    room.action(player, { type: 'fire', yaw: 0, pitch: 0 });
    step(.31);
  }

  try {
    assert.equal(flags(0) & (rarePigeonFlag | jackpotPigeonFlag), rarePigeonFlag | jackpotPigeonFlag);
    for (let hit = 1; hit <= 3; hit++) {
      shoot(0);
      const [impact] = latestFire().paths;
      assert.equal(impact.rarePigeon, true);
      assert.equal(impact.downed, hit === 3);
      assert.equal(current().pigeons, Number(hit === 3));
      assert.equal(current().huntScore, hit === 3 ? 1 + jackpotBonus : 0);
      assert.equal(current().roundPigeons, 0);
      assert.equal(jackpots().length, Number(hit === 3));
    }
    assert.deepEqual(jackpots()[0], { type: 'jackpot', player: player.id, bonus: jackpotBonus });

    random.mock.mockImplementation(() => .5);
    const blue = client();
    const opponent = room.add(blue, 'Blue', '');
    step(.1);
    step(buySeconds + .01);
    assert.equal(state().phase, 'live');
    assert.equal(flags(0) & (rarePigeonFlag | jackpotPigeonFlag), jackpotPigeonFlag);

    for (let i = 0; i < 9; i++) {
      shoot(i);
    }
    swap();
    step(0);
    assert.equal(current().roundPigeons, 9);
    assert.equal(current().huntScore, 10 + 2 * jackpotBonus);
    assert.equal(current().bazookaUnlocked, false);
    assert.equal(current().credits, 800 + 10 * 75);
    assert.equal(current().weapon, 'sidearm');
    shoot(9);
    assert.equal(current().roundPigeons, 10);
    assert.equal(current().bazookaUnlocked, true);
    assert.equal(state().players.find(entry => entry.id === opponent.id).bazookaUnlocked, false);

    swap();
    step(0);
    assert.equal(current().weapon, 'bazooka');
    assert.equal(current().primaryWeapon, 'sidearm');
    assert.equal(current().ammo, 1);
    player.walk.place(nodes[10].position.x, nodes[10].position.y - eyeHeight, 3);
    room.action(player, { type: 'fire', yaw: 0, pitch: 0 });
    step(.04);
    assert.equal(latestFire().weapon, 'bazooka');
    assert.deepEqual(latestFire().paths, []);
    assert.equal(current().roundPigeons, 10);
    assert.equal(amber.messages.some(message => message.type === 'blast'), false);
    const [inFlight] = state().rockets;
    assert.deepEqual(inFlight.slice(1), [nodes[10].position.x, nodes[10].position.y, 3 - bazooka.speed * .04, 0, 0, -1]);
    assert.deepEqual(blue.messages.findLast(message => message.type === 'state').rockets, [inFlight]);
    const late = client();
    const observer = room.add(late, 'Observer', '');
    assert.deepEqual(late.messages[0].state.rockets, [inFlight]);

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
    assert.equal(jackpots().length, 3);
    assert.equal(current().roundPigeons, 11);
    assert.equal(current().huntScore, 12 + 3 * jackpotBonus);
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
  } finally {
    room.dispose();
  }
});
