import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Matrix4, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, Raycaster, Scene, Vector3 } from 'three';
import { createRoom } from './room.js';
import { bazooka, bazookaUnlock } from '../walkthrough/bazooka-rules.js';
import { createMatchClient } from '../walkthrough/match-client.js';
import { angleUnit, arsenal, birdStates, birdWords, buySeconds, coordinatesUnit, movementPace, resultsSeconds } from '../walkthrough/match-rules.js';
import { eyeHeight } from '../walkthrough/physics.js';
import { createPigeonGame } from '../walkthrough/pigeon-game.js';
import { createFlightController } from '../walkthrough/pigeon-flight.js';
import { jackpotPigeonFlag, pigeonBreeds, pigeonFlags, setPigeonVariant } from '../walkthrough/pigeon-variants.js';
import { createShooterUI } from '../walkthrough/shooter-ui.js';
import { alleyPickupPosition, alleyShotgun } from '../walkthrough/weapon-rules.js';

function fixture(t, birds, withWall = false) {
  t.mock.method(Math, 'random', () => .5);
  const floor = new Mesh(new BoxGeometry(80, .1, 160), new MeshBasicMaterial());
  floor.position.y = -.05;
  floor.userData.prop = true;
  const collision = new Object3D();
  collision.add(floor);
  if (withWall) {
    const wall = new Mesh(new BoxGeometry(.1, 3, 5), new MeshBasicMaterial());
    wall.position.set(6, 1.5, 5);
    collision.add(wall);
  }
  collision.updateMatrixWorld(true);
  collision.raycast = (ray, hits) => {
    for (const object of collision.children) {
      object.raycast(ray, hits);
    }
  };
  const slots = birds.map(([breed, x, z, flockId]) => {
    const node = { position: new Vector3(x, eyeHeight, z), floor: 0 };
    node.zone = { name: breed, nodes: [node], count: 1 };
    return { breed, flockId, startZone: node.zone };
  });
  const ray = new Raycaster();
  const direction = new Vector3();
  const map = {
    upper: 3.73,
    zones: slots.map(slot => slot.startZone), edges: node => [node], nearest: () => [],
    sweep: () => 0, surface: () => undefined, spawnClear: () => true,
    clearSegment(from, to) {
      direction.subVectors(to, from);
      ray.far = direction.length();
      ray.set(from, direction.normalize());
      return !ray.intersectObject(collision, false).length;
    },
  };
  const flight = createFlightController(map, new Object3D());
  const spawn = flight.spawn.bind(flight);
  flight.spawn = (bird, now) => {
    const slot = slots[bird.number];
    bird.breed = 'common';
    spawn(bird, now, slot.startZone);
    setPigeonVariant(bird, false, slot.breed);
    bird.flockId = slot.flockId;
  };
  flight.update = () => {};
  flight.scare = () => {};
  return { slots, collision, map, flight, flightController: flight, doors: [], roomPhysics: {
    reset() {}, update() {}, dispose() {}, takeNetworkState() {}, explode() {}, shoot() {}, blocksMovement() {}, impact() {},
  }, spawns: [new Vector3(0, 0, 5), new Vector3(-22, 0, 5)].map(position => ({ position, yaw: 0 })) };
}

function startRoom(t, birds, withWall) {
  const world = fixture(t, birds, withWall);
  const room = createRoom('BUFFS', world, world.slots);
  t.after(() => room.dispose());
  function add(name) {
    const messages = [];
    const player = room.add({ readyState: 1, bufferedAmount: 0, send(data, options) {
      if (!options?.binary) {
        messages.push(JSON.parse(data));
      }
    } }, name, '');
    return {
      player, messages,
      state: () => messages.findLast(message => message.type === 'state'),
      current() { return this.state().players.find(entry => entry.id === player.id); },
      action: (type, fields = {}) => room.action(player, { type, ...fields }),
      leave: () => room.remove(player),
    };
  }
  const amber = add('Amber');
  const blue = add('Blue');
  function step(seconds) {
    room.tick(seconds);
    room.tick(0);
  }
  step(0);
  step(buySeconds + .01);
  assert.equal(amber.state().phase, 'live');
  return { amber, blue, add, step };
}

