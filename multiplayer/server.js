import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { createGzip, gzip } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { guestModel, guestVersion } from './guest-model.js';
import { createRoom } from './room.js';
import { loadWorldTemplate } from './world.js';
import { defaultRoomCode } from '../walkthrough/match-rules.js';

const { values } = parseArgs({ options: {
  port: { type: 'string', default: '8787' },
  local: { type: 'boolean' },
  'no-open': { type: 'boolean' },
} });
const port = Number(values.port);
const privateOrigin = values.local && process.env.PIGEON_HTTPS_ORIGIN
  ? new URL(process.env.PIGEON_HTTPS_ORIGIN) : null;
if (privateOrigin && privateOrigin.protocol !== 'https:') {
  throw new Error('PIGEON_HTTPS_ORIGIN must be an HTTPS origin.');
}
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('Choose a port between 0 and 65535.');
}

const project = fileURLToPath(new URL('../', import.meta.url));
const walkthrough = await realpath(resolve(project, 'walkthrough'));
const allowed = new Set(['office.glb', 'office-browser.glb', 'office-collision.glb',
  'scene-index.json', 'previews/02-phone-booths.jpg', 'previews/layout.png']);
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.glb': 'model/gltf-binary', '.exr': 'application/octet-stream',
  '.bin': 'application/octet-stream',
};

const gzipAsync = promisify(gzip);
const compressible = new Set(['.js', '.mjs', '.html', '.css', '.json']);
let guestAsset;

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (url.pathname === '/' || url.pathname === '/walkthrough') {
      response.writeHead(302, { Location: '/walkthrough/' + url.search }).end();
      return;
    }
    const relative = url.pathname === '/walkthrough/' ? 'walkthrough/index.html'
      : decodeURIComponent(url.pathname).slice(1);
    const extension = extname(relative);
    const isGameFile = relative.startsWith('walkthrough/') && Object.hasOwn(mime, extension);
    if (!allowed.has(relative) && !isGameFile) {
      response.writeHead(404).end();
      return;
    }
    const target = await realpath(resolve(project, relative));
    if (isGameFile && !target.startsWith(walkthrough + sep)) {
      response.writeHead(404).end();
      return;
    }
    const info = await stat(target);
    if (!info.isFile()) {
      response.writeHead(404).end();
      return;
    }
    const compact = relative === 'office-browser.glb' && url.searchParams.get('quality') === 'balanced';
    const compress = (compressible.has(extension) || compact || relative === 'office-collision.glb')
      && request.headers['accept-encoding']?.split(',').some(value => value.trim() === 'gzip');
    const etag = `W/"${info.size}-${info.mtimeMs}-${compact ? guestVersion : 'full'}"`;
    response.setHeader('ETag', etag);
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('Vary', 'Accept-Encoding');
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304).end();
      return;
    }
    response.setHeader('Content-Type', mime[extension]);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (compress) {
      response.setHeader('Content-Encoding', 'gzip');
    }
    if (compact) {
      // All guests share one build. Invalidate it when the source model changes.
      if (compress && guestAsset?.etag !== etag) {
        const data = guestModel(target).then(async model => ({
          length: model.length,
          body: await gzipAsync(model, { level: 1 }),
        })).catch(error => {
          if (guestAsset?.etag === etag) {
            guestAsset = undefined;
          }
          throw error;
        });
        guestAsset = { etag, data };
      }
      const cached = compress ? await guestAsset.data : null;
      const data = cached?.body ?? await guestModel(target);
      response.setHeader('X-Model-Length', cached?.length ?? data.length);
      response.setHeader('Content-Length', data.length);
      response.end(request.method === 'HEAD' ? undefined : data);
      return;
    }
    if (!compress) {
      response.setHeader('Content-Length', info.size);
    }
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(target);
    if (compress) {
      await pipeline(stream, createGzip({ level: 1 }), response);
    } else {
      await pipeline(stream, response);
    }
  } catch {
    if (!response.headersSent) {
      response.writeHead(404).end();
    } else {
      response.destroy();
    }
  }
});
server.headersTimeout = 8000;
server.requestTimeout = 12_000;
const sockets = new WebSocketServer({
  noServer: true,
  maxPayload: 2048,
  perMessageDeflate: { zlibDeflateOptions: { level: 1 }, clientNoContextTakeover: true },
});
const rooms = new Map();
const preparingRooms = new Map();
let template;
const loadTemplate = () => template ??= loadWorldTemplate().catch(error => {
  template = undefined;
  throw error;
});

server.on('upgrade', (request, stream, head) => {
  const origin = request.headers.origin;
  const privateMatch = privateOrigin && origin === privateOrigin.origin && request.headers.host === privateOrigin.host;
  if (request.url !== '/match' || (origin && !privateMatch && origin !== 'http://' + request.headers.host)
      || sockets.clients.size >= 48) {
    stream.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  sockets.handleUpgrade(request, stream, head, (socket) => sockets.emit('connection', socket, request));
});

function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from(randomBytes(5), n => alphabet[n & 31]).join('');
  } while (rooms.has(code) || preparingRooms.has(code));
  return code;
}

