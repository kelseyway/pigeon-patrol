import { randomUUID } from 'node:crypto';
import { Euler, MathUtils, Object3D, Raycaster, Sphere, Vector3 } from 'three';
import { bazooka, bazookaUnlock } from '../walkthrough/bazooka-rules.js';
import { createBirdBuffs, createFoodPickups, hasBottomlessMagazine } from '../walkthrough/bird-buffs.js';
import {
  createGrenadeBody, createGrenadeMotion, grenadeRadius, grenadeRechargeSeconds, grenadeStock, grenadeThrowInterval,
} from '../walkthrough/grenade-motion.js';
import { createFlightController, pigeonSpawnSlots } from '../walkthrough/pigeon-flight.js';
import { createPigeonFlock } from '../walkthrough/pigeon-model.js';
import { jackpotBonus, pigeonFlags, sprinterSightRange } from '../walkthrough/pigeon-variants.js';
import { eyeHeight, stepDoors, WalkingBody } from '../walkthrough/physics.js';
import {
  angleUnit, arsenal, birdReward, birdStates, birdWords, buySeconds, coordinatesUnit,
  eliminationReward, maxCredits, movementPace, playerLimit, resultsSeconds, roundSeconds, startingCredits,
} from '../walkthrough/match-rules.js';
import { createRocket, createRocketMotion } from '../walkthrough/rocket-motion.js';
import {
  activeWeaponSlot, alleyShotgun, completeWeaponReload, createAlleyPickupCheck, createPelletPattern,
  grantAlleyShotgun, selectFieldWeapon, startWeaponReload, weaponRules, weaponSlot,
} from '../walkthrough/weapon-rules.js';

const up = new Vector3(0, 1, 0);
const playerHitZones = [[1.58, .16], [1.31, .245], [1.06, .27], [.76, .20], [.39, .16]];
const away = new Vector3(0, -40, 0);
const tau = Math.PI * 2;
const aimActions = new Set(['input', 'fire', 'throw', 'door', 'pickupShotgun']);
const noInput = { side: 0, forward: 0, sprint: false };
const birdModels = createPigeonFlock(null, 96);
const angle = value => MathUtils.euclideanModulo(value + Math.PI, tau) - Math.PI;
const quantize = (number, unit) => Math.round(number * unit);
const money = (player, value) => { player.credits = Math.min(maxCredits, player.credits + value); };

