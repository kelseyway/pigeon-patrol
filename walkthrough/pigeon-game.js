import * as THREE from 'three';
import { createAlleyPelletEffects, createAlleyPickup } from './alley-shotgun.js';
import { bazooka, bazookaUnlock } from './bazooka-rules.js';
import { cooRange, createBirdBuffs, createFoodPickups, hasBottomlessMagazine } from './bird-buffs.js';
import { createBloodEffects } from './blood-effects.js';
import { createPigeonCallSound, createPigeonCooSound, createPigeonHitSound } from './game-audio.js';
import { createGrenades } from './grenades.js';
import { createJackpotGlints } from './jackpot-glints.js';
import { createMatchAvatars } from './match-avatars.js';
import { angleUnit, birdStates, birdWords, coordinatesUnit } from './match-rules.js';
import { applyPigeonPose, createFlightController, createFlightMap, pigeonSpawnSlots } from './pigeon-flight.js';
import { createPigeonFlock } from './pigeon-model.js';
import { jackpotBonus, pigeonWingRate, receivePigeonVariant } from './pigeon-variants.js';
import { eyeHeight } from './physics.js';
import { createRifle } from './rifle.js';
import { createRocketEffects } from './rocket-effects.js';
import { createRocket, createRocketMotion } from './rocket-motion.js';
import {
  activeWeaponSlot, alleyShotgun, completeWeaponReload, createAlleyPickupCheck, createPelletPattern,
  grantAlleyShotgun, selectFieldWeapon, startWeaponReload, weaponRules, weaponSlot,
} from './weapon-rules.js';

const soloCarbine = { ...weaponRules('carbine'), interval: .105, reload: 1.35, spread: 0 };
const respawnDelay = 3.5;
const up = new THREE.Vector3(0, 1, 0);

