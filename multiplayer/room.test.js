import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRoom } from './room.js';
import { loadWorldTemplate } from './world.js';
import { buySeconds, resultsSeconds } from '../walkthrough/match-rules.js';

function client() {
  const messages = [];
  return {
    messages, readyState: 1, bufferedAmount: 0,
    send(data, options) {
      if (!options?.binary) {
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
