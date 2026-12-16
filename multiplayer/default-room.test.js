import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';
import WebSocket from 'ws';
import { defaultRoomCode } from '../walkthrough/match-rules.js';

test('simultaneous first joins share PIGEON and private invites still join their own room', { timeout: 45_000 }, async t => {
  const host = spawn(process.execPath, ['multiplayer/server.js', '--local', '--port', '0', '--no-open'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => host.kill());
  const lines = createInterface({ input: host.stdout });
  const [ready] = await once(lines, 'line');
  lines.close();
  const base = ready.match(/http:\/\/\S+/)[0];
  const address = new URL('/match', base);
  address.protocol = 'ws:';

  function enter(request) {
    const socket = new WebSocket(address);
    t.after(() => socket.terminate());
    return new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.once('open', () => socket.send(JSON.stringify(request)));
      socket.on('message', (data, binary) => {
        if (binary) return;
        const message = JSON.parse(data);
        if (message.type === 'joined') resolve(message);
        if (message.type === 'error') reject(new Error(message.text));
      });
    });
  }

  await t.test('a cached model revalidates only for the same graphics quality', async () => {
    const full = new URL('/office-browser.glb', base);
    const balanced = new URL('?quality=balanced', full);
    const [original, guest] = await Promise.all([fetch(full, { method: 'HEAD' }), fetch(balanced)]);
    const tag = guest.headers.get('etag');
    assert.equal(guest.status, 200);
    assert(tag && tag !== original.headers.get('etag'));
    assert.equal((await guest.arrayBuffer()).byteLength, Number(guest.headers.get('x-model-length')));

    const headers = { 'If-None-Match': tag };
    const [cached, other] = await Promise.all([fetch(balanced, { headers }), fetch(full, { headers, method: 'HEAD' })]);
    assert.equal(cached.status, 304);
    assert.equal(other.status, 200);
  });

  const firstJoins = await Promise.all([
    enter({ type: 'join', code: 'pigeon', name: 'A' }),
    enter({ type: 'join', name: 'B' }),
  ]);
  for (const join of firstJoins) {
    assert.equal(join.code, defaultRoomCode);
    assert.equal(new URL(join.invite).searchParams.get('room'), defaultRoomCode);
  }
  assert.deepEqual(firstJoins.map(join => join.state.players.length).sort(), [1, 2]);

  const privateRoom = await enter({ type: 'create', name: 'C' });
  assert.match(privateRoom.code, /^[A-Z2-9]{5}$/);
  const guest = await enter({ type: 'join', code: privateRoom.code, name: 'D' });
  assert.deepEqual(guest.state.players.map(player => player.name), ['C', 'D']);
});