test('Sprinter kills refresh one Fleet Feet multiplier for walking and sprinting', t => {
  const { amber, blue, step } = startRoom(t, [['sprinter', 0, 0], ['sprinter', 8, 0]]);
  amber.action('fire', { yaw: 0, pitch: 0 });
  step(0);
  assert.equal(amber.current().buffs.fleetFeet, 12);
  assert.deepEqual(blue.current().buffs, {});

  function checkPace(peer, sprint, boosted) {
    const before = peer.player.walk.feet.x;
    peer.action('input', { side: 1, yaw: 0, sprint });
    step(.1);
    assert(Math.abs(peer.player.walk.feet.x - before - movementPace(sprint) * (boosted ? 1.25 : 1) * .1) < 1e-8);
    peer.action('input', { side: 0 });
  }

  checkPace(amber, false, true);
  checkPace(blue, true, false);
  step(1);
  amber.player.walk.place(8, 0, 5);
  amber.action('fire', { yaw: 0, pitch: 0 });
  step(0);
  assert.equal(amber.current().buffs.fleetFeet, 12);
  assert.equal(amber.current().roundPigeons, 2);
  assert.equal(amber.current().huntScore, 2);
  assert.equal(amber.current().credits, 950);
  checkPace(amber, true, true);
  step(12);
  assert.deepEqual(amber.current().buffs, {});
  checkPace(amber, false, false);
});

test('Lookout reward fires an empty primary without reload and leaves bazooka ammo and reload intact', t => {
  const { amber, step } = startRoom(t, [['lookout', 0, 0]]);
  amber.player.primary.ammo = 1;
  amber.action('fire', { yaw: 0, pitch: 0 });
  step(0);
  assert.equal(amber.current().huntScore, 1);
  assert.equal(amber.current().roundPigeons, 1);
  assert.equal(amber.current().ammo, 0);
  assert.equal(amber.current().buffs.bottomlessMagazine, 8);

  const fires = () => amber.messages.filter(message => message.type === 'fire').length;
  step(.3);
  amber.action('reload');
  amber.action('fire', { pitch: 1 });
  step(0);
  assert.equal(fires(), 2);
  assert.equal(amber.current().ammo, 0);
  assert.equal(amber.current().reload, false);

  amber.player.roundPigeons = bazookaUnlock;
  amber.action('swapWeapon');
  step(.3);
  amber.action('fire', { pitch: 1 });
  step(0);
  assert.equal(amber.current().weapon, 'bazooka');
  assert.equal(amber.current().ammo, 0);
  amber.action('reload');
  step(0);
  assert.equal(amber.current().reload, true);
  step(bazooka.reload + .01);
  assert.equal(amber.current().ammo, 1);

  amber.action('swapWeapon');
  step(8);
  assert.deepEqual(amber.current().buffs, {});
  amber.action('fire', { pitch: 1 });
  step(0);
  assert.equal(fires(), 3);
  assert.equal(amber.current().reload, true);
  step(arsenal.sidearm.reload + .01);
  assert.equal(amber.current().ammo, arsenal.sidearm.capacity);
});

test('a Lookout killed by a rocket cancels a primary reload without filling its magazine', t => {
  const { amber, step } = startRoom(t, [['lookout', 0, 0]]);
  amber.player.primary.ammo = 3;
  amber.action('reload');
  step(0);
  assert.equal(amber.current().reload, true);
  amber.player.roundPigeons = bazookaUnlock;
  amber.action('swapWeapon');
  amber.action('fire', { yaw: 0, pitch: 0 });
  step(.3);
  assert.equal(amber.current().buffs.bottomlessMagazine, 8);
  assert.equal(amber.current().ammo, 0);
  amber.action('swapWeapon');
  step(0);
  assert.equal(amber.current().ammo, 3);
  assert.equal(amber.current().reload, false);
});

