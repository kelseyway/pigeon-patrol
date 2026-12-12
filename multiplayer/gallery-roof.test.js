import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { isGalleryRoof, roofPigeonPerches } from '../walkthrough/gallery-roof.js';
import { movementPace } from '../walkthrough/match-rules.js';
import { WalkingBody } from '../walkthrough/physics.js';
import { createRoom } from './room.js';
import { loadWorldTemplate } from './world.js';

const gallery = [-9.189, 3.730, -24.351];
const passage = [-9.83, 3.73, -25.65];
const terrace = [-9.83, 3.84, -28.5];
const closeTo = (actual, expected) => {
  assert(new Vector3(...actual).distanceTo(new Vector3(...expected)) < 0.085,
    `Expected ${expected.join(', ')}, got ${actual.join(', ')}`);
};

function walkTo(body, target) {
  const [x, , z] = target;
  body.walk(x - body.feet.x, z - body.feet.z);
  closeTo(body.feet.toArray(), target);
  assert(body.grounded);
}

test('shipped gallery geometry connects to a guarded roof terrace and back', async t => {
  const world = await (await loadWorldTemplate())();
  t.after(() => world.roomPhysics.dispose());
  const body = new WalkingBody(world.collision, world.doors, world.roomPhysics);
  body.place(...gallery);
  assert(!isGalleryRoof(body.feet));
  const initialYaw = 17.25 * Math.PI / 180;
  body.walk(-Math.sin(initialYaw) * 2.3, -Math.cos(initialYaw) * 2.3);
  assert(body.feet.z < -26.32, 'walking straight from the saved pose must cross the passage');
  walkTo(body, terrace);
  assert(isGalleryRoof(body.feet));

  const [centerX, y, centerZ] = roofPigeonPerches[0];
  for (const [x, z] of [[-10.8, -30.8], [-10.8, -35.2], [-15.2, -35.2], [-15.2, -30.8], [-10.8, -30.8]]) {
    walkTo(body, [x, y, z]);
  }
  for (const dx of [-1, 0, 1]) {
    for (const dz of [-1, 0, 1]) {
      const x = centerX + dx;
      const z = centerZ + dz;
      assert(Math.abs(body.floor(x, y, z, 0.03) - y) < 0.001);
      assert.equal(body.floor(x, y + 2, z, 1.95), undefined);
    }
  }
  for (const perch of roofPigeonPerches) {
    walkTo(body, perch);
    assert(isGalleryRoof(body.feet));
  }

  for (const [x, z, dx, dz] of [
    [-13, -38.6, 0, -1], [-18.4, -33, -1, 0], [-7.7, -33, 1, 0],
    [-12.7, -26.75, 0, 1], [-7.7, -38.6, 1, -1],
  ]) {
    body.place(x, y, z);
    body.walk(dx, dz);
    assert(isGalleryRoof(body.feet), 'walking must stop at the parapet');
    body.jump();
    for (let frame = 0; frame < 60; frame++) {
      body.walk(dx * 0.09, dz * 0.09);
      body.update(1 / 60);
      assert(isGalleryRoof(body.feet), 'jumping must stay on the terrace');
    }
    assert(body.grounded);
  }

  walkTo(body, [-8.1, y, -29]);
  walkTo(body, terrace);
  walkTo(body, passage);
  walkTo(body, gallery);
  assert(!isGalleryRoof(body.feet));
});

test('the authoritative room walks through the gallery passage and broadcasts roof positions', async t => {
  const world = await (await loadWorldTemplate())();
  world.spawns[0] = { position: new Vector3(...gallery), yaw: 0 };
  const room = createRoom('ROOF', world, []);
  t.after(() => room.dispose());
  let state;
  const player = room.add({
    readyState: 1, bufferedAmount: 0,
    send(data, options) {
      if (!options?.binary) {
        const message = JSON.parse(data);
        if (message.type === 'state') state = message;
      }
    },
  }, 'Walker', '');

  function inputToward([x, , z], { jump = false } = {}) {
    const dx = player.walk.feet.x - x;
    const dz = player.walk.feet.z - z;
    const yaw = Math.atan2(dx, dz);
    const frames = 2 * Math.round(Math.hypot(dx, dz) * 30 / movementPace(false));
    for (let frame = 0; frame < frames; frame++) {
      room.action(player, { type: 'input', yaw, forward: 1, jump: jump && frame === 0 });
      room.tick(1 / 60);
    }
    return state.players.find(({ id }) => id === player.id).p;
  }

  closeTo(inputToward(passage), passage);
  closeTo(inputToward(terrace), terrace);
  inputToward([-9.83, 3.84, -38.5]);
  const [x, y, z] = inputToward([-9.83, 3.84, -41], { jump: true });
  assert(isGalleryRoof({ x, y, z }));
  assert(z > -38.86 && z < -38.5, `Expected the north parapet to stop movement, got ${z}`);
  closeTo(inputToward(terrace), terrace);
  closeTo(inputToward(passage), passage);
});
