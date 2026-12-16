import { arsenal, birdWords, defaultRoomCode, teams } from './match-rules.js';

export function createMatchClient(handlers) {
  let socket;
  let identity;
  let latest;
  let receivedAt = 0;
  let lastInput;
  let lastInputAt;

  function receiveState(state) {
    receivedAt = performance.now();
    latest = state;
  }

  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  return {
    get identity() { return identity; },
    get state() { return latest; },
    get self() { return latest?.players.find(player => player.id === identity?.id); },
    get canMove() { return !latest || latest.phase === 'live' || latest.phase === 'waiting'; },
    get canFire() { return latest?.phase === 'live' || latest?.phase === 'waiting'; },
    buffRemaining(key) {
      const seconds = this.self?.buffs?.[key] ?? 0;
      return Math.max(0, seconds - (performance.now() - receivedAt) / 1000);
    },
    connect(request) {
      this.disconnect();
      const url = new URL('/match', location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const connection = new WebSocket(url);
      socket = connection;
      connection.binaryType = 'arraybuffer';
      handlers.status('Connecting to the host…');
      connection.addEventListener('open', () => {
        if (connection === socket) {
          send(request);
        }
      });
      connection.addEventListener('message', ({ data }) => {
        if (connection !== socket) {
          return;
        }
        if (data instanceof ArrayBuffer) {
          if (identity && data.byteLength >= 2) {
            const size = new DataView(data).getUint16(0, true);
            if (data.byteLength === 2 + size * birdWords * 2) {
              handlers.birds(new Int16Array(data, 2));
            }
          }
          return;
        }
        const message = JSON.parse(data);
        if (message.type === 'joined') {
          identity = { id: message.id, code: message.code, invite: message.invite };
          receiveState(message.state);
          handlers.join(identity, latest);
        } else if (message.type === 'state' && identity) {
          receiveState(message);
          handlers.state(latest);
        } else if (message.type === 'status' || message.type === 'error') {
          handlers.status(message.text, message.type === 'error');
          if (message.type === 'error' && !identity) {
            socket = undefined;
            connection.close();
          }
        } else if (identity) {
          handlers.event(message);
        }
      });
      connection.addEventListener('close', () => {
        if (connection !== socket) {
          return;
        }
        socket = undefined;
        const connected = Boolean(identity);
        identity = latest = undefined;
        handlers.close(connected ? 'Disconnected from the room.' : 'Could not connect to a multiplayer host.');
      });
    },
    disconnect() {
      const closing = socket;
      socket = identity = latest = undefined;
      lastInput = undefined;
      closing?.close();
    },
    input(side, forward, sprint, yaw, pitch, jump = false, force = false) {
      if (!identity) {
        return;
      }
      const now = performance.now();
      // Changes to movement go out on the first frame. Refresh held keys well before
      // the host's 270 ms input timeout, even when the aim hasn't changed.
      if (!force && !jump && lastInput && side === lastInput.side
          && forward === lastInput.forward && sprint === lastInput.sprint) {
        const looking = yaw !== lastInput.yaw || pitch !== lastInput.pitch;
        const interval = looking ? 30 : (side || forward) ? 100 : Infinity;
        if (now - lastInputAt < interval) {
          return;
        }
      }
      lastInputAt = now;
      lastInput = { type: 'input', side, forward, sprint, yaw, pitch, jump };
      send(lastInput);
    },
    fire(yaw, pitch) { send({ type: 'fire', yaw, pitch }); },
    reload() { send({ type: 'reload' }); },
    swapWeapon() { send({ type: 'swapWeapon' }); },
    pickupShotgun(yaw, pitch) { send({ type: 'pickupShotgun', yaw, pitch }); },
    selectFieldWeapon(slot) { send({ type: 'selectFieldWeapon', slot }); },
    throwGrenade(yaw, pitch) { send({ type: 'throw', yaw, pitch }); },
    door(yaw, pitch) { send({ type: 'door', yaw, pitch }); },
    buy(weapon) { send({ type: 'buy', weapon }); },
  };
}

const get = id => document.getElementById(id);
const text = (element, value) => {
  if (element.textContent !== value) {
    element.textContent = value;
  }
};

export function createMatchMenu(onConnect, onLeave, onBuy, onReturn) {
  const form = get('match-form');
  const status = get('match-status');
  const room = get('match-room');
  const invite = get('match-invite');
  const board = get('match-roster');
  const shop = get('match-shop');
  const shopItems = get('shop-items');
  const hud = get('match-hud');
  const solo = get('solo-actions');
  const lobbyHeading = get('match-lobby-title');
  const start = get('start');
  const shopButtons = new Map();
  let state;
  let self;
  let rosterSignature;
  let feedTimer;

  const storedName = localStorage.getItem('pigeon-player-name');
  get('match-name').value = storedName || '';
  const inviteCode = new URLSearchParams(location.search).get('room')?.trim().toUpperCase();
  get('match-code').value = inviteCode || defaultRoomCode;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = get('match-name').value.trim();
    const type = event.submitter?.value ?? 'join';
    const code = get('match-code').value.trim().toUpperCase() || defaultRoomCode;
    if (!name || (type === 'join' && code !== defaultRoomCode && !/^[A-Z2-9]{5}$/.test(code))) {
      text(status, 'Enter a player name and use PIGEON or a five-character private room code.');
      return;
    }
    localStorage.setItem('pigeon-player-name', name);
    onConnect({ type, name, code });
  });
  get('leave-match').addEventListener('click', onLeave);
  get('shop-return').addEventListener('click', onReturn);
  get('copy-match').addEventListener('click', async () => {
    const button = get('copy-match');
    try {
      if (!navigator.clipboard) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(invite.value);
      text(button, 'Copied');
    } catch {
      invite.focus();
      invite.select();
      if (document.execCommand('copy')) {
        text(button, 'Copied');
      }
    }
  });
  for (const [key, weapon] of Object.entries(arsenal)) {
    const button = document.createElement('button');
    button.type = 'button';
    const title = document.createElement('strong');
    title.textContent = weapon.name;
    const price = document.createElement('span');
    price.className = 'shop-price';
    const detail = document.createElement('small');
    detail.textContent = weapon.detail;
    const heading = document.createElement('span');
    heading.className = 'shop-item-heading';
    heading.append(title, price);
    button.append(heading, detail);
    button.addEventListener('click', () => onBuy(key));
    shopItems.append(button);
    shopButtons.set(key, { button, price });
  }

  return {
    get shopOpen() { return !shop.hidden; },
    status(value) { text(status, value); },
    connected(identity) {
      form.hidden = true;
      room.hidden = false;
      solo.hidden = true;
      get('match-key').hidden = false;
      lobbyHeading.hidden = true;
      status.hidden = true;
      text(get('match-room-code'), 'Room ' + identity.code);
      invite.value = identity.invite;
      text(get('copy-match'), 'Copy invite');
    },
    disconnected(value) {
      room.hidden = true;
      hud.hidden = true;
      shop.hidden = true;
      form.hidden = false;
      solo.hidden = false;
      get('match-key').hidden = true;
      lobbyHeading.hidden = false;
      status.hidden = false;
      text(status, value);
      text(start, 'Enter office');
      rosterSignature = undefined;
      state = self = undefined;
    },
    update(next, player) {
      state = next;
      self = player;
      if (!self) {
        return;
      }
      hud.classList.toggle('blue-team', self.team === 1);
      text(get('match-team'), teams[self.team] + ' team');
      text(get('match-score'), next.scores.join(' – '));
      text(get('match-credits'), '$' + self.credits);
      const time = next.seconds >= 60
        ? Math.floor(next.seconds / 60) + ':' + String(next.seconds % 60).padStart(2, '0')
        : next.seconds + 's';
      const label = next.phase === 'buy' ? 'Buy phase · ' + time
        : next.phase === 'live' ? 'Round ' + next.round + ' · ' + time
          : next.phase === 'results' ? (next.winner === null ? 'Round drawn' : teams[next.winner] + ' wins') + ' · ' + time
            : 'Waiting for another player';
      text(get('match-phase'), label);
      text(get('match-lobby-phase'), label);
      get('match-buy-help').hidden = next.phase !== 'buy' || !self.health;
      text(get('shop-credits'), '$' + self.credits + ' · ' + time);
      if (next.phase !== 'buy') {
        shop.hidden = true;
      }
      const signature = JSON.stringify(next.players.map(p => [p.id, p.name, p.team, p.eliminations,
        p.deaths, p.pigeons, p.huntScore, p.health === 0]));
      if (signature !== rosterSignature) {
        rosterSignature = signature;
        board.replaceChildren(...next.players.map(p => {
          const row = document.createElement('tr');
          for (const cell of [p.name + (p.id === self.id ? ' (you)' : ''), teams[p.team],
            p.eliminations, p.deaths, p.pigeons, p.huntScore ?? p.pigeons]) {
            const td = document.createElement('td');
            td.textContent = cell;
            row.append(td);
          }
          row.classList.toggle('match-eliminated', !p.health);
          return row;
        }));
      }
      for (const [key, { button, price }] of shopButtons) {
        const equipped = key === self.primaryWeapon;
        button.disabled = equipped || self.credits < arsenal[key].cost;
        text(price, equipped ? 'Equipped' : '$' + arsenal[key].cost);
      }
    },
    show(active) { hud.hidden = !active || !self; },
    shop(open) {
      shop.hidden = !open || state?.phase !== 'buy' || !self?.health;
      return !shop.hidden;
    },
    feed(attacker, target) {
      const feed = get('match-feed');
      text(feed, attacker + ' eliminated ' + target);
      feed.hidden = false;
      clearTimeout(feedTimer);
      feedTimer = setTimeout(() => { feed.hidden = true; }, 3800);
    },
  };
}