export function createPigeonGame({ scene, camera, collider, metadata, doors, ui, roomPhysics, onRespawn, onWeaponVisual, onFoodPickups,
  map = createFlightMap(collider, metadata, doors), slots = pigeonSpawnSlots(map), flightController }) {
  const rifle = createRifle();
  const pickup = createAlleyPickup(scene);
  const pelletEffects = createAlleyPelletEffects(scene);
  const canReachPickup = createAlleyPickupCheck(collider);
  const castPellets = createPelletPattern();
  const blood = createBloodEffects(scene);
  const playRareHit = createPigeonHitSound();
  const playCoo = createPigeonCooSound();
  const buffs = createBirdBuffs();
  const food = createFoodPickups(map, collider, metadata);
  const foodFeet = new THREE.Vector3();
  let publishedFood;
  const playCall = createPigeonCallSound();
  const callPoint = new THREE.Vector3();
  const flight = flightController ?? createFlightController(map, camera, { onCall: (kind, bird) => soundCall(kind, bird.position) });
  const flock = createPigeonFlock(scene, Math.max(96, slots.length));
  const jackpotGlints = createJackpotGlints(scene, camera, map);
  const avatars = createMatchAvatars(scene);
  const birds = slots.map((slot, number) => {
    const rig = flock.bird(number);
    return {
      ...rig, ...slot, number, position: rig.root.position, velocity: new THREE.Vector3(),
    };
  });
  const loadout = {};
  let kills;
  let bonusPoints;
  let shooting;
  let cooldown;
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
  const muzzle = new THREE.Vector3();
  const audioOffset = new THREE.Vector3();
  const buffRemaining = key => network ? network.buffRemaining(key) : buffs.remaining(key, now);
  const bottomlessFor = weapon => hasBottomlessMagazine(weapon, buffRemaining('bottomlessMagazine'));

  function pickupAvailable() {
    return network ? Boolean(network.state?.alleyShotgunAvailable) : !loadout.shotgun;
  }

  function pickupInReach() {
    const alive = network ? network.self?.health : health;
    return Boolean(alive && pickupAvailable() && canReachPickup(camera.position, camera.getWorldDirection(lookDirection)));
  }

  function updatePickup() {
    pickup.update(pickupAvailable(), now);
    ui.showShotgunPrompt(pickupInReach());
  }

  function confirmPickup() {
    if (audible) rifle.playPickup();
    ui.shotgunCollected();
  }

  function syncSoloViewmodel() {
    const slot = activeWeaponSlot(loadout);
    rifle.setWeapon(slot.weapon);
    if (slot.reloadAt > now) rifle.reload(slot.reloadAt - now);
  }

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
          weaponName: weaponRules(self.weapon).name,
          primaryName: weaponRules(self.primaryWeapon ?? self.weapon).name,
          hasAlleyShotgun: self.hasAlleyShotgun,
          shotgunEquipped: self.weapon === 'alleyShotgun',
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
    const slot = activeWeaponSlot(loadout);
    ui.update({
      ammo: slot.ammo, reloading: slot.reloadAt > now,
      weaponName: weaponRules(slot.weapon).name,
      primaryName: soloCarbine.name, hasAlleyShotgun: Boolean(loadout.shotgun),
      shotgunEquipped: slot.weapon === 'alleyShotgun', bottomless: bottomlessFor(slot.weapon),
      bazookaEquipped: loadout.bazookaEquipped, kills, huntScore: kills + bonusPoints, alive, next, health,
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
    const slot = activeWeaponSlot(loadout);
    const weapon = slot === loadout.primary ? soloCarbine : weaponRules(slot.weapon);
    if (!bottomlessFor(slot.weapon) && startWeaponReload(slot, now, weapon.reload)) {
      rifle.reload(weapon.reload);
      stats();
    }
  }

  function fire() {
    if (network) {
      const self = network.self;
      if (network.canFire && self?.health && (!self.reload || bottomlessFor(self.weapon)) && cooldown <= 0) {
        cooldown = weaponRules(self.weapon).interval;
        network.fire(camera.rotation.y, camera.rotation.x);
      }
      return;
    }
    const slot = activeWeaponSlot(loadout);
    const weapon = slot === loadout.primary ? soloCarbine : weaponRules(slot.weapon);
    const bottomless = bottomlessFor(slot.weapon);
    if (health <= 0 || cooldown > 0 || (!bottomless && slot.reloadAt > now)) {
      return;
    }
    if (!bottomless && slot.ammo === 0) {
      reload();
      return;
    }
    if (!bottomless) slot.ammo--;
    cooldown = weapon.interval;
    rifle.shoot(slot.weapon);
    camera.getWorldDirection(shotDirection);
    const origin = camera.position;
    if (weapon === bazooka) {
      const rocket = createRocket(origin, shotDirection);
      const id = ++nextRocket;
      rockets.set(id, rocket);
      rocketEffects.spawn(id, rocket.position, rocket.heading);
      scareNearShot(origin);
      stats();
      return;
    }
    // Offset the trace to the screen-side muzzle while leaving the aiming ray centered.
    muzzle.set(0.19, -0.125, -0.62).applyQuaternion(camera.quaternion).add(origin);
    const paths = weapon === alleyShotgun ? [] : undefined;
    castPellets(shotDirection, weapon, (direction, index) => {
      const blocker = firstContact(origin, direction, weapon.range);
      const boundary = blocker?.distance ?? weapon.range;
      const { distance, target } = pigeonContact(aim, true);
      if (!index) scareNearShot(origin);
      const limit = Math.min(boundary, distance);
      shotPoint.copy(origin).addScaledVector(direction, limit);
      if (paths) {
        paths.push({ point: shotPoint.toArray(), impact: Boolean(blocker && boundary === limit) });
      } else {
        drawTrace(muzzle, shotPoint, limit > .65);
      }
      if (distance < boundary) {
        const downed = hitBird(target, direction);
        const backsplash = downed && firstContact(target.position, direction, 1.5);
        if (backsplash) {
          surfaceNormal.copy(backsplash.face.normal).transformDirection(backsplash.object.matrixWorld);
          if (surfaceNormal.dot(direction) > 0) {
            surfaceNormal.negate();
          }
          blood.stain(backsplash.point, surfaceNormal, 0.69 - backsplash.distance * 0.18);
        }
      } else if (blocker) {
        roomPhysics.shoot(blocker, direction);
      }
    });
    if (paths) pelletEffects.flash(muzzle, paths);
    stats();
  }

  function drawTrace(start, end, visible = start.distanceToSquared(end) > .65 ** 2) {
    start.toArray(tracePositions, 0);
    end.toArray(tracePositions, 3);
    traceGeometry.getAttribute('position').needsUpdate = true;
    trace.visible = visible;
    traceTime = .047;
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
      const previousFlock = bird.flockId;
      receivePigeonVariant(bird, flags, poses[offset + 11]);
      if (bird.flockId !== previousFlock || !bird.state || bird.state === 'down' || bird.position.distanceToSquared(bird.target) > 4) {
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
    if (event.type === 'motion') {
      avatars.move(event.changes);
      return;
    }
    if (event.type === 'pickupShotgun') {
      if (event.player === network.identity.id) confirmPickup();
      return;
    }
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
    muzzle.fromArray(event.origin);
    if (local) {
      rifle.shoot(event.weapon);
      muzzle.set(.19, -.125, -.62).applyQuaternion(camera.quaternion).add(camera.position);
    } else {
      avatars.fire(event.player);
      const distance = audioOffset.subVectors(muzzle, camera.position).length();
      let pan;
      if (event.weapon === 'alleyShotgun') {
        listenerRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
        pan = listenerRight.dot(audioOffset) / Math.max(1, distance);
      }
      rifle.playNearby(distance, event.weapon, pan);
    }
    if (event.weapon === 'bazooka') {
      return;
    }
    if (local && event.paths.some(path => path.target)) {
      ui.hit();
    }
    const first = event.paths[0];
    if (event.weapon === 'alleyShotgun') {
      pelletEffects.flash(muzzle, event.paths);
    } else if (first) {
      drawTrace(muzzle, shotPoint.fromArray(first.point));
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
        shotDirection.subVectors(shotPoint, muzzle).normalize();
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
    pelletEffects.update(dt);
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
        rifle.resetAction();
        rifle.setVisible(false);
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

  function publishFood(samples, force = false) {
    if (!onFoodPickups) return;
    const signature = JSON.stringify(samples);
    if (force || signature !== publishedFood) {
      publishedFood = signature;
      onFoodPickups(samples);
    }
  }

  function collectFood(key) {
    buffs.grant(key, now);
    if (key === 'bottomlessMagazine') {
      loadout.primary.reloadAt = 0;
      if (loadout.shotgun) loadout.shotgun.reloadAt = 0;
      if (!loadout.bazookaEquipped) rifle.cancelReload();
    }
  }

  function reset() {
    loadout.primary = weaponSlot('carbine');
    loadout.bazooka = weaponSlot('bazooka');
    loadout.shotgun = null;
    selectFieldWeapon(loadout, 'primary');
    syncSoloViewmodel();
    rifle.resetAction();
    health = 100;
    rifle.setVisible(audible);
    respawnTime = 0;
    kills = 0;
    bonusPoints = 0;
    buffs.clearActive();
    jackpotGlints.clear();
    ui.clearJackpot();
    ui.clearShotgunCollected();
    shooting = false;
    cooldown = now = hudTime = 0;
    food.reset(now);
    publishFood(network ? network.state?.foodPickups ?? [] : food.snapshot(), true);
    trace.visible = false;
    pelletEffects.reset();
    blood.reset();
    grenades.reset();
    clearRockets();
    flight.startRound(birds, now);
    for (const bird of birds) {
      bird.root.visible = bird.state !== 'down' && visible(bird);
    }
    flock.draw(birds, camera);
    updatePickup();
    stats();
  }

  reset();
  onWeaponVisual?.({
    scene: rifle.scene,
    camera: rifle.camera,
    giveWeapons() {
      loadout.shotgun ??= weaponSlot('alleyShotgun');
      kills = bazookaUnlock;
      stats();
    },
    readWeapon() {
      const { weapon, ammo, reloadAt } = activeWeaponSlot(loadout);
      return { weapon, ammo, reloading: reloadAt > now, rockets: rockets.size };
    },
  });
  return {
    reset,
    reload,
    collectShotgun() {
      if (!pickupInReach()) return false;
      if (network) {
        network.pickupShotgun(camera.rotation.y, camera.rotation.x);
      } else {
        grantAlleyShotgun(loadout);
        syncSoloViewmodel();
        confirmPickup();
        updatePickup();
        stats();
      }
      return true;
    },
    selectFieldWeapon(slot) {
      if (network) {
        if (network.state?.phase === 'live' && network.self?.health) network.selectFieldWeapon(slot);
        return;
      }
      const previous = activeWeaponSlot(loadout);
      if (health > 0 && selectFieldWeapon(loadout, slot) && activeWeaponSlot(loadout) !== previous) {
        syncSoloViewmodel();
        stats();
      }
    },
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
      loadout.bazookaEquipped = !loadout.bazookaEquipped;
      syncSoloViewmodel();
      stats();
    },
    get alive() { return network ? Boolean(network.self?.health) : health > 0; },
    get fleetFeet() { return buffRemaining('fleetFeet') > 0; },
    setMatch(client) {
      const disconnected = network && !client;
      network = client;
      if (disconnected) {
        buffs.clearActive();
        food.reset(now);
      }
      publishFood(client ? client.state?.foodPickups ?? [] : food.snapshot(), true);
      onlineBirds = [];
      onlineAlive = 0;
      onlineReloading = undefined;
      avatars.clear();
      jackpotGlints.clear();
      shooting = false;
      cooldown = 0;
      trace.visible = false;
      pelletEffects.reset();
      blood.reset();
      grenades.reset();
      clearRockets();
      ui.clearJackpot();
      ui.clearShotgunCollected();
      rifle.setWeapon(client?.self?.weapon || 'carbine');
      flock.draw([], camera);
      updatePickup();
    },
    receiveMatch(state, resetWorld) {
      publishFood(state.foodPickups ?? [], resetWorld);
      if (resetWorld) {
        jackpotGlints.clear();
        onlineBirds = [];
        onlineAlive = 0;
        grenades.reset();
        clearRockets();
        ui.clearJackpot();
        ui.clearShotgunCollected();
        pelletEffects.reset();
        rifle.resetAction();
        cooldown = 0;
        onlineReloading = undefined;
      }
      grenades.receive(state.grenades ?? []);
      rocketEffects.receive(state.rockets ?? []);
      const self = network.self;
      avatars.receive(state.players, network.identity.id);
      rifle.setWeapon(self.weapon);
      if (!self.reload || bottomlessFor(self.weapon)) {
        rifle.cancelReload();
      } else if (self.reload && self.weapon !== onlineReloading) {
        rifle.reload(self.reloadRemaining);
      }
      onlineReloading = self.reload ? self.weapon : undefined;
      rifle.setVisible(audible && Boolean(self.health));
      if (!self.health || !network.canFire) {
        shooting = false;
      }
      stats();
      updatePickup();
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
        jackpotGlints.clear();
        shooting = false;
      }
    },
    refreshTargets() { stats(); },
    update(dt, movement, feetY, grounded = true) {
      now += dt;
      cooldown = Math.max(0, cooldown - dt);
      updatePickup();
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
        if (audible) jackpotGlints.update(onlineBirds, feetY, now);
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
          loadout.primary = weaponSlot('carbine');
          loadout.bazooka = weaponSlot('bazooka');
          if (loadout.shotgun) loadout.shotgun = weaponSlot('alleyShotgun');
          rifle.setVisible(audible);
          grenades.reset();
          clearRockets();
          onRespawn?.();
          stats();
        }
      }
      grenades.update(dt);
      const hasReload = activeWeaponSlot(loadout).reloadAt > 0;
      for (const slot of [loadout.primary, loadout.bazooka, loadout.shotgun]) {
        completeWeaponReload(slot, now);
      }
      if (hasReload && !activeWeaponSlot(loadout).reloadAt) stats();
      const foodRespawned = food.respawn(now);
      foodFeet.copy(camera.position);
      foodFeet.y = feetY ?? camera.position.y - eyeHeight;
      const foodClaimed = audible && health > 0 && food.claim(foodFeet, grounded, now, collectFood);
      if (foodRespawned || foodClaimed) publishFood(food.snapshot());
      if (foodClaimed) stats();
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
      if (audible) jackpotGlints.update(birds, feetY, now);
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
