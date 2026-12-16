import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, BoxGeometry, Mesh, Vector3 } from 'three';
import { createCollisionGrid } from '../walkthrough/collision-grid.js';
import { createMatchClient } from '../walkthrough/match-client.js';
import { buySeconds } from '../walkthrough/match-rules.js';
import { createRoom } from './room.js';
import { guestModel } from './guest-model.js';

test('moving collision bounds update every overlapping cell and appear only once', () => {
  const grid = createCollisionGrid(2);
  const pane = {};
  const bounds = new Box3(new Vector3(-2.1, 0, -1), new Vector3(0, 2, 1));
  grid.index(pane, bounds);
  assert.deepEqual([...grid.nearby(-3, -1, 1, 1)], [pane]);
  assert.deepEqual([...grid.nearby(0, 0, 0, 0)], [pane]);
  grid.index(pane, bounds.translate(new Vector3(6, 0, 0)));
  assert.deepEqual([...grid.nearby(-3, -1, 1, 1)], []);
  assert.deepEqual([...grid.nearby(4, 0, 4, 0)], [pane]);
});

test('Balanced guests get identical meshes and colour with smaller roughness textures', async () => {
  const path = new URL('../office-browser.glb', import.meta.url);
  const [full, lean] = await Promise.all([readFile(path), guestModel(path)]);
  assert(lean.length < full.length / 2);
  function inspect(file) {
    const length = file.readUInt32LE(12);
    assert.equal(file.readUInt32LE(8), file.length);
    const model = JSON.parse(file.toString('utf8', 20, 20 + length));
    const binary = file.subarray(28 + length);
    assert.equal(model.buffers[0].byteLength, binary.length);
    const bytes = view => binary.subarray(view.byteOffset, view.byteOffset + view.byteLength);
    const textures = model.textures.map(texture => {
      const image = model.images[texture.extensions?.EXT_texture_webp.source ?? texture.source];
      return bytes(model.bufferViews[image.bufferView]);
    });
    const geometry = model.bufferViews.flatMap(view => {
      const packed = view.extensions?.EXT_meshopt_compression;
      return packed ? [bytes(packed)] : [];
    });
    return { model, textures, geometry };
  }

  const source = inspect(full);
  const guest = inspect(lean);
  assert.deepEqual(guest.geometry, source.geometry);
  assert.deepEqual(guest.model.nodes, source.model.nodes);
  for (const [i, material] of guest.model.materials.entries()) {
    assert.equal(material.normalTexture, undefined);
    const original = source.model.materials[i];
    const pbr = original.pbrMetallicRoughness;
    if (pbr?.baseColorTexture) {
      const colour = guest.textures[material.pbrMetallicRoughness.baseColorTexture.index];
      assert.deepEqual(colour, source.textures[pbr.baseColorTexture.index]);
    }
    if (pbr?.metallicRoughnessTexture) {
      const map = guest.textures[material.pbrMetallicRoughness.metallicRoughnessTexture.index];
      assert.equal(map.toString('ascii', 8, 12), 'WEBP');
      assert(map.length < source.textures[pbr.metallicRoughnessTexture.index].length);
    }
  }
});

test('movement changes are immediate, idle input is silent and held keys stay active', t => {
  const { location, WebSocket } = globalThis;
  const sent = [];
  let socket;
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      super();
      socket = this;
    }
    send(text) { sent.push(JSON.parse(text)); }
    close() {}
  }
  globalThis.location = { href: 'http://localhost' };
  globalThis.WebSocket = Socket;
  t.after(() => {
    globalThis.location = location;
    globalThis.WebSocket = WebSocket;
  });
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const client = createMatchClient({ status() {}, join() {} });
  client.connect({});
  socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'joined', id: 'self', state: {} }) }));
  client.input(0, 0, false, 0, 0);
  time = 500;
  client.input(0, 0, false, 0, 0);
  assert.equal(sent.length, 1);
  client.input(0, 1, false, 0, 0);
  time += 10;
  client.input(0, 1, false, 0, 0);
  assert.equal(sent.length, 2);
  time += 100;
  client.input(0, 1, false, 0, 0);
  time += 1;
  client.input(0, 0, false, 0, 0);
  assert.deepEqual(sent.map(message => message.forward), [0, 1, 1, 0]);
  client.disconnect();
});

test('live movement reaches the other player between full snapshots without resending the world', () => {
  const messages = [];
  const floor = new Mesh(new BoxGeometry(10, .1, 10));
  floor.position.y = -.05;
  floor.updateMatrixWorld();
  const room = createRoom('TEST', {
    collision: floor, doors: [], map: { zones: [] },
    roomPhysics: { reset() {}, update() {}, takeNetworkState() {} },
    spawns: [0, 1].map(x => ({ position: new Vector3(x, 0, 0), yaw: 0 })),
  });
  const host = room.add({ readyState: 1, send() {} }, 'Host', '');
  room.add({
    readyState: 1,
    send(data, options) {
      messages.push(options?.binary ? 'birds' : JSON.parse(data));
    },
  }, 'Guest', '');
  room.tick(0);
  room.tick(buySeconds);
  assert.equal(messages.at(-2).type, 'state');
  assert.equal(messages.at(-1), 'birds');
  messages.length = 0;
  room.action(host, { type: 'input', yaw: .25, pitch: -.1 });
  room.tick(1 / 30);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'motion');
  assert.deepEqual(messages[0].changes[0], [host.id, 0, 0, 0, .25, -.1]);
  room.tick(1 / 30);
  assert.equal(messages.at(-2).players[0].yaw, .25);
  assert.equal(messages.at(-1), 'birds');
});
