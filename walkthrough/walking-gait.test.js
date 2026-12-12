import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { createFootstepSurface } from './footstep-surface.js';
import { createFootstepSound } from './game-audio.js';
import { collisionMesh, WalkingBody } from './physics.js';
import { createWalkingGait } from './walking-gait.js';

test('grounded gait switches finish at carpet edges and keeps alternating boots', () => {
  const solid = new Group();
  const model = new Group();
  const levels = [{ elevation_m: 0 }, { elevation_m: 3.73 }];
  const carpet = new MeshBasicMaterial();
  carpet.name = 'Meeting suite / olive carpet';
  for (const { elevation_m: y } of levels) {
    const floor = new Mesh(new BoxGeometry(12, .2, 4));
    floor.position.y = y - .1;
    solid.add(floor);

    const finish = new Mesh(new BoxGeometry(3, .014, 4), carpet);
    finish.position.set(1.5, y + .005, 0);
    model.add(finish);
  }
  const above = new Mesh(new BoxGeometry(2, .12, 2));
  above.position.set(1.5, .06, 0);
  solid.add(above);

  const surfaceAt = createFootstepSurface(model, levels);
  const body = new WalkingBody(collisionMesh(solid));
  body.place(1.5, 0, 0);
  assert.equal(surfaceAt(body.feet), 'hard');
  assert.equal(surfaceAt(new Vector3(.2, 0, 0)), 'carpet');

  body.place(-.8, 3.73, 0);
  const contacts = [];
  const gait = createWalkingGait(foot => contacts.push([foot, surfaceAt(body.feet)]));
  gait.advance(0, false);
  assert.deepEqual(contacts, []);
  for (let i = 0; i < 18; i++) {
    const x = body.feet.x;
    body.walk(.09, 0);
    body.update(1 / 30);
    assert(body.grounded);
    gait.advance(body.feet.x - x, false);
  }
  assert.deepEqual(contacts, [[1, 'hard'], [0, 'carpet']]);
});

test('footstep playback uses five distinct samples for each finish and gives sprint more impact', (t) => {
  const played = [];
  const destination = { disconnect() {} };
  class AudioContext {
    state = 'running';
    sampleRate = 48000;
    destination = destination;
    createBuffer(channels, length) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    }
    createBufferSource() {
      return {
        connect(gain) { this.gain = gain; return gain; },
        start() { played.push({ samples: this.buffer.getChannelData(0), level: this.gain.gain.value }); },
      };
    }
    createGain() { return { gain: {}, connect() {} }; }
  }
  const originalContext = globalThis.AudioContext;
  globalThis.AudioContext = AudioContext;
  t.after(() => {
    if (originalContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = originalContext;
    }
  });
  const random = t.mock.method(Math, 'random', () => 0);
  const playFootstep = createFootstepSound();
  for (const surface of ['hard', 'carpet']) {
    const start = played.length;
    for (const value of [0, 0, .27, .55, .8]) {
      random.mock.mockImplementationOnce(() => value);
      playFootstep(0, false, surface);
    }
    const variants = played.slice(start);
    assert.equal(new Set(variants.map(({ samples }) => samples)).size, 5);
    assert(variants.every(({ samples }) => samples.some(sample => Math.abs(sample) > .1)));
    playFootstep(0, true, surface);
    assert(played.at(-1).level > variants[0].level);
    assert.notEqual(played.at(-1).samples, variants.at(-1).samples);
  }
  assert(played[6].level < played[0].level);
  assert.notDeepEqual(played[6].samples, played[0].samples);
});