test('Birdwatcher grants on sight or proximity, sends private spaced cues with clear paths, and resets each round', t => {
  const { amber, blue, step } = startRoom(t, [
    ['loafer', 0, 0, 'meeting'], ['loafer', 4, 6, 'meeting'], ['loafer', -6, 5, 'meeting'], ['loafer', 7, 5, 'across-wall'],
  ], true);
  const coos = peer => peer.messages.filter(message => message.type === 'birdwatcherCoo').map(event => event.point);
  assert.equal(amber.current().buffs.birdwatcher, 15);
  assert.equal(amber.current().huntScore, 0);
  assert.equal(amber.current().credits, 800);
  assert.deepEqual(blue.current().buffs, {});
  assert.deepEqual(coos(amber), [[4, eyeHeight, 6]]);
  step(.4);
  assert.equal(coos(amber).length, 1);
  step(.41);
  assert.deepEqual(coos(amber), [[4, eyeHeight, 6], [-6, eyeHeight, 5]]);
  assert.deepEqual(coos(blue), []);

  step(15);
  amber.player.walk.place(5.5, 0, 5);
  amber.action('input', { yaw: -Math.PI / 2 });
  step(.2);
  assert.deepEqual(amber.current().buffs, {});
  assert.equal(coos(amber).length, 2);
  amber.player.walk.place(0, 0, 2);
  blue.player.walk.place(0, 0, 2);
  for (const peer of [amber, blue]) {
    peer.action('input', { yaw: Math.PI });
  }
  step(.2);
  assert.deepEqual(amber.current().buffs, {});
  assert.equal(blue.current().buffs.birdwatcher, 15);
  assert.equal(coos(blue).length, 1);
  assert(new Vector3(...coos(blue)[0]).distanceTo(new Vector3(0, eyeHeight, 0)) < .2);

  blue.player.health = 0;
  step(0);
  assert.equal(amber.state().phase, 'results');
  assert.deepEqual(blue.current().buffs, {});
  step(resultsSeconds + .01);
  assert.equal(amber.state().phase, 'buy');
  assert.deepEqual(amber.current().buffs, {});
  step(buySeconds + .01);
  assert.equal(amber.current().buffs.birdwatcher, 15);
});

test('returning to the waiting phase clears active buffs without rediscovering the same flock', t => {
  const { amber, blue, add, step } = startRoom(t, [['loafer', 0, 0, 'meeting']]);
  assert.equal(amber.current().buffs.birdwatcher, 15);

  blue.leave();
  step(.2);
  assert.equal(amber.state().phase, 'waiting');
  assert.deepEqual(amber.current().buffs, {});

  add('Blue');
  step(0);
  step(buySeconds + .01);
  assert.equal(amber.state().phase, 'live');
  assert.equal(amber.current().buffs.birdwatcher, 15);
});

test('a shotgun pellet can earn Bottomless Magazine and a rocket cancels an offhand shotgun reload', t => {
  const x = alleyPickupPosition.x;
  const { amber, step } = startRoom(t, [['lookout', x, -60]]);
  const atPickup = () => amber.player.walk.place(x, 0, alleyPickupPosition.z - 1.5);
  atPickup();
  amber.action('pickupShotgun', { yaw: Math.PI, pitch: -.35 });
  amber.player.shotgun.ammo = 1;
  amber.action('fire', { yaw: Math.PI, pitch: 0 });
  step(0);
  assert.equal(amber.current().buffs.bottomlessMagazine, 8);
  assert.equal(amber.current().roundPigeons, 1);
  assert.equal(amber.current().ammo, 0);
  step(8.01);
  amber.action('reload');
  amber.player.roundPigeons = bazookaUnlock;
  amber.action('swapWeapon');
  const target = new Vector3(x, eyeHeight, -60);
  amber.player.walk.place(x, 0, -64);
  amber.action('fire', { yaw: Math.PI, pitch: 0 });
  step(.27);
  assert(amber.messages.some(message => message.type === 'blast'
    && message.pigeonHits.some(point => new Vector3(...point).distanceTo(target) < .25)));
  assert.equal(amber.current().weapon, 'bazooka');
  assert.equal(amber.current().ammo, 0);
  amber.action('swapWeapon');
  step(0);
  assert.equal(amber.current().weapon, 'alleyShotgun');
  assert.equal(amber.current().reload, false);
  assert.equal(amber.current().ammo, 0);
  assert(amber.current().buffs.bottomlessMagazine > 0);
});