async function prepareRoom(code) {
  try {
    const makeWorld = await loadTemplate();
    const world = await makeWorld();
    const room = createRoom(code, world);
    rooms.set(code, room);
    return room;
  } finally {
    preparingRooms.delete(code);
  }
}

function lanAddress() {
  for (const [name, entries] of Object.entries(networkInterfaces()).sort(([a], [b]) => a.localeCompare(b))) {
    if (/^(en|eth|wlan|wl|wifi)/i.test(name)) {
      const entry = entries?.find(item => !item.internal && item.family === 'IPv4');
      if (entry) {
        return entry.address;
      }
    }
  }
}

function makeInvite(request, code) {
  const host = request.headers.host;
  if (privateOrigin && host === privateOrigin.host) {
    return privateOrigin.origin + '/walkthrough/?room=' + code;
  }
  const address = !values.local && /^(127\.0\.0\.1|localhost)(:|$)/.test(host) ? lanAddress() : undefined;
  return 'http://' + (address ? address + ':' + server.address().port : host) + '/walkthrough/?room=' + code;
}

function message(socket, type, text) {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify({ type, text }));
  }
}

sockets.on('connection', (socket, request) => {
  let joined;
  let player;
  let busy = false;
  let interval = Date.now();
  let messages = 0;
  socket.isAlive = true;
  socket.on('pong', () => { socket.isAlive = true; });
  socket.on('error', () => socket.terminate());
  const idle = setTimeout(() => socket.close(1008, 'Join a room first'), 35_000);
  socket.on('message', async (data, binary) => {
    const now = Date.now();
    if (now - interval >= 1000) {
      interval = now;
      messages = 0;
    }
    if (++messages > 90 || binary) {
      socket.close(1008, 'Invalid match traffic');
      return;
    }
    let action;
    try {
      action = JSON.parse(data.toString());
      if (!action || typeof action.type !== 'string') {
        return;
      }
    } catch {
      return;
    }
    if (joined && player) {
      joined.action(player, action);
      return;
    }
    if (busy || (action.type !== 'create' && action.type !== 'join')) {
      return;
    }
    const name = typeof action.name === 'string' ? action.name.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length > 20 || /[\p{C}]/u.test(name)) {
      message(socket, 'error', 'Enter a player name of 1–20 characters.');
      return;
    }
    const code = action.type === 'create' ? roomCode()
      : typeof action.code === 'string' ? action.code.trim().toUpperCase() || defaultRoomCode : defaultRoomCode;
    joined = rooms.get(code);
    if (!joined) {
      if (action.type === 'join' && code !== defaultRoomCode) {
        message(socket, 'error', 'Room not found. Check the code and host address.');
        return;
      }
      if (!preparingRooms.has(code) && rooms.size + preparingRooms.size >= 5) {
        message(socket, 'error', 'All five rooms on this host are in use.');
        return;
      }
      busy = true;
      message(socket, 'status', 'Preparing your room…');
      try {
        if (!preparingRooms.has(code)) preparingRooms.set(code, prepareRoom(code));
        joined = await preparingRooms.get(code);
        if (socket.readyState !== 1) return;
      } catch (error) {
        console.error('Could not prepare the match:', error);
        message(socket, 'error', 'The host could not prepare the office.');
        return;
      } finally {
        busy = false;
      }
    }
    player = joined.add(socket, name, makeInvite(request, joined.code));
    if (!player) {
      message(socket, 'error', 'This room is full.');
      joined = undefined;
    } else {
      clearTimeout(idle);
    }
  });
  socket.on('close', () => {
    clearTimeout(idle);
    if (joined && player) {
      joined.remove(player);
    }
  });
});

let previous = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(.06, (now - previous) / 1000);
  previous = now;
  for (const [code, room] of rooms) {
    if (!room.size && Date.now() - room.emptySince > 60_000) {
      room.dispose();
      rooms.delete(code);
    } else {
      room.tick(dt);
    }
  }
}, 1000 / 30);

setInterval(() => {
  for (const socket of sockets.clients) {
    if (!socket.isAlive) {
      socket.terminate();
    } else {
      socket.isAlive = false;
      socket.ping();
    }
  }
}, 15_000);

server.listen(port, values.local ? '127.0.0.1' : '0.0.0.0', () => {
  const actual = server.address().port;
  const local = 'http://127.0.0.1:' + actual + '/walkthrough/';
  console.log('Pigeon Patrol · ' + local);
  if (!values.local && lanAddress()) {
    console.log('Same-network players · http://' + lanAddress() + ':' + actual + '/walkthrough/');
  }
  console.log('Keep this window open while players are connected.');
  if (!values['no-open']) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    const browser = spawn(opener, [local], { stdio: 'ignore', detached: true });
    browser.on('error', () => {});
    browser.unref();
  }
});
