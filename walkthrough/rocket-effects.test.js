import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { bazooka } from './bazooka-rules.js';
import { createRocketEffects } from './rocket-effects.js';

test('rocket visuals and positional whir follow snapshots and stop on impact, despawn and reset', t => {
  const sources = [];
  const param = () => ({ value: 0, setTargetAtTime(value) { this.value = value; } });
  const node = (properties = {}) => ({
    ...properties,
    connect(output) { this.output = output; return output; },
    disconnect() { this.output = undefined; },
  });
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    value: class {
      state = 'running';
      sampleRate = 8000;
      currentTime = 1;
      destination = {};
      createBuffer() { return { getChannelData: () => new Float32Array(this.sampleRate) }; }
      createGain() { return node({ gain: param() }); }
      createStereoPanner() { return node({ pan: param() }); }
      createBufferSource() {
        const source = node({ start() {}, stop(time) { this.stoppedAt = time; } });
        sources.push(source);
        return source;
      }
    },
  });
  t.after(() => {
    if (previousAudio) {
      Object.defineProperty(globalThis, 'AudioContext', previousAudio);
    } else {
      delete globalThis.AudioContext;
    }
  });

  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const effects = createRocketEffects(scene, camera);
  effects.setAudible(true);
  effects.receive([[1, 2, 0, 0, 1, 0, 0]]);
  effects.update(0);
  const [model] = scene.children;
  const [voice] = sources;
  const gain = voice.output;
  const stereo = gain.output;
  const nearGain = gain.gain.value;
  assert.equal(model.visible, true);
  assert.equal(model.position.x, 2);
  assert.equal(voice.loop, true);
  assert.equal(stereo.pan.value, 1);

  effects.receive([[1, 5, 0, 0, 1, 0, 0]]);
  camera.rotation.y = Math.PI;
  effects.update(.05);
  assert.equal(model.position.x, 2 + bazooka.speed * .05);
  assert.equal(stereo.pan.value, -1);
  assert(gain.gain.value < nearGain);
  assert.equal(sources.length, 1);

  effects.remove(1);
  assert.equal(model.visible, false);
  assert.equal(gain.gain.value, 0);
  assert.equal(voice.stoppedAt, 1.03);
  voice.onended();
  assert.equal(voice.output, undefined);
  assert.equal(gain.output, undefined);
  assert.equal(stereo.output, undefined);

  effects.receive([[2, 0, 0, 3, 0, 0, 1]]);
  effects.update(0);
  assert.equal(model.visible, true);
  assert.equal(scene.children.length, 1);
  effects.receive([]);
  assert.equal(model.visible, false);
  assert.equal(sources[1].stoppedAt, 1.03);

  effects.spawn(3, new Vector3(1, 0, 0), new Vector3(1, 0, 0));
  effects.update(0);
  effects.setAudible(false);
  assert.equal(sources[2].stoppedAt, 1.03);
  effects.setAudible(true);
  effects.update(0);
  effects.clear();
  assert.equal(model.visible, false);
  assert.equal(sources[3].stoppedAt, 1.03);
});