function stubDocument(t) {
  const noop = () => {};
  const context = { createRadialGradient: () => ({ addColorStop: noop }), beginPath: noop,
    lineTo: noop, moveTo: noop, closePath: noop, fill: noop, ellipse: noop };
  const element = () => ({ children: [], hidden: false, classList: { toggle: noop, add: noop, remove: noop }, style: {},
    append(...children) { this.children.push(...children); }, setAttribute: noop, getContext: () => context });
  const document = { body: element(), createElement: element, createTextNode: noop,
    createElementNS: () => ({ addEventListener: noop }) };
  const original = globalThis.document;
  globalThis.document = document;
  t.after(() => { globalThis.document = original; });
  return document;
}

function recordPans(t) {
  const pans = [];
  const original = globalThis.AudioContext;
  const audioNode = { connect: () => audioNode, disconnect() {}, start() {} };
  globalThis.AudioContext = class {
    state = 'running';
    sampleRate = 8000;
    createBuffer(channels, length) { return { getChannelData: () => new Float32Array(length) }; }
    createBufferSource() { return { ...audioNode }; }
    createGain() { return { ...audioNode, gain: {} }; }
    createStereoPanner() {
      const pan = { value: 0 };
      pans.push(pan);
      return { ...audioNode, pan };
    }
  };
  t.after(() => { globalThis.AudioContext = original; });
  return pans;
}

test('solo buffs update the real HUD and weapon path and clear on reset', t => {
  const document = stubDocument(t);
  const pans = recordPans(t);
  const world = fixture(t, [
    ['lookout', 0, 0], ['sprinter', 8, 0], ['loafer', 8, -4, 'meeting'], ['loafer', 12, 7, 'meeting'],
  ]);
  const camera = new PerspectiveCamera();
  camera.position.set(0, eyeHeight, 5);
  const ui = createShooterUI();
  t.mock.method(ui, 'hit', () => {});
  const game = createPigeonGame({ ...world, collider: world.collision, camera, scene: new Scene(), ui });
  game.show(true);
  const shot = () => {
    game.setShooting(true);
    game.setShooting(false);
  };
  function find(className, node = document.body) {
    return node.className === className ? node : node.children.filter(Boolean).map(child => find(className, child)).find(Boolean);
  }
  const magazine = find('shooter-magazine');
  const active = () => find('shooter-buffs').children.filter(row => !row.hidden)
    .map(row => row.children.map(child => child.textContent).join(' '));

  camera.rotation.x = 1;
  for (let i = 0; i < 29; i++) {
    shot();
    game.update(.11, 0);
  }
  camera.rotation.x = 0;
  shot();
  assert.equal(magazine.textContent, '∞');
  assert.deepEqual(active(), ['Bottomless Magazine 8s']);
  game.update(.11, 0);
  game.reload();
  camera.position.x = 8;
  shot();
  assert.equal(find('shooter-score').textContent, 'Hunt score · 2');
  assert.equal(game.fleetFeet, true);

  game.update(.25, 0);
  assert.deepEqual(active(), ['Fleet Feet 12s', 'Bottomless Magazine 8s', 'Birdwatcher 15s']);
  assert.equal(pans.length, 1);
  assert(Math.abs(pans[0].value - 4 / Math.sqrt(20)) < 1e-8);
  game.update(8, 0);
  assert.equal(magazine.textContent, '00');
  assert.deepEqual(active(), ['Fleet Feet 4s', 'Birdwatcher 7s']);
  shot();
  assert.equal(find('shooter-weapon-status').textContent, 'Reloading…');
  game.reset();
  assert.deepEqual(active(), []);
  assert.equal(game.fleetFeet, false);
  assert.equal(magazine.textContent, '30');
});

