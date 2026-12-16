import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { playerLimit } from '../walkthrough/match-rules.js';
import { percentile } from './metrics.js';

const count = Number(process.argv[2] ?? 2);
if (!Number.isInteger(count) || count < 2 || count > playerLimit) {
  throw new Error(`Choose between 2 and ${playerLimit} players.`);
}

const host = spawn(process.execPath, ['multiplayer/server.js', '--local', '--port', '0', '--no-open'],
  { stdio: ['ignore', 'pipe', 'inherit'] });
const clients = [];
const timeout = setTimeout(() => host.kill(), 45000);
let movement;
try {
  const lines = createInterface({ input: host.stdout });
  const [ready] = await once(lines, 'line');
  lines.close();
  const url = new URL('/match', ready.match(/http:\/\/\S+/)[0]);
  url.protocol = 'ws:';
  const start = performance.now();
  let connection;
  const updates = [];
  for (let i = 0; i < count; i++) {
    const socket = new WebSocket(url);
    clients.push(socket);
    socket.once('upgrade', response => { connection = response.socket; });
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'join', name: 'Player ' + i }));
  }

  const guest = clients.at(-1);
  let phase;
  guest.on('message', (data, binary) => {
    if (binary) {
      return;
    }
    const message = JSON.parse(data);
    if (message.type === 'state' && message.players.length === count) {
      phase = message.phase;
      updates.push(performance.now());
    } else if (message.type === 'motion') {
      updates.push(performance.now());
    }
  });
  while (phase !== 'live' && guest.readyState === WebSocket.OPEN) {
    await wait(20);
  }
  if (phase !== 'live') {
    throw new Error('The room did not start');
  }

  updates.length = 0;
  const before = connection.bytesRead;
  const live = performance.now();
  let frame = 0;
  movement = setInterval(() => {
    frame++;
    for (const [i, client] of clients.entries()) {
      client.send(JSON.stringify({ type: 'input', side: 0, forward: 1, sprint: true,
        yaw: Math.sin(frame / 40 + i) * 3, pitch: 0 }));
    }
  }, 34);
  await wait(10000);
  const seconds = (performance.now() - live) / 1000;
  if (updates.length < 2 || clients.some(client => client.readyState !== WebSocket.OPEN)) {
    throw new Error('Incomplete match capture');
  }
  const intervals = updates.slice(1).map((time, i) => time - updates[i]);
  console.log({
    players: count,
    liveAfterMs: live - start,
    guestBytesPerSecond: (connection.bytesRead - before) / seconds,
    updatesPerSecond: updates.length / seconds,
    medianMs: percentile(intervals, .5),
    p95Ms: percentile(intervals, .95),
    p99Ms: percentile(intervals, .99),
  });
} finally {
  clearInterval(movement);
  clearTimeout(timeout);
  for (const client of clients) {
    client.terminate();
  }
  host.kill();
}
