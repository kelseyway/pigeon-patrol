import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Object3D, Vector3 } from 'three';
import { createRoom } from './room.js';
import { loadWorldTemplate } from './world.js';
import { bazooka } from '../walkthrough/bazooka-rules.js';
import { birdWords, buySeconds, resultsSeconds } from '../walkthrough/match-rules.js';
import { eyeHeight } from '../walkthrough/physics.js';
import { rarePigeonFlag } from '../walkthrough/pigeon-variants.js';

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

test('rare hits and bazooka progress are decided by the room', (t) => {
  const random = t.mock.method(Math, 'random', () => .05);
  const nodes = Array.from({ length: 11 }, (_, i) => {
    const node = { position: new Vector3(i * 8, 1.5, 0), floor: 0 };
    node.zone = { nodes: [node], count: 1 };
    return node;
  });
  const collision = new Object3D();
  const room = createRoom('TEST3', {
    collision, doors: [],
    map: {
      zones: nodes.map(node => node.zone), edges: node => [node], nearest: () => [],
      sweep: () => 0, surface: () => undefined,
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
  const rareInPacket = index => amber.packets.at(-1).readInt16LE(2 + (index * birdWords + 10) * 2) & rarePigeonFlag;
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
    assert(rareInPacket(0));
    for (let hit = 1; hit <= 3; hit++) {
      shoot(0);
      const [impact] = latestFire().paths;
      assert.equal(impact.rarePigeon, true);
      assert.equal(impact.downed, hit === 3);
      assert.equal(current().pigeons, Number(hit === 3));
      assert.equal(current().roundPigeons, 0);
    }

    random.mock.mockImplementation(() => .5);
    const opponent = room.add(client(), 'Blue', '');
    step(.1);
    step(buySeconds + .01);
    assert.equal(state().phase, 'live');
    assert.equal(rareInPacket(0), 0);

    for (let i = 0; i < 9; i++) {
      shoot(i);
    }
    swap();
    step(0);
    assert.equal(current().roundPigeons, 9);
    assert.equal(current().bazookaUnlocked, false);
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
    shoot(10);
    assert.equal(latestFire().weapon, 'bazooka');
    const blast = amber.messages.findLast(message => message.type === 'blast');
    assert.equal(blast.weapon, 'bazooka');
    assert.equal(blast.radius, bazooka.radius);
    assert.equal(blast.pigeonHits.length, 1);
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

    opponent.health = 0;
    step(0);
    step(resultsSeconds + .01);
    assert.equal(state().phase, 'buy');
    assert.equal(current().roundPigeons, 0);
    assert.equal(current().bazookaUnlocked, false);
    assert.equal(current().weapon, 'sidearm');
  } finally {
    room.dispose();
  }
});