test('solo pickup reaches the HUD and viewmodel with pump, spread, independent reload, and round reset', t => {
  const document = stubDocument(t);
  const x = alleyPickupPosition.x;
  const world = fixture(t, [['lookout', x, -60]]);
  const camera = new PerspectiveCamera();
  camera.position.set(-8.897, eyeHeight, -68.766);
  camera.rotation.set(-.042, Math.PI - .025, 0, 'YXZ');
  const scene = new Scene();
  const ui = createShooterUI();
  t.mock.method(ui, 'hurt', () => {});
  const game = createPigeonGame({ ...world, collider: world.collision, camera, scene, ui });
  game.show(true);
  t.after(() => game.reset());
  const pickup = scene.getObjectByName('Alley shotgun pickup');
  const trails = scene.getObjectByName('Alley shotgun pellet trails');
  const shot = () => {
    game.setShooting(true);
    game.setShooting(false);
  };
  const hud = document.body.children[0];
  const find = (className, node = hud) => node.className === className ? node
    : node.children.filter(Boolean).map(child => find(className, child)).find(Boolean);
  const magazine = find('shooter-magazine');
  const prompt = find('shooter-shotgun-prompt');
  const status = find('shooter-weapon-status');
  assert.equal(pickup.visible, true);
  assert.equal(prompt.hidden, true);
  assert.equal(game.collectShotgun(), false);
  game.selectFieldWeapon('shotgun');
  assert.equal(magazine.textContent, '30');

  camera.position.set(x, eyeHeight, -66.316);
  game.update(.01);
  assert.equal(prompt.hidden, false);
  assert.equal(game.collectShotgun(), true);
  assert.equal(game.collectShotgun(), false);
  assert.equal(pickup.visible, false);
  assert.equal(prompt.hidden, true);
  assert.equal(find('shooter-shotgun-collected').hidden, false);
  assert.equal(magazine.textContent, '05');
  game.swapWeapon();
  assert.equal(magazine.textContent, '05');
  camera.rotation.x = .35;
  shot();
  shot();
  assert.equal(magazine.textContent, '04');
  assert.equal(trails.visible, true);
  assert.equal(trails.geometry.drawRange.count, alleyShotgun.pellets * 2);
  assert.equal(new Set(Array.from({ length: alleyShotgun.pellets }, (_, i) =>
    Array.from(trails.geometry.attributes.position.array.slice(i * 6 + 3, i * 6 + 6)).join(','))).size, alleyShotgun.pellets);
  game.update(alleyShotgun.pumpBack);
  let viewmodel;
  game.renderWeapon({ clearDepth() {}, render: rendered => { viewmodel = rendered; } });
  assert(viewmodel.getObjectByName('Alley shotgun pump').position.z > .12);
  assert(viewmodel.getObjectByName('Alley shotgun shell').visible);
  game.update(alleyShotgun.pumpEnd - alleyShotgun.pumpBack);
  game.update(alleyShotgun.interval);
  assert.equal(viewmodel.getObjectByName('Alley shotgun pump').position.z, 0);
  game.reload();
  assert.equal(status.textContent, 'Reloading…');
  game.selectFieldWeapon('primary');
  assert.equal(magazine.textContent, '30');
  shot();
  assert.equal(magazine.textContent, '29');
  game.update(alleyShotgun.reload + .01);
  game.selectFieldWeapon('shotgun');
  assert.equal(magazine.textContent, '05');

  for (let i = 0; i < 4; i++) {
    shot();
    game.update(alleyShotgun.interval + .001);
  }
  camera.rotation.set(0, Math.PI, 0, 'YXZ');
  shot();
  assert.equal(magazine.textContent, '∞');
  assert.equal(find('shooter-score').textContent, 'Hunt score · 1');
  game.update(alleyShotgun.interval + .001);
  game.reload();
  assert.equal(status.textContent, '');
  shot();
  game.update(8.01);
  assert.equal(magazine.textContent, '00');
  shot();
  assert.equal(status.textContent, 'Reloading…');
  camera.rotation.x = -Math.PI / 2;
  assert.equal(game.throwGrenade(), true);
  for (let i = 0; i < 23; i++) game.update(.1);
  assert.equal(game.alive, false);
  assert.equal(pickup.visible, false);
  game.update(1.5);
  assert.equal(game.alive, true);
  assert.equal(magazine.textContent, '05');
  assert.equal(pickup.visible, false);
  game.reset();
  assert.equal(magazine.textContent, '30');
  assert.equal(pickup.visible, true);
  assert.equal(trails.visible, false);
});

