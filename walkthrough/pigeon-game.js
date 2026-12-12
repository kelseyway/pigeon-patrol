import * as THREE from 'three';
import { bazooka, bazookaUnlock } from './bazooka-rules.js';
import { cooRange, createBirdBuffs, hasBottomlessMagazine } from './bird-buffs.js';
import { createBloodEffects } from './blood-effects.js';
import { createPigeonCallSound, createPigeonCooSound, createPigeonHitSound } from './game-audio.js';
import { createGrenades } from './grenades.js';
import { createMatchAvatars } from './match-avatars.js';
import { angleUnit, arsenal, birdStates, birdWords, coordinatesUnit } from './match-rules.js';
import { applyPigeonPose, createFlightController, createFlightMap, pigeonSpawnSlots } from './pigeon-flight.js';
import { createPigeonFlock } from './pigeon-model.js';
import { jackpotBonus, pigeonWingRate, receivePigeonVariant } from './pigeon-variants.js';
import { createRifle } from './rifle.js';
import { createRocketEffects } from './rocket-effects.js';
import { createRocket, createRocketMotion } from './rocket-motion.js';

const magazine = 30;
const respawnDelay = 3.5;
const range = 43;
const up = new THREE.Vector3(0, 1, 0);

export function createPigeonGame({ scene, camera, collider, metadata, ui, roomPhysics, onRespawn,
  map = createFlightMap(collider, metadata), slots = pigeonSpawnSlots(map), flightController }) {
  const rifle = createRifle();
  const blood = createBloodEffects(scene);
  const playRareHit = createPigeonHitSound();
  const playCoo = createPigeonCooSound();
  const buffs = createBirdBuffs();
  const playCall = createPigeonCallSound();
  const callPoint = new THREE.Vector3();
  const flight = flightController ?? createFlightController(map, camera, { onCall: (kind, bird) => soundCall(kind, bird.position) });
  const flock = createPigeonFlock(scene, Math.max(96, slots.length));
  const avatars = createMatchAvatars(scene);
  const birds = slots.map((slot, number) => {
    const rig = flock.bird(number);
    return {
      ...rig, ...slot, number, position: rig.root.position, velocity: new THREE.Vector3(),
    };
  });
  let ammo;
  let kills;
  let bonusPoints;
  let shooting;
  let cooldown;
  let reloadTime;
  let bazookaEquipped;
  let bazookaAmmo;
  let bazookaReloadTime;
  let now;
  let hudTime;
  let health;
  let respawnTime;
  let network;
  let onlineBirds = [];
  let onlineAlive = 0;
  let onlineReloading;
  let audible = false;

  const aim = new THREE.Raycaster();
  aim.firstHitOnly = true;
  aim.roomProps = true;
  const hits = [];
  const shotDirection = new THREE.Vector3();
  const shotPoint = new THREE.Vector3();
  const surfaceNormal = new THREE.Vector3();
  const testPosition = new THREE.Vector3();
  const tracePositions = new Float32Array(6);
  const traceGeometry = new THREE.BufferGeometry();
  traceGeometry.setAttribute('position', new THREE.BufferAttribute(tracePositions, 3).setUsage(THREE.DynamicDrawUsage));
  const traceMaterial = new THREE.LineBasicMaterial({ color: 0xffba76, transparent: true, depthWrite: false });
  const trace = new THREE.Line(traceGeometry, traceMaterial);
  trace.frustumCulled = false;
  trace.visible = false;
  scene.add(trace);
  let traceTime = 0;
  const grenades = createGrenades({ scene, camera, collider, onExplode: blast, onImpact: roomPhysics.impact });
  const rockets = new Map();
  const rocketEffects = createRocketEffects(scene, camera);
  const advanceRocket = createRocketMotion(collider, ray => pigeonContact(ray).distance);
  let nextRocket = 0;
  const blastDirection = new THREE.Vector3();
  const playerCenter = new THREE.Vector3();
  const cooPosition = new THREE.Vector3();
  const soundOffset = new THREE.Vector3();
  const listenerRight = new THREE.Vector3();
  const lookDirection = new THREE.Vector3();
  const buffRemaining = key => network ? network.buffRemaining(key) : buffs.remaining(key, now);
  const bottomlessFor = weapon => hasBottomlessMagazine(weapon, buffRemaining('bottomlessMagazine'));

  function visible(bird) {
    return Math.abs(camera.position.y - bird.position.y) < 3.4
      && camera.position.distanceToSquared(bird.position) < 39 ** 2;
  }

  function firstContact(origin, direction, maximum) {
    aim.set(origin, direction);
    aim.near = 0.008;
    aim.far = maximum;
    hits.length = 0;
    aim.intersectObject(collider, false, hits);
    return hits[0];
  }

  function pigeonContact(ray, visibleOnly = false) {
    let distance = Infinity;
    let target;
    for (const bird of birds) {
      if (!bird.alive || (visibleOnly && !bird.root.visible)) {
        continue;
      }
      const reach = flock.hit(bird, ray);
      if (reach < distance) {
        distance = reach;
        target = bird;
      }
    }
    return { target, distance };
  }

  function stats() {
    ui.updateBuffs(buffRemaining);
    if (network) {
      const self = network.self;
      if (self) {
        const activeBazooka = self.weapon === 'bazooka';
        ui.update({ online: true, alive: onlineAlive, ammo: self.ammo, reloading: self.reload,
          kills: self.pigeons, huntScore: self.huntScore, eliminations: self.eliminations, health: self.health,
          weaponName: activeBazooka ? bazooka.name : arsenal[self.weapon].name,
          bottomless: bottomlessFor(self.weapon),
          bazookaEquipped: activeBazooka, bazookaKills: self.roundPigeons,
          grenades: self.grenades, grenadeRecharge: self.grenadeRecharge });
      }
      return;
    }
    let next;
    let nearest = Infinity;
    let alive = 0;
    for (const bird of birds) {
      if (!bird.alive) {
        continue;
      }
      alive++;
      const distance = bird.position.distanceToSquared(camera.position);
      if (distance < nearest) {
        nearest = distance;
        next = bird.zone.name + (bird.zone.name === 'Stairwell'
          ? '' : bird.floorY > 0 ? ' · Upper floor' : ' · Ground floor');
      }
    }
    ui.update({
      ammo: bazookaEquipped ? bazookaAmmo : ammo,
      reloading: (bazookaEquipped ? bazookaReloadTime : reloadTime) > 0,
      weaponName: bazookaEquipped ? bazooka.name : arsenal.carbine.name,
      bottomless: bottomlessFor(bazookaEquipped ? 'bazooka' : 'carbine'),
      bazookaEquipped, kills, huntScore: kills + bonusPoints, alive, next, health,
      grenades: grenades.count, grenadeRecharge: grenades.rechargeTime,
    });
  }

  function reload() {
    if (network) {
      if (network.canFire && network.self?.health && !bottomlessFor(network.self.weapon)) {
        network.reload();
      }
      return;
    }
    if (health <= 0) {
      return;
    }
    if (bazookaEquipped) {
      if (bazookaAmmo === bazooka.capacity || bazookaReloadTime > 0) {
        return;
      }
      bazookaReloadTime = bazooka.reload;
    } else {
      if (ammo === magazine || reloadTime > 0 || bottomlessFor('carbine')) {
        return;
      }
      reloadTime = 1.35;
    }
    rifle.reload();
    stats();
  }

  function fire() {
    if (network) {
      const self = network.self;
      if (network.canFire && self?.health && (!self.reload || bottomlessFor(self.weapon)) && cooldown <= 0) {
        cooldown = (self.weapon === 'bazooka' ? bazooka : arsenal[self.weapon]).interval;
        network.fire(camera.rotation.y, camera.rotation.x);
      }
      return;
    }
    const bottomless = bottomlessFor(bazookaEquipped ? 'bazooka' : 'carbine');
    if (health <= 0 || cooldown > 0 || (!bottomless && (bazookaEquipped ? bazookaReloadTime : reloadTime) > 0)) {
      return;
    }
    if (!bottomless && (bazookaEquipped ? bazookaAmmo : ammo) === 0) {
      reload();
      return;
    }
    rifle.shoot();
    camera.getWorldDirection(shotDirection);
    const origin = camera.position;
    if (bazookaEquipped) {
      bazookaAmmo--;
      cooldown = bazooka.interval;
      const rocket = createRocket(origin, shotDirection);
      const id = ++nextRocket;
      rockets.set(id, rocket);
      rocketEffects.spawn(id, rocket.position, rocket.heading);
      scareNearShot(origin);
      stats();
      return;
    }
    if (!bottomless) {
      ammo--;
    }
    cooldown = 0.105;
    const blocker = firstContact(origin, shotDirection, range);
    const boundary = blocker?.distance ?? range;
    const { distance, target } = pigeonContact(aim, true);
    const limit = Math.min(boundary, distance);
    scareNearShot(origin);
    shotPoint.copy(origin).addScaledVector(shotDirection, limit);
    // Offset the trace to the screen-side muzzle while leaving the aiming ray centered.
    testPosition.set(0.19, -0.125, -0.62).applyQuaternion(camera.quaternion).add(origin);
    testPosition.toArray(tracePositions, 0);
    shotPoint.toArray(tracePositions, 3);
    traceGeometry.getAttribute('position').needsUpdate = true;
    trace.visible = limit > 0.65;
    traceTime = .047;

    if (distance < boundary) {
      const downed = hitBird(target, shotDirection);
      const backsplash = downed && firstContact(target.position, shotDirection, 1.5);
      if (backsplash) {
        surfaceNormal.copy(backsplash.face.normal).transformDirection(backsplash.object.matrixWorld);
        if (surfaceNormal.dot(shotDirection) > 0) {
          surfaceNormal.negate();
        }
        blood.stain(backsplash.point, surfaceNormal, 0.69 - backsplash.distance * 0.18);
      }
    } else if (blocker) {
      roomPhysics.shoot(blocker, shotDirection);
    }
    stats();
  }

  function scareNearShot(origin) {
    for (const bird of birds) {
      if (bird.alive && bird.root.visible && origin.distanceToSquared(bird.position) < 7.5 ** 2) {
        flight.scare(bird, origin, now);
      }
    }
  }

  function receiveBirds(poses) {
    let alive = 0;
    for (let i = 0; i < poses.length / birdWords; i++) {
      const offset = i * birdWords;
      let bird = onlineBirds[i];
      if (!bird) {
        const rig = flock.bird(i);
        bird = { ...rig, number: i, position: rig.root.position, target: new THREE.Vector3(), phase: 0 };
        onlineBirds.push(bird);
      }
      const state = birdStates[poses[offset + 9]];
      bird.target.set(poses[offset] / coordinatesUnit, poses[offset + 1] / coordinatesUnit,
        poses[offset + 2] / coordinatesUnit);
      const phase = poses[offset + 6] / angleUnit;
      const flags = poses[offset + 10];
      receivePigeonVariant(bird, flags, poses[offset + 11]);
      if (!bird.state || bird.state === 'down' || bird.position.distanceToSquared(bird.target) > 4) {
        bird.position.copy(bird.target);
        bird.phase = phase;
      }
      bird.state = state;
      bird.yaw = poses[offset + 3] / angleUnit;
      bird.pitch = poses[offset + 4] / angleUnit;
      bird.bank = poses[offset + 5] / angleUnit;
      bird.fold = poses[offset + 7] / angleUnit;
      bird.quiet = poses[offset + 8] / angleUnit;
      bird.glide = flags & 1;
      bird.takeoff = flags & 2;
      const phaseError = THREE.MathUtils.euclideanModulo(phase - bird.phase + Math.PI, 2 * Math.PI) - Math.PI;
      bird.phase += phaseError * .6;
      alive += Number(state !== 'down');
    }
    onlineAlive = alive;
    stats();
  }

  function receiveMatchEvent(event) {
    if (event.type === 'birdwatcherCoo') {
      if (network.canFire && network.self?.health && buffRemaining('birdwatcher') > 0) {
        cooAt(cooPosition.fromArray(event.point));
      }
      return;
    }
    if (event.type === 'birdCall') {
      soundCall(event.kind, callPoint.fromArray(event.point));
      return;
    }
    if (event.type === 'jackpot' && event.player === network.identity.id) {
      ui.jackpot(event.bonus);
      return;
    }
    if (event.type === 'damage' && event.id === network.identity.id) {
      ui.hurt();
    }
    if (event.type === 'blast') {
      if (event.weapon === 'bazooka') {
        rocketEffects.remove(event.id);
      }
      testPosition.fromArray(event.point);
      grenades.burst(testPosition, event.seed);
      for (const point of event.rarePigeonHits ?? []) {
        soundRareHit(shotPoint.fromArray(point));
      }
      for (const point of event.pigeonHits) {
        shotPoint.fromArray(point);
        shotDirection.subVectors(shotPoint, testPosition).normalize();
        const upper = metadata.levels[1].elevation_m;
        blood.burst(shotPoint, shotDirection, shotPoint.y > upper - .1 ? upper : 0, 86, 1.5);
      }
      if (event.player === network.identity.id && (event.hit || event.pigeonHits.length)) {
        ui.hit();
      }
      return;
    }
    if (event.type !== 'fire') {
      return;
    }
    const local = event.player === network.identity.id;
    testPosition.fromArray(event.origin);
    if (local) {
      rifle.shoot(event.weapon);
      testPosition.set(.19, -.125, -.62).applyQuaternion(camera.quaternion).add(camera.position);
    } else {
      avatars.fire(event.player);
      rifle.playNearby(camera.position.distanceTo(testPosition), event.weapon);
    }
    if (event.weapon === 'bazooka') {
      return;
    }
    if (local && event.paths.some(path => path.target)) {
      ui.hit();
    }
    const first = event.paths[0];
    if (first) {
      testPosition.toArray(tracePositions, 0);
      tracePositions.set(first.point, 3);
      traceGeometry.getAttribute('position').needsUpdate = true;
      trace.visible = testPosition.distanceToSquared(shotPoint.fromArray(first.point)) > .65 ** 2;
      traceTime = .047;
    }
    for (const path of event.paths) {
      if (path.target === 'pigeon') {
        shotPoint.fromArray(path.point);
        if (path.rarePigeon) {
          soundRareHit(shotPoint);
        }
        if (path.downed === false) {
          continue;
        }
        shotDirection.subVectors(shotPoint, testPosition).normalize();
        const upper = metadata.levels[1].elevation_m;
        blood.burst(shotPoint, shotDirection, shotPoint.y > upper - .1 ? upper : 0, 64, .95);
      }
    }
  }

  function updateEffects(dt, movement) {
    if (shooting) {
      fire();
    }
    rifle.update(dt, movement);
    rocketEffects.update(dt);
    if (trace.visible) {
      traceTime -= dt;
      trace.visible = traceTime > 0;
      traceMaterial.opacity = THREE.MathUtils.clamp(traceTime * 11, 0, 1);
    }
    blood.update(dt);
  }

  function killBird(bird, direction, explosive = false) {
    kills++;
    if (health > 0 && buffs.rewardKill(bird, now) === 'bottomlessMagazine') {
      reloadTime = 0;
      if (!bazookaEquipped) {
        rifle.cancelReload();
      }
    }
    if (bird.jackpot) {
      bonusPoints += jackpotBonus;
      ui.jackpot(jackpotBonus);
    }
    bird.alive = false;
    bird.falling = true;
    bird.respawnAt = bird.breed === 'loafer' ? Infinity : now + respawnDelay + Math.random() * 2.6;
    bird.velocity.multiplyScalar(.40).addScaledVector(direction, explosive ? 2.9 : 1.05);
    bird.velocity.y += explosive ? 1.2 : 0.28;
    blood.burst(bird.position, direction, bird.floorY, explosive ? 86 : 112, explosive ? 1.5 : 1.12);
  }

  function soundCall(kind, point) {
    const distance = soundOffset.subVectors(point, camera.position).length();
    if (audible && distance < 10 && Math.abs(soundOffset.y) < 3) {
      playCall(kind, distance, !map.sees(camera.position, point), soundPan(distance));
    }
  }

  function soundRareHit(point) {
    playRareHit(camera.position.distanceTo(point));
  }

  function cooAt(point) {
    if (!audible) {
      return;
    }
    const distance = soundOffset.subVectors(point, camera.position).length();
    if (distance < cooRange && map.clearSegment(camera.position, point, false, false, 0)) {
      playCoo(distance, soundPan(distance));
    }
  }

  function soundPan(distance) {
    listenerRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    return listenerRight.dot(soundOffset) / Math.max(1, distance);
  }

  function hitBird(bird, direction, damage = 1, explosive = false) {
    bird.health -= damage;
    if (bird.rare) {
      soundRareHit(bird.position);
    }
    ui.hit();
    if (bird.health > 0) {
      return false;
    }
    killBird(bird, direction, explosive);
    return true;
  }

  function blast(point, radius, damage = 2) {
    // Evaluate cover before the same blast removes glass and loose furnishings.
    for (const bird of birds) {
      if (!bird.alive) {
        continue;
      }
      blastDirection.copy(bird.position).sub(point);
      const distance = blastDirection.length();
      if (distance < radius && (distance < 0.16
          || !firstContact(point, blastDirection.normalize(), distance - 0.16))) {
        hitBird(bird, blastDirection, damage, true);
      } else if (distance < radius + 3) {
        flight.scare(bird, point, now);
      }
    }
    playerCenter.copy(camera.position);
    playerCenter.y -= 0.62;
    blastDirection.copy(playerCenter).sub(point);
    const distance = blastDirection.length();
    if (health > 0 && distance < radius && (distance < 0.12
        || !firstContact(point, blastDirection.normalize(), distance - 0.12))) {
      health = Math.max(0, health - Math.ceil(145 * (1 - distance / radius)));
      ui.hurt();
      if (health === 0) {
        shooting = false;
        buffs.clearActive();
        respawnTime = 1.4;
      }
    }
    roomPhysics.explode(point, radius);
    stats();
  }

  function tumble(bird, dt) {
    bird.velocity.y -= 9.8 * dt;
    testPosition.copy(bird.velocity).multiplyScalar(dt);
    const step = testPosition.length();
    if (step === 0) {
      return;
    }
    const hit = firstContact(bird.position, testPosition.normalize(), step + 0.062);
    if (hit || bird.position.y + bird.velocity.y * dt < bird.floorY + 0.05) {
      if (hit) {
        surfaceNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
        if (surfaceNormal.dot(testPosition) > 0) {
          surfaceNormal.negate();
        }
        if (surfaceNormal.y < 0.50) {
          bird.position.copy(hit.point).addScaledVector(surfaceNormal, 0.074);
          bird.velocity.reflect(surfaceNormal).multiplyScalar(0.37);
          return;
        }
        bird.position.copy(hit.point);
      } else {
        bird.position.y = bird.floorY + 0.008;
        surfaceNormal.copy(up);
      }
      blood.stain(bird.position, surfaceNormal, 1.04);
      blood.burst(bird.position, up, bird.floorY, 26, 0.48);
      bird.position.addScaledVector(surfaceNormal, 0.07);
      bird.root.rotation.set(0.15, bird.root.rotation.y, 1.34 + bird.number * 0.12, 'YXZ');
      bird.wings[0].shoulder.rotation.z = 0.53;
      bird.wings[1].shoulder.rotation.z = -0.42;
      bird.falling = false;
      return;
    }
    bird.position.addScaledVector(bird.velocity, dt);
    bird.root.rotation.x += dt * 4.9;
    bird.root.rotation.z += dt * 5.7;
    for (const wing of bird.wings) {
      wing.shoulder.rotation.z *= 1 - dt * 5;
    }
  }

  function clearRockets() {
    rockets.clear();
    rocketEffects.clear();
  }

  function reset() {
    ammo = magazine;
    bazookaEquipped = false;
    bazookaAmmo = bazooka.capacity;
    bazookaReloadTime = 0;
    rifle.setWeapon('carbine');
    health = 100;
    respawnTime = 0;
    kills = 0;
    bonusPoints = 0;
    buffs.reset();
    ui.clearJackpot();
    shooting = false;
    cooldown = reloadTime = now = hudTime = 0;
    trace.visible = false;
    blood.reset();
    grenades.reset();
    clearRockets();
    flight.startRound(birds, now);
    for (const bird of birds) {
      bird.root.visible = bird.state !== 'down' && visible(bird);
    }
    flock.draw(birds, camera);
    stats();
  }

  reset();
  return {
    reset,
    reload,
    swapWeapon() {
      if (network) {
        if (network.canFire && network.self?.health && network.self.bazookaUnlocked) {
          network.swapWeapon();
        }
        return;
      }
      if (health <= 0 || kills < bazookaUnlock) {
        return;
      }
      bazookaEquipped = !bazookaEquipped;
      rifle.setWeapon(bazookaEquipped ? 'bazooka' : 'carbine');
      stats();
    },
    get alive() { return network ? Boolean(network.self?.health) : health > 0; },
    get fleetFeet() { return buffRemaining('fleetFeet') > 0; },
    setMatch(client) {
      network = client;
      onlineBirds = [];
      onlineAlive = 0;
      onlineReloading = undefined;
      avatars.clear();
      shooting = false;
      cooldown = 0;
      trace.visible = false;
      blood.reset();
      grenades.reset();
      clearRockets();
      ui.clearJackpot();
      rifle.setWeapon(client?.self?.weapon || 'carbine');
      flock.draw([], camera);
    },
    receiveMatch(state, resetWorld) {
      if (resetWorld) {
        onlineBirds = [];
        onlineAlive = 0;
        grenades.reset();
        clearRockets();
        ui.clearJackpot();
        cooldown = 0;
        onlineReloading = undefined;
      }
      grenades.receive(state.grenades ?? []);
      rocketEffects.receive(state.rockets ?? []);
      const self = network.self;
      avatars.receive(state.players, network.identity.id);
      rifle.setWeapon(self.weapon);
      if (bottomlessFor(self.weapon)) {
        rifle.cancelReload();
      } else if (self.reload && self.weapon !== onlineReloading) {
        rifle.reload();
      }
      onlineReloading = self.reload ? self.weapon : undefined;
      rifle.setVisible(Boolean(self.health));
      if (!self.health || !network.canFire) {
        shooting = false;
      }
      stats();
    },
    receiveBirds,
    receiveMatchEvent,
    throwGrenade() {
      if (network) {
        if (!network.canFire || !network.self?.health || !network.self.grenades) {
          return false;
        }
        network.throwGrenade(camera.rotation.y, camera.rotation.x);
        return true;
      }
      if (health <= 0) {
        return false;
      }
      const thrown = grenades.throw();
      stats();
      return thrown;
    },
    setShooting(pressed) {
      shooting = pressed;
      if (pressed) {
        fire();
      }
    },
    resize(bufferHeight) {
      rifle.camera.aspect = camera.aspect;
      rifle.camera.updateProjectionMatrix();
      const focalLength = bufferHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5));
      blood.setFocalLength(focalLength);
      grenades.setFocalLength(focalLength);
    },
    show(visible) {
      audible = visible;
      rifle.setVisible(visible && this.alive);
      rocketEffects.setAudible(visible);
      ui.show(visible);
      if (!visible) {
        shooting = false;
      }
    },
    refreshTargets() { stats(); },
    update(dt, movement) {
      now += dt;
      cooldown = Math.max(0, cooldown - dt);
      if (network) {
        grenades.update(dt, true);
        const blend = 1 - Math.exp(-dt * 29);
        for (const bird of onlineBirds) {
          bird.position.lerp(bird.target, blend);
          bird.root.visible = bird.state !== 'down' && visible(bird);
          bird.phase += dt * Math.PI * 2 * pigeonWingRate(bird);
          if (bird.root.visible) {
            applyPigeonPose(bird);
          }
        }
        flock.draw(onlineBirds, camera);
        avatars.update(dt, camera);
        updateEffects(dt, movement);
        if (now > hudTime) {
          hudTime = now + 0.23;
          stats();
        }
        return;
      }
      if (respawnTime > 0) {
        respawnTime = Math.max(0, respawnTime - dt);
        if (respawnTime === 0) {
          health = 100;
          ammo = magazine;
          bazookaAmmo = bazooka.capacity;
          bazookaReloadTime = 0;
          reloadTime = 0;
          grenades.reset();
          clearRockets();
          onRespawn?.();
          stats();
        }
      }
      grenades.update(dt);
      if (reloadTime > 0) {
        reloadTime = Math.max(0, reloadTime - dt);
        if (reloadTime === 0) {
          ammo = magazine;
          stats();
        }
      }
      if (bazookaReloadTime > 0) {
        bazookaReloadTime = Math.max(0, bazookaReloadTime - dt);
        if (bazookaReloadTime === 0) {
          bazookaAmmo = bazooka.capacity;
          stats();
        }
      }
      if (health > 0) {
        camera.getWorldDirection(lookDirection);
        const point = buffs.updateBirdwatcher(birds, camera.position, lookDirection, map, now);
        if (point) {
          cooAt(point);
        }
      }
      for (const bird of birds) {
        if (bird.alive) {
          flight.update(bird, dt, now);
        } else if (now >= bird.respawnAt) {
          flight.refreshPopulation(birds);
          flight.spawn(bird, now);
        } else if (bird.falling) {
          tumble(bird, dt);
        }
        bird.root.visible = bird.state !== 'down' && visible(bird);
      }
      for (const [id, rocket] of rockets) {
        if (advanceRocket(rocket, dt)) {
          rockets.delete(id);
          rocketEffects.remove(id);
          grenades.burst(rocket.position);
          blast(rocket.position, bazooka.radius, 3);
        } else {
          rocketEffects.move(id, rocket.position);
        }
      }
      flock.draw(birds, camera);
      updateEffects(dt, movement);
      if (now > hudTime) {
        hudTime = now + 0.23;
        stats();
      }
    },
    renderWeapon(renderer) {
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(rifle.scene, rifle.camera);
      renderer.autoClear = autoClear;
    },
  };
}