export function createRoom(code, world, spawnSlots = pigeonSpawnSlots(world.map)) {
  const { collision, roomPhysics, doors, map, spawns } = world;
  const food = createFoodPickups(map, collision, world.metadata);
  const canReachPickup = createAlleyPickupCheck(collision);
  const castPellets = createPelletPattern();
  const observer = new Object3D();
  const flight = world.flight ?? createFlightController(map, observer, {
    onCall: (kind, bird) => queue({ type: 'birdCall', kind, point: bird.position.toArray() }),
  });
  const birds = spawnSlots
    .map((slot, number) => {
      const rig = birdModels.bird(number);
      return { ...rig, ...slot, number, position: rig.root.position, velocity: new Vector3() };
    });
  const players = new Map();
  const grenades = new Map();
  const rockets = new Map();
  const grenadeMotion = createGrenadeMotion(collision, roomPhysics.impact);
  const advanceRocket = createRocketMotion(collision, (ray, player) => actorContact(ray, player).distance);
  let nextExplosive = 0;
  const originalDoors = doors.map(door => ({ angle: door.angle, open: door.open }));
  const scores = [0, 0];
  const ray = new Raycaster();
  ray.firstHitOnly = true;
  const hits = [];
  const origin = new Vector3();
  const forward = new Vector3();
  const direction = new Vector3();
  const sample = new Vector3();
  const point = new Vector3();
  const pose = new Euler(0, 0, 0, 'YXZ');
  const sphere = new Sphere();
  const pending = [];
  let timer = 0;
  let clock = 0;
  let tickNumber = 0;
  let phase = 'waiting';
  let round = 0;
  let winner = null;
  let reason = '';
  let worldEpoch = 0;
  let emptySince = null;
  let shotgunClaimed = false;
  const shotgunAvailable = () => phase === 'live' && !shotgunClaimed;

  function queue(data) {
    pending.push(data);
  }

  function equip(player, key) {
    player.primary = weaponSlot(key);
  }

  function resetFieldWeapons(player) {
    player.bazooka = weaponSlot('bazooka');
    player.shotgun = null;
    selectFieldWeapon(player, 'primary');
    player.roundPigeons = 0;
  }

  function resetDoors() {
    doors.forEach((door, index) => {
      const { angle, open } = originalDoors[index];
      door.angle = door.target = angle;
      door.open = open;
      door.object.rotation.set(0, angle, 0);
      door.object.updateMatrixWorld(true);
    });
  }

  function resetBirds() {
    observer.position.copy(away);
    flight.startRound(birds, clock);
  }

  function spawnPlayer(player) {
    const { position, yaw } = spawns[player.team];
    const slot = [...players.values()].filter(p => p.team === player.team).indexOf(player);
    const offset = slot % 2 ? .29 : slot > 0 ? -.29 : 0;
    const row = Math.floor((slot + 1) / 2) * .68;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    player.walk.place(position.x + cos * offset + sin * row, position.y, position.z - sin * offset + cos * row);
    player.yaw = yaw;
    player.pitch = 0;
    player.input = noInput;
    player.lastIntent = clock;
    player.jump = false;
    player.health = 100;
    player.grenades = grenadeStock;
    player.grenadeReadyAt = player.grenadeRechargeAt = 0;
    player.spawn++;
    equip(player, player.primary.weapon);
    player.fireAt = 0;
    resetFieldWeapons(player);
  }

  function startRound() {
    worldEpoch++;
    round++;
    phase = 'buy';
    timer = clock + buySeconds;
    winner = null;
    reason = '';
    shotgunClaimed = false;
    grenades.clear();
    rockets.clear();
    roomPhysics.reset();
    resetDoors();
    resetBirds();
    food.reset(clock);
    for (const player of players.values()) {
      if (player.health <= 0) {
        equip(player, 'sidearm');
      }
      spawnPlayer(player);
      player.buffs.clearActive();
    }
  }

  function teamCount() {
    const totals = [0, 0];
    for (const player of players.values()) {
      totals[player.team]++;
    }
    return totals;
  }

  function wait() {
    phase = 'waiting';
    food.reset(clock);
    winner = null;
    reason = '';
    timer = 0;
    rockets.clear();
    for (const player of players.values()) {
      if (player.health <= 0) {
        spawnPlayer(player);
      } else {
        resetFieldWeapons(player);
      }
      player.buffs.clearActive();
    }
  }

  function finish(team, detail) {
    phase = 'results';
    timer = clock + resultsSeconds;
    winner = team;
    reason = detail;
    rockets.clear();
    if (team !== null) {
      scores[team]++;
    }
    for (const player of players.values()) {
      money(player, player.team === team ? 650 : 380);
      player.input = noInput;
      player.buffs.clearActive();
    }
  }

  function hitFrom(position, heading, distance) {
    ray.set(position, heading);
    ray.near = .009;
    ray.far = distance;
    ray.roomProps = true;
    hits.length = 0;
    ray.intersectObject(collision, false, hits);
    return hits[0];
  }

  function aimFrom(player) {
    origin.copy(player.walk.feet).addScaledVector(up, eyeHeight);
    forward.set(0, 0, -1).applyEuler(pose.set(player.pitch, player.yaw, 0));
  }

  function damagePlayer(attacker, victim, damage) {
    victim.health = Math.max(0, victim.health - damage);
    if (!victim.health) {
      victim.deaths++;
      victim.input = noInput;
      victim.buffs.clearActive();
      if (attacker !== victim) {
        attacker.eliminations++;
        money(attacker, eliminationReward);
        queue({ type: 'feed', attacker: attacker.name, target: victim.name });
      }
    }
    queue({ type: 'damage', id: victim.id });
  }

  function damageBird(bird, player, damage) {
    bird.health -= damage;
    if (bird.health > 0) {
      return false;
    }
    bird.alive = false;
    bird.state = 'down';
    bird.respawnAt = bird.breed === 'loafer' ? Infinity : clock + 3.6 + Math.random() * 2;
    player.pigeons++;
    if (bird.jackpot) {
      player.pigeonBonus += jackpotBonus;
      queue({ type: 'jackpot', player: player.id, bonus: jackpotBonus });
    }
    if (phase === 'live') {
      player.roundPigeons++;
    }
    money(player, birdReward);
    return true;
  }

  function throwGrenade(player) {
    if ((phase !== 'live' && phase !== 'waiting') || !player.grenades || player.grenadeReadyAt > clock) {
      return;
    }
    const body = createGrenadeBody();
    aimFrom(player);
    grenadeMotion.launch(body, origin, forward);
    grenades.set(++nextExplosive, { body, player });
    player.grenades--;
    player.grenadeReadyAt = clock + grenadeThrowInterval;
    player.grenadeRechargeAt ||= clock + grenadeRechargeSeconds;
  }

  function blastReaches(center, target, distance, clearance) {
    return distance < clearance || !hitFrom(center, direction.copy(target).sub(center).divideScalar(distance),
      distance - clearance);
  }

  function detonate(id, center, player, rocket = false) {
    const seed = Math.floor(Math.random() * 0x1_0000_0000);
    const radius = rocket ? bazooka.radius : grenadeRadius;
    const pigeonHits = [];
    const rarePigeonHits = [];
    let hit = false;
    // Use the same cover for all damage checks before the blast moves or breaks anything.
    if (phase === 'live' || phase === 'waiting') {
      for (const victim of players.values()) {
        if (!victim.health || (victim !== player && (phase !== 'live' || victim.team === player.team))) {
          continue;
        }
        sample.copy(victim.walk.feet).y += eyeHeight - 0.62;
        const distance = center.distanceTo(sample);
        if (distance < radius && blastReaches(center, sample, distance, 0.12)) {
          damagePlayer(player, victim, Math.ceil(145 * (1 - distance / radius)));
          hit ||= victim !== player;
        }
      }
      for (const bird of birds) {
        if (!bird.alive) {
          continue;
        }
        const distance = center.distanceTo(bird.position);
        if (distance < radius && blastReaches(center, bird.position, distance, 0.16)) {
          if (bird.rare) {
            rarePigeonHits.push(bird.position.toArray());
          }
          if (damageBird(bird, player, rocket ? 3 : 2)) {
            pigeonHits.push(bird.position.toArray());
          }
        }
        if (bird.alive && distance < radius + 3) {
          flight.scare(bird, center, clock);
        }
      }
    }
    roomPhysics.explode(center, radius, seed);
    queue({ type: 'blast', id, player: player.id, point: center.toArray(), seed, radius,
      weapon: rocket ? 'bazooka' : 'grenade', pigeonHits, rarePigeonHits, hit });
  }

  function actorContact(ray, player) {
    let distance = Infinity;
    let victim;
    let pigeon;
    let headshot = false;
    for (const other of players.values()) {
      if (other === player || !other.health || phase !== 'live') {
        continue;
      }
      for (const [height, radius] of playerHitZones) {
        sphere.center.copy(other.walk.feet).y += height;
        sphere.radius = radius;
        const contact = ray.ray.intersectSphere(sphere, sample);
        const reach = contact ? ray.ray.origin.distanceTo(contact) : Infinity;
        if (reach <= ray.far && reach < distance) {
          distance = reach;
          victim = other;
          headshot = height > 1.5;
        }
      }
    }
    ray.far = Math.min(ray.far, distance);
    for (const bird of birds) {
      if (!bird.alive) {
        continue;
      }
      const reach = birdModels.hit(bird, ray);
      if (reach < distance) {
        distance = reach;
        victim = undefined;
        pigeon = bird;
        ray.far = reach;
      }
    }
    return { distance, victim, pigeon, headshot };
  }

  function scareNearShot() {
    for (const bird of birds) {
      if (bird.alive && bird.position.distanceToSquared(origin) < 7.5 ** 2) {
        flight.scare(bird, origin, clock);
      }
    }
  }

  function fire(player) {
    const equipped = activeWeaponSlot(player);
    const bottomless = hasBottomlessMagazine(equipped.weapon, player.buffs.remaining('bottomlessMagazine', clock));
    if ((phase !== 'live' && phase !== 'waiting') || !player.health || player.fireAt > clock
        || (!bottomless && equipped.reloadAt > clock)) {
      return;
    }
    const weapon = weaponRules(equipped.weapon);
    if (!bottomless && !equipped.ammo) {
      startWeaponReload(equipped, clock);
      return;
    }
    if (!bottomless) {
      equipped.ammo--;
    }
    player.fireAt = clock + weapon.interval;
    aimFrom(player);
    if (weapon === bazooka) {
      const body = createRocket(origin, forward);
      rockets.set(++nextExplosive, { body, player });
      queue({ type: 'fire', player: player.id, weapon: equipped.weapon, origin: origin.toArray(), paths: [] });
      scareNearShot();
      return;
    }

    const entries = [];
    castPellets(forward, weapon, (direction, i) => {
      const wall = hitFrom(origin, direction, weapon.range);
      const boundary = wall?.distance ?? weapon.range;
      ray.far = boundary;
      const { distance: actorDistance, victim, pigeon, headshot } = actorContact(ray, player);
      const distance = Math.min(boundary, actorDistance);
      point.copy(origin).addScaledVector(direction, distance);
      let target = '';
      let pigeonImpact;
      if (actorDistance < boundary && victim) {
        if (victim.team !== player.team) {
          const falloff = Math.max(.63, 1 - distance / (weapon.range * 2.7));
          damagePlayer(player, victim, Math.max(1, Math.round(weapon.damage * falloff * (headshot ? 1.9 : 1))));
          target = 'player';
        }
      } else if (actorDistance < boundary && pigeon) {
        pigeonImpact = { rarePigeon: pigeon.rare, downed: damageBird(pigeon, player, 1) };
        target = 'pigeon';
      } else if (wall) {
        roomPhysics.shoot(wall, direction);
      }
      if (i < 4 || target || weapon === alleyShotgun) {
        entries.push({ point: point.toArray(), target, ...pigeonImpact,
          ...(weapon === alleyShotgun && wall && distance === boundary && { impact: true }) });
      }
    });
    queue({ type: 'fire', player: player.id, weapon: equipped.weapon, origin: origin.toArray(), paths: entries });
    scareNearShot();
  }

  function updatePlayers(dt) {
    const active = [];
    for (const player of players.values()) {
      if (player.grenadeRechargeAt && clock >= player.grenadeRechargeAt) {
        player.grenades++;
        player.grenadeRechargeAt = player.grenades < grenadeStock ? clock + grenadeRechargeSeconds : 0;
      }
      for (const equipped of [player.primary, player.bazooka, player.shotgun]) {
        completeWeaponReload(equipped, clock);
      }
      if (!player.health || phase === 'buy' || phase === 'results') {
        continue;
      }
      const { walk } = player;
      const { side, forward: ahead, sprint } = clock - player.lastIntent < .27 ? player.input : noInput;
      if (player.jump) {
        walk.jump();
        player.jump = false;
      }
      if (side || ahead) {
        const speed = movementPace(sprint, player.buffs.remaining('fleetFeet', clock) > 0);
        const stride = speed * dt / (side && ahead ? Math.SQRT2 : 1);
        walk.walk((Math.cos(player.yaw) * side - Math.sin(player.yaw) * ahead) * stride,
          (-Math.sin(player.yaw) * side - Math.cos(player.yaw) * ahead) * stride, speed);
      }
      walk.update(dt);
      active.push(walk.feet);
    }
    stepDoors(doors, active, dt);
  }

  function processRound() {
    const counts = teamCount();
    if (!counts[0] || !counts[1]) {
      if (phase !== 'waiting') {
        wait();
      }
      return;
    }
    if (phase === 'waiting' || (phase === 'results' && clock >= timer)) {
      startRound();
      return;
    }
    if (phase === 'buy' && clock >= timer) {
      phase = 'live';
      timer = clock + roundSeconds;
    }
    if (phase !== 'live') {
      return;
    }
    const live = [0, 0];
    const health = [0, 0];
    for (const player of players.values()) {
      live[player.team] += Number(player.health > 0);
      health[player.team] += player.health;
    }
    if (!live[0] || !live[1]) {
      finish(live[0] ? 0 : live[1] ? 1 : null, 'Elimination');
    } else if (clock >= timer) {
      const lead = live[0] - live[1] || health[0] - health[1];
      finish(lead === 0 ? null : lead > 0 ? 0 : 1, 'Time expired');
    }
  }

  function playerData(player) {
    const equipped = activeWeaponSlot(player);
    return {
      id: player.id, name: player.name, team: player.team, p: player.walk.feet.toArray().map(n => +n.toFixed(4)),
      yaw: player.yaw, pitch: player.pitch, spawn: player.spawn, weapon: equipped.weapon,
      primaryWeapon: player.primary.weapon, bazookaUnlocked: player.roundPigeons >= bazookaUnlock,
      roundPigeons: player.roundPigeons,
      hasAlleyShotgun: Boolean(player.shotgun),
      ammo: equipped.ammo, reload: equipped.reloadAt > clock, health: player.health, credits: player.credits,
      ...(equipped.weapon === 'alleyShotgun' && { reloadRemaining: Math.max(0, equipped.reloadAt - clock) }),
      buffs: player.buffs.snapshot(clock),
      eliminations: player.eliminations, deaths: player.deaths, pigeons: player.pigeons,
      huntScore: player.pigeons + player.pigeonBonus,
      grenades: player.grenades, grenadeRecharge: Math.max(0, Math.ceil(player.grenadeRechargeAt - clock)),
    };
  }

  // Between full snapshots, send just the moving avatars. Keep the office and flock at 15 Hz.
  function motionUpdate() {
    const changes = [];
    for (const player of players.values()) {
      const { x, y, z } = player.walk.feet;
      const { yaw, pitch, lastPose } = player;
      if (!player.health || (lastPose && x === lastPose[0] && y === lastPose[1] && z === lastPose[2]
          && yaw === lastPose[3] && pitch === lastPose[4])) {
        continue;
      }
      player.lastPose = [x, y, z, yaw, pitch];
      changes.push([player.id, +x.toFixed(4), +y.toFixed(4), +z.toFixed(4), +yaw.toFixed(4), +pitch.toFixed(4)]);
    }
    return changes.length ? JSON.stringify({ type: 'motion', changes }) : null;
  }

  function birdPacket() {
    const packet = Buffer.allocUnsafe(2 + birds.length * birdWords * 2);
    packet.writeUInt16LE(birds.length, 0);
    let offset = 2;
    for (const bird of birds) {
      const { x, y, z } = bird.position;
      const { yaw = 0, pitch = 0, bank = 0, phase = 0, fold = 0, quiet = 0 } = bird;
      const values = [
        quantize(x, coordinatesUnit), quantize(y, coordinatesUnit), quantize(z, coordinatesUnit),
        quantize(angle(yaw), angleUnit), quantize(pitch, angleUnit), quantize(bank, angleUnit),
        quantize(MathUtils.euclideanModulo(phase, tau), angleUnit),
        quantize(fold, angleUnit), quantize(quiet, angleUnit),
        birdStates.indexOf(bird.state),
        pigeonFlags(bird),
        bird.flockId << 16 >> 16,
      ];
      for (const value of values) {
        packet.writeInt16LE(value, offset);
        offset += 2;
      }
    }
    return packet;
  }

  function snapshot(full) {
    return {
      type: 'state', round, phase, scores, winner, reason, epoch: worldEpoch,
      seconds: Math.max(0, Math.ceil(timer - clock)),
      alleyShotgunAvailable: shotgunAvailable(),
      foodPickups: phase === 'live' || phase === 'waiting' ? food.snapshot() : [],
      players: [...players.values()].map(playerData),
      doors: doors.map(door => +door.angle.toFixed(4)),
      grenades: [...grenades].map(([id, { body }]) =>
        [id, ...body.position, body.rotation.x, body.rotation.z]),
      rockets: [...rockets].map(([id, { body }]) => [id, ...body.position, ...body.heading]),
      office: roomPhysics.takeNetworkState(full),
    };
  }

  resetBirds();
  food.reset(clock);
  return {
    code,
    get size() { return players.size; },
    get emptySince() { return emptySince; },
    add(socket, name, invite) {
      if (players.size >= playerLimit) {
        return null;
      }
      const counts = teamCount();
      const team = counts[0] <= counts[1] ? 0 : 1;
      const player = {
        id: randomUUID().slice(0, 8), name, team, socket, walk: new WalkingBody(collision, doors, roomPhysics),
        primary: weaponSlot('sidearm'), health: 100, spawn: 0, credits: startingCredits, buffs: createBirdBuffs(),
        eliminations: 0, deaths: 0, pigeons: 0, pigeonBonus: 0,
      };
      players.set(player.id, player);
      emptySince = null;
      spawnPlayer(player);
      if (phase === 'live' || phase === 'results') {
        player.health = 0;
      }
      socket.send(JSON.stringify({ type: 'joined', id: player.id, code, invite, state: snapshot(true) }));
      socket.send(birdPacket(), { binary: true });
      return player;
    },
    remove(player) {
      players.delete(player.id);
      for (const [id, rocket] of rockets) {
        if (rocket.player === player) {
          rockets.delete(id);
        }
      }
      if (!players.size) {
        emptySince = Date.now();
      }
    },
    action(player, message) {
      if (message.type === 'input') {
        player.input = { side: [-1, 0, 1].includes(message.side) ? message.side : 0,
          forward: [-1, 0, 1].includes(message.forward) ? message.forward : 0, sprint: message.sprint === true };
        player.lastIntent = clock;
        player.jump ||= message.jump === true && (phase === 'live' || phase === 'waiting');
      }
      if (aimActions.has(message.type)) {
        if (Number.isFinite(message.yaw)) {
          player.yaw = angle(message.yaw);
        }
        if (Number.isFinite(message.pitch)) {
          player.pitch = MathUtils.clamp(message.pitch, -1.47, 1.47);
        }
      }
      if (!player.health) {
        return;
      }
      if (message.type === 'fire') {
        fire(player);
      } else if (message.type === 'throw') {
        throwGrenade(player);
      } else if (message.type === 'reload') {
        const equipped = activeWeaponSlot(player);
        if (!hasBottomlessMagazine(equipped.weapon, player.buffs.remaining('bottomlessMagazine', clock))) {
          startWeaponReload(equipped, clock);
        }
      } else if (message.type === 'swapWeapon' && phase === 'live' && player.roundPigeons >= bazookaUnlock) {
        player.bazookaEquipped = !player.bazookaEquipped;
      } else if (message.type === 'selectFieldWeapon' && phase === 'live') {
        selectFieldWeapon(player, message.slot);
      } else if (message.type === 'pickupShotgun' && shotgunAvailable()) {
        aimFrom(player);
        if (canReachPickup(origin, forward)) {
          shotgunClaimed = true;
          grantAlleyShotgun(player);
          queue({ type: 'pickupShotgun', player: player.id });
        }
      } else if (message.type === 'buy') {
        const key = message.weapon;
        if (phase !== 'buy' || !Object.hasOwn(arsenal, key) || player.primary.weapon === key
            || player.credits < arsenal[key].cost) {
          return;
        }
        player.credits -= arsenal[key].cost;
        equip(player, key);
      } else if (message.type === 'door' && (phase === 'live' || phase === 'waiting')) {
        aimFrom(player);
        ray.roomProps = false;
        ray.set(origin, forward);
        ray.near = .009;
        ray.far = 2.25;
        hits.length = 0;
        ray.intersectObject(collision, false, hits);
        const door = roomPhysics.doorAt(hits[0]);
        if (door) {
          door.open = !door.open;
          door.target = door.open ? door.closed + door.swing : door.closed;
        }
      }
    },
    tick(dt) {
      if (!players.size) {
        return;
      }
      clock += dt;
      processRound();
      updatePlayers(dt);
      for (const [id, { body, player }] of grenades) {
        if (grenadeMotion.update(body, dt)) {
          grenades.delete(id);
          detonate(id, body.position, player);
        }
      }
      roomPhysics.update(dt, away);
      const coos = new Map();
      let foodChanged = false;
      if (phase === 'live' || phase === 'waiting') {
        foodChanged = food.respawn(clock);
        for (const player of players.values()) {
          if (!player.health) {
            continue;
          }
          const claimed = food.claim(player.walk.feet, player.walk.grounded, clock, key => {
            player.buffs.grant(key, clock);
            if (key === 'bottomlessMagazine') {
              player.primary.reloadAt = 0;
              if (player.shotgun) player.shotgun.reloadAt = 0;
            }
          });
          foodChanged ||= claimed;
          aimFrom(player);
          const point = player.buffs.updateBirdwatcher(birds, origin, forward, map, clock);
          if (point) {
            coos.set(player.id, JSON.stringify({ type: 'birdwatcherCoo', point: point.toArray() }));
          }
        }
      }
      for (const bird of birds) {
        if (bird.alive) {
          const lookout = bird.breed === 'lookout' && bird.state === 'perched';
          const sightRange = lookout ? 3.4 : bird.breed === 'sprinter' ? sprinterSightRange : 0;
          let closest = (sightRange || (bird.breed === 'busker' ? 5 : 2)) ** 2;
          observer.position.copy(away);
          for (const player of players.values()) {
            if (!player.health) {
              continue;
            }
            sample.copy(player.walk.feet).y += eyeHeight;
            const squared = sample.distanceToSquared(bird.position);
            if (squared < closest && (!sightRange || map.sees?.(sample, bird.position) !== false)) {
              observer.position.copy(sample);
              closest = squared;
            }
          }
          flight.update(bird, dt, clock);
        } else if (clock >= bird.respawnAt) {
          flight.refreshPopulation(birds);
          flight.spawn(bird, clock);
        }
      }
      for (const [id, { body, player }] of rockets) {
        if (advanceRocket(body, dt, player)) {
          rockets.delete(id);
          detonate(id, body.position, player, true);
        }
      }
      const frame = ++tickNumber % 2 === 0 || foodChanged || coos.size
        || pending.some(event => event.type === 'blast' || event.type === 'pickupShotgun' || event.weapon === 'bazooka');
      const state = frame ? JSON.stringify(snapshot(false)) : null;
      const packet = state ? birdPacket() : null;
      const motion = !frame && players.size > 1 && phase === 'live' && motionUpdate();
      const events = pending.splice(0).map(event => JSON.stringify(event));
      for (const { id, socket } of players.values()) {
        if (socket.readyState !== 1) {
          continue;
        }
        if (socket.bufferedAmount > 131_072) {
          socket.close(1013, 'Connection too slow');
          continue;
        }
        for (const event of events) {
          socket.send(event, { compress: false });
        }
        if (state) {
          socket.send(state);
          socket.send(packet, { binary: true });
        } else if (motion) {
          socket.send(motion, { compress: false });
        }
        if (coos.has(id)) {
          socket.send(coos.get(id));
        }
      }
    },
    dispose() {
      roomPhysics.dispose();
    },
  };
}