test('Medlo Pigeon glints follow living visible flocks in solo and LAN', t => {
  const document = stubDocument(t);
  const world = fixture(t, [['loafer', 0, 0, 11], ['loafer', 1, 0, 11], ['common', 2, 0, 12]], true);
  const camera = new PerspectiveCamera();
  camera.position.set(0, eyeHeight, 5);
  camera.updateMatrixWorld();
  const scene = new Scene();
  const ui = createShooterUI();
  const game = createPigeonGame({ ...world, collider: world.collision, camera, scene, ui });
  const group = scene.getObjectByName('Medlo Pigeon jackpot glints');
  const notice = document.body.children[0].children.find(child => child.className === 'shooter-jackpot');
  const visible = () => group.children.filter(glint => glint.visible);
  const update = (feetY = 0) => game.update(.1, 0, feetY);
  game.show(true);
  update();
  assert.equal(visible().length, 1);
  const [glint] = visible();
  assert.equal(glint.material.depthTest, true);
  assert.equal(glint.material.depthWrite, false);
  const start = glint.position.clone();
  update();
  assert.equal(visible()[0], glint);
  assert.notDeepEqual(glint.position, start);
  camera.rotation.y = Math.PI;
  camera.updateMatrixWorld();
  update();
  assert.equal(visible().length, 0);
  camera.rotation.y = 0;
  camera.updateMatrixWorld();

  const wall = world.collision.children[1];
  wall.position.set(.5, 1.5, 2);
  wall.geometry = new BoxGeometry(4, 3, .1);
  wall.updateMatrixWorld();
  update();
  assert.equal(visible().length, 0);
  wall.position.x = 6;
  wall.updateMatrixWorld();
  update(world.map.upper);
  assert.equal(visible().length, 0);
  update();
  assert.equal(visible()[0], glint);

  const shot = x => {
    camera.position.x = x;
    camera.updateMatrixWorld();
    game.setShooting(true);
    game.setShooting(false);
    update();
    update();
  };
  shot(0);
  assert.equal(notice.textContent, 'Medlo Pigeon jackpot! +2 bonus points');
  assert.equal(visible()[0], glint);
  assert(glint.position.x > .8);
  shot(1);
  assert.equal(visible().length, 0);

  const client = { identity: { id: 'self' }, self: { weapon: 'carbine', health: 100 }, buffRemaining: () => 0 };
  game.setMatch(client);
  assert.equal(group.children.length, 0);
  const packet = (first, second) => {
    const poses = new Int16Array(birdWords * 3);
    for (const [index, [flockId, state, y]] of [first, second, [0, 'ground', eyeHeight]].entries()) {
      const offset = index * birdWords;
      poses[offset] = Math.round(index * coordinatesUnit);
      poses[offset + 1] = Math.round(y * coordinatesUnit);
      poses[offset + 9] = birdStates.indexOf(state);
      poses[offset + 10] = pigeonFlags({ breed: flockId ? 'loafer' : 'common', jackpot: Boolean(flockId) });
      poses[offset + 11] = flockId;
    }
    game.receiveBirds(poses);
    update();
  };
  const live = [65535, 'ground', eyeHeight];
  const down = [65535, 'down', eyeHeight];
  packet(live, live);
  assert.equal(visible().length, 1);
  const [onlineGlint] = visible();
  packet(live, [12, 'ground', eyeHeight]);
  assert.equal(visible().length, 2);
  packet(down, live);
  assert.equal(visible()[0], onlineGlint);
  packet(down, [65535, 'ground', world.map.upper + .21]);
  assert.equal(visible().length, 0);
  packet(down, down);
  assert.equal(visible().length, 0);
  game.receiveMatchEvent({ type: 'jackpot', player: 'self', bonus: 2 });
  assert.equal(notice.textContent, 'Medlo Pigeon jackpot! +2 bonus points');
  packet(live, live);
  game.show(false);
  assert.equal(group.children.length, 0);
  game.show(true);
  update();
  assert.equal(visible().length, 1);
  game.setMatch(null);
  game.reset();
  update();
  assert.equal(visible().length, 1);
});

test('the multiplayer renderer snaps a reassigned jackpot slot to its new flock pose', t => {
  stubDocument(t);
  const world = fixture(t, []);
  const camera = new PerspectiveCamera();
  camera.position.set(0, eyeHeight, 5);
  camera.updateMatrixWorld();
  const scene = new Scene();
  const game = createPigeonGame({ ...world, collider: world.collision, camera, scene, ui: createShooterUI() });
  game.setMatch({ self: { health: 100, weapon: 'sidearm' }, buffRemaining: () => 0 });

  const body = scene.getObjectByName('Pigeon body');
  const draw = (flockId, x) => {
    const flags = pigeonBreeds.indexOf('loafer') << 4 | jackpotPigeonFlag;
    game.receiveBirds(Int16Array.of(x * coordinatesUnit, coordinatesUnit / 4, 0, 0, 0, 0, 0,
      angleUnit, angleUnit, birdStates.indexOf('ground'), flags, flockId));
    game.update(0, 0);
    assert.equal(body.count, 1);
    const pose = new Matrix4();
    body.getMatrixAt(0, pose);
    return pose.elements[12];
  };

  assert.equal(draw(1, 0), 0);
  assert.equal(draw(2, .5), .5);
});

test('the multiplayer client predicts with only its authoritative buff time and expires between snapshots', t => {
  class Socket extends EventTarget {
    close() {}
    message(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
  }
  const socket = new Socket();
  const { location, WebSocket } = globalThis;
  globalThis.location = { href: 'http://localhost' };
  globalThis.WebSocket = function () { return socket; };
  t.after(() => {
    globalThis.location = location;
    globalThis.WebSocket = WebSocket;
  });
  const now = t.mock.method(performance, 'now', () => 3000);
  const client = createMatchClient({ status() {}, join() {}, state() {} });
  client.connect({});
  const speed = () => movementPace(true, client.buffRemaining('fleetFeet') > 0);
  socket.message({ type: 'joined', id: 'self', state: { phase: 'live', players: [
    { id: 'other', buffs: { fleetFeet: 10 } }, { id: 'self', buffs: { fleetFeet: 1.2 } },
  ] } });
  assert.equal(speed(), 5.5);
  now.mock.mockImplementation(() => 3900);
  assert(Math.abs(client.buffRemaining('fleetFeet') - .3) < 1e-8);
  now.mock.mockImplementation(() => 4201);
  assert.equal(speed(), 4.4);
  socket.message({ type: 'state', phase: 'live', players: [{ id: 'self', buffs: { fleetFeet: 12 } }] });
  assert.equal(speed(), 5.5);
  socket.message({ type: 'state', phase: 'buy', players: [{ id: 'self', buffs: {} }] });
  assert.equal(speed(), 4.4);
  client.disconnect();
  assert.equal(client.buffRemaining('fleetFeet'), 0);
});
