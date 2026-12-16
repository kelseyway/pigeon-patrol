import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { installGalleryRoof, isGalleryRoof } from './gallery-roof.js';
import { collisionMesh, doorLeaves, eyeHeight, stepDoors, WalkingBody } from './physics.js';
import { createFirstPersonLegs } from './first-person-legs.js';
import { applyProbeProjection, createLocalFixtures, setupFixtureLights } from './fixture-lights.js';
import { applyFloorLighting, loadFloorLighting } from './floor-lighting.js';
import { floorVisibility } from './floor-visibility.js';
import { createFootstepSurface } from './footstep-surface.js';
import { createFoodPickupVisuals } from './food-pickup-visuals.js';
import { createFurnitureDestruction, destructionHullId } from './furniture-destruction.js';
import { createFootstepSound, prepareGameAudio } from './game-audio.js';
import { createMatchClient, createMatchMenu } from './match-client.js';
import { movementPace } from './match-rules.js';
import { loadDisplayGrade, officeRendering } from './office-rendering.js';
import { createPigeonGame } from './pigeon-game.js';
import { applyRoomLighting, loadRoomLighting } from './room-lighting.js';
import { breakableId, createRoomPhysics } from './room-physics.js';
import { createGpuTimer, createRenderBudget } from './render-budget.js';
import { maskReflectiveSurfaces } from './screen-reflections.js';
import { createShooterUI } from './shooter-ui.js';
import { loadBakedSurfaceLighting } from './surface-lighting.js';
import { createWalkingGait } from './walking-gait.js';

const $ = (id) => document.getElementById(id);
const visualMode = location.hostname === '127.0.0.1' ? new URLSearchParams(location.search).get('visual') : null;
const manualFrames = visualMode === 'legs' || visualMode === 'hands';
const menu = $('menu');
const status = $('status');
const keys = new Set();
const moveCodes = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);
const scene = new THREE.Scene();
const officeBackdrop = new THREE.Color(0x252321);
const terraceBackdrop = new THREE.Color(0x82a4b2);
scene.background = officeBackdrop;
const camera = new THREE.PerspectiveCamera(61, 1, 0.043, 84);
const sprintPace = movementPace(true);
camera.rotation.order = 'YXZ';
const ray = new THREE.Raycaster();
const viewCenter = new THREE.Vector2();
const renderBudget = createRenderBudget();
const playerLegs = createFirstPersonLegs();
const playFootstep = createFootstepSound();
const gait = createWalkingGait((foot, sprint) => playFootstep(foot, sprint, footstepSurface(physics.feet)));
scene.add(playerLegs.root);

let renderer;
let rendering;
let gpuTimer;
let capture;
let updateVisibility;
let updateFixtureLights;
let updateLocalFixtures;
let setSurfaceLighting;
const guest = !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const graphics = localStorage.getItem('office-graphics');
let highQuality = graphics ? graphics === 'high' : !guest;
let highQualitySupported;
let sizeScale;
let physics;
let roomPhysics;
let footstepSurface;
let metadata;
let doors = [];
let soloDoors;
let match;
let matchMenu;
let matchEpoch;
let matchSpawn;
let destinations = {};
let playing = false;
let game;
let foodVisuals;
let mouseLocked = false;
let movementStarted = false;
let interaction;
let yaw = 0;
let pitch = 0;
let displayY = 0;
let previousFrame = 0;
let nextHud = 0;
let lastSceneDraw = 0;
let effectsScale = 1;
let dragStart;

function scenePoint([x, y, z]) {
  return new THREE.Vector3(x, z, -y);
}

function showError(error) {
  console.error(error);
  $('load-state').hidden = true;
  $('error').hidden = false;
  $('error').textContent = error.message || 'The office could not load. Restart the walkthrough from its launcher.';
}

async function manifest() {
  const response = await fetch('../scene-index.json', { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error('The scene index is missing. Keep the walkthrough inside the office folder.');
  }
  return response.json();
}

function progress(event) {
  if (!event.lengthComputable || event.total === 0) {
    return;
  }
  const percent = Math.min(100, Math.round(100 * event.loaded / event.total));
  $('progress').setAttribute('aria-valuenow', String(percent));
  $('progress').firstElementChild.style.width = percent + '%';
  status.textContent = percent >= 100 ? 'Preparing geometry and textures…' : 'Loading scene · ' + percent + '%';
}

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  rendering?.resize();
  game?.resize(renderer.domElement.height);
}

function updateCamera() {
  scene.background = isGalleryRoof(physics.feet) ? terraceBackdrop : officeBackdrop;
  camera.position.set(physics.feet.x, displayY + eyeHeight, physics.feet.z);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  camera.updateMatrixWorld(true);
  playerLegs.root.position.copy(physics.feet);
  playerLegs.root.rotation.y = yaw;
  updateVisibility(physics.feet);
}

function resetGait() {
  gait.reset();
  playerLegs.reset();
}

function useDestination(key) {
  const { point, toward } = destinations[key];
  physics.place(point.x, point.y, point.z);
  resetGait();
  yaw = Math.atan2(point.x - toward.x, point.z - toward.z);
  pitch = -0.04;
  displayY = physics.feet.y;
  updateCamera();
  roomPhysics.update(0, physics.feet);
  updateLights();
  updateLocation();
  game?.refreshTargets();
  renderScene();
}

function renderScene() {
  playerLegs.root.visible = playing && game.alive;
  rendering.draw(highQuality);
  if (playing) {
    game.renderWeapon(renderer);
  }
}

function setupLights() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.03).texture;
  scene.environmentIntensity = 0.28;
  room.dispose();
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xfff3e7, 0x75685a, 0.12));
  scene.add(new THREE.AmbientLight(0xc9d3e3, 0.022));
  updateLocalFixtures = createLocalFixtures(scene, metadata);
}

function updateLights() {
  updateFixtureLights(physics.feet);
  updateLocalFixtures(physics.feet, camera, physics.mesh, highQuality, doors, roomPhysics.revision);
}

function prepareMaterials(model) {
  const anisotropy = Math.min(guest && !highQuality ? 2 : 8, renderer.capabilities.getMaxAnisotropy());
  const materials = new Set();
  model.traverse((object) => {
    if (object.isMesh) {
      const meshMaterials = Array.isArray(object.material) ? object.material : [object.material];
      object.castShadow = meshMaterials.every((material) => !material.transparent
        && (material.emissiveIntensity ?? 0) < 2);
      object.receiveShadow = true;
      for (const material of meshMaterials) {
        materials.add(material);
      }
    }
  });
  for (const material of materials) {
    for (const texture of [material.map, material.normalMap, material.roughnessMap, material.aoMap]) {
      if (texture && texture.anisotropy < anisotropy) {
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
      }
    }
    applyProbeProjection(material);
  }
  return materials;
}

function freezeStaticTransforms(object, moving) {
  if (moving.has(object)) {
    return;
  }
  object.matrixAutoUpdate = false;
  object.matrixWorldAutoUpdate = false;
  for (const child of object.children) {
    freezeStaticTransforms(child, moving);
  }
}

function updateLocation() {
  const { x, y, z } = physics.feet;
  if (isGalleryRoof(physics.feet)) {
    $('floor').textContent = 'Upper floor';
    $('location').textContent = 'Roof terrace';
    return;
  }
  const onStair = physics.grounded && y > 0.26 && y < metadata.levels[1].elevation_m - 0.12;
  const floor = y > 2.6 ? 2 : 1;
  $('floor').textContent = onStair ? 'Between floors' : floor === 1 ? 'Ground floor' : 'Upper floor';
  const here = metadata.room_layout.find((room) => {
    if (room.floor !== floor) {
      return false;
    }
    const [xMin, xMax, yMin, yMax] = room.bounds_blender_xy_m;
    return x > xMin && x < xMax && -z > yMin && -z < yMax;
  });

  const label = here?.name?.replace(/^L\d+ \/ /, '').replace(/^L\d+-OFF.*$/, 'Private office');
  $('location').textContent = onStair ? 'Curved stair' : label || 'Corridor';
}

function updateInteraction() {
  ray.setFromCamera(viewCenter, camera);
  ray.near = 0;
  ray.far = 2.25;
  ray.firstHitOnly = true;
  interaction = roomPhysics.doorAt(ray.intersectObject(physics.mesh, false)[0]);
  $('door-prompt').hidden = interaction === undefined;
  if (interaction) {
    $('door-action').textContent = interaction.open ? 'Close door' : 'Open door';
  }
}

function resolutionCeiling() {
  if (guest && !highQuality) {
    return Math.min(devicePixelRatio, 1, Math.sqrt(1_440_000 / (window.innerWidth * window.innerHeight)));
  }
  return Math.min(devicePixelRatio, highQuality ? 1.25 : 1);
}

function adaptResolution(time, interval, sample) {
  const ceiling = resolutionCeiling();
  const quality = renderBudget.update(time, interval, sample, sizeScale, effectsScale, highQuality, ceiling);
  if (!quality) {
    return;
  }
  if (quality.scale !== sizeScale) {
    sizeScale = quality.scale;
    renderer.setPixelRatio(sizeScale);
    resize();
  }
  if (quality.effects !== effectsScale) {
    effectsScale = quality.effects;
    rendering.setEffectsScale(effectsScale);
  }
}

function draw(time) {
  const interval = previousFrame > 0 ? (time - previousFrame) / 1000 : 0;
  const fixedFrame = manualFrames || capture?.fixed;
  const seconds = fixedFrame ? 1 / 60 : Math.min(interval, 0.065);
  previousFrame = time;
  if (!playing) {
    return;
  }
  const sample = gpuTimer?.read();
  capture?.begin(sample);
  const moving = game.alive && (!match.identity || (match.canMove && !matchMenu.shopOpen));
  const side = moving ? Number(keys.has('KeyD')) - Number(keys.has('KeyA')) : 0;
  const forward = moving ? Number(keys.has('KeyW') || keys.has('ArrowUp'))
    - Number(keys.has('KeyS') || keys.has('ArrowDown')) : 0;
  if (!matchMenu.shopOpen) {
    yaw += (Number(keys.has('ArrowLeft')) - Number(keys.has('ArrowRight'))) * 1.8 * seconds;
  }
  if (!fixedFrame && Number.isFinite(lastSceneDraw) && document.visibilityState === 'visible') {
    adaptResolution(time, interval, sample);
  }
  lastSceneDraw = time;
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const pace = movementPace(sprint, game.fleetFeet);
  if (!matchMenu.shopOpen) {
    match.input(side, forward, sprint, yaw, pitch);
  }
  const { x, z } = physics.feet;
  const wasGrounded = physics.grounded;
  if (side || forward) {
    const stride = pace * seconds / (side && forward ? Math.SQRT2 : 1);
    physics.walk((Math.cos(yaw) * side - Math.sin(yaw) * forward) * stride,
      (-Math.sin(yaw) * side - Math.cos(yaw) * forward) * stride, pace);
  }
  physics.update(seconds);
  displayY = physics.grounded ? THREE.MathUtils.damp(displayY, physics.feet.y, 15, seconds) : physics.feet.y;
  if (!match.identity) {
    stepDoors(doors, physics.feet, seconds);
  }
  updateCamera();
  // Only movement resolved by the local walking body can advance the gait.
  const onFoot = wasGrounded && physics.grounded;
  const dx = onFoot ? physics.feet.x - x : 0;
  const dz = onFoot ? physics.feet.z - z : 0;
  gait.advance(Math.hypot(dx, dz), sprint);
  playerLegs.update(seconds, gait.phase, dx, dz, pace, sprint);
  roomPhysics.update(seconds, physics.feet);
  game.update(seconds, Math.min(1, Math.abs(side) + Math.abs(forward)) * pace / sprintPace,
    physics.feet.y, physics.grounded);
  foodVisuals.update(seconds);
  capture?.simulationDone();
  if (time >= nextHud) {
    nextHud = time + 150;
    updateLights();
    updateLocation();
    updateInteraction();
  }
  capture?.renderingStart();
  gpuTimer?.begin();
  try {
    renderScene();
  } finally {
    gpuTimer?.end();
  }
  if (capture?.end(interval, effectsScale)) renderer.setAnimationLoop(null);
}

function captureDiagnostics() {
  updateLocation();
  const xyz = position => position.toArray().map(value => value.toFixed(3)).join(', ');
  const yawDegrees = THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(yaw) + 180, 360) - 180;
  const pitchDegrees = THREE.MathUtils.radToDeg(pitch);
  const facing = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  $('diagnostics-text').value = [
    `Pigeon Patrol · ${match.identity ? 'Multiplayer' : 'Solo'} · ${$('floor').textContent} · ${$('location').textContent}`,
    `Player feet XYZ (world metres, Y up): ${xyz(physics.feet)}`,
    `Camera XYZ (world metres): ${xyz(camera.position)}`,
    `Yaw ${yawDegrees.toFixed(2)}°, pitch ${pitchDegrees.toFixed(2)}° (yaw 0 faces −Z)`,
    `Facing XYZ (unit vector): ${xyz(facing)}`,
  ].join('\n');
  $('diagnostics-status').textContent = '';
  $('pose-diagnostics').hidden = false;
}

async function copyDiagnostics() {
  const field = $('diagnostics-text');
  let copied = false;
  try {
    await navigator.clipboard.writeText(field.value);
    copied = true;
  } catch {
    field.focus();
    field.select();
    try { copied = document.execCommand('copy'); } catch { /* Keep the snapshot selected. */ }
  }
  $('diagnostics-status').textContent = copied ? 'Copied.' : 'Text selected. Press ⌘C or Ctrl+C to copy.';
}

function pause() {
  if (!playing) {
    return;
  }
  captureDiagnostics();
  playing = false;
  gpuTimer?.reset();
  renderBudget.reset();
  mouseLocked = false;
  keys.clear();
  resetGait();
  dragStart = undefined;
  if (document.pointerLockElement) {
    document.exitPointerLock();
  }
  match.input(0, 0, false, yaw, pitch, false, true);
  matchMenu.shop(false);
  matchMenu.show(false);
  menu.hidden = false;
  $('hud').hidden = true;
  game.show(false);
}

function start() {
  if (!physics) {
    return;
  }
  prepareGameAudio();
  playing = true;
  lastSceneDraw = -Infinity;
  movementStarted = true;
  menu.hidden = true;
  $('hud').hidden = false;
  game.show(true);
  matchMenu.show(true);
  $('restart-round').hidden = Boolean(match.identity);
  $('start').textContent = match.identity ? 'Resume match' : 'Resume office';
  lockPointer();
}

function lockPointer() {
  try {
    const request = renderer.domElement.requestPointerLock?.();
    request?.catch(() => {});
  } catch {
    // Drag-to-look remains available when the browser declines pointer lock.
  }
}

function restartRound() {
  roomPhysics.reset();
  useDestination('lower');
  game.reset();
  start();
}

function look(dx, dy) {
  yaw -= dx * 0.00235;
  pitch = THREE.MathUtils.clamp(pitch - dy * 0.00235, -1.47, 1.47);
}

function setDoorAngle(door, angle) {
  if (door.angle !== angle) {
    door.angle = door.target = angle;
    door.open = Math.abs(angle - door.closed) > .04;
    door.object.rotation.set(0, angle, 0);
    door.object.updateMatrixWorld(true);
  }
}

function receiveMatchState(state) {
  const resetWorld = state.epoch !== matchEpoch;
  if (resetWorld) {
    matchEpoch = state.epoch;
    roomPhysics.reset();
  }
  for (const [index, angle] of state.doors.entries()) {
    if (doors[index]) {
      setDoorAngle(doors[index], angle);
    }
  }
  roomPhysics.applyNetworkState(state.office);
  const player = match.self;
  const [x, y, z] = player.p;
  const respawned = matchSpawn !== player.spawn;
  if (respawned) {
    matchSpawn = player.spawn;
    yaw = player.yaw;
    pitch = player.pitch;
    resetGait();
  }
  const error = (physics.feet.x - x) ** 2 + (physics.feet.y - y) ** 2 + (physics.feet.z - z) ** 2;
  if (respawned || error > .36 ** 2) {
    physics.place(x, y, z);
    displayY = physics.feet.y;
    updateCamera();
  }
  game.receiveMatch(state, resetWorld);
  matchMenu.update(state, player);
}

function connectMultiplayer() {
  function leave(message) {
    if (matchEpoch === undefined) {
      matchMenu.status(message);
      return;
    }
    pause();
    match.disconnect();
    matchEpoch = matchSpawn = undefined;
    matchMenu.disconnected(message);
    roomPhysics.setNetworkMode(false);
    roomPhysics.reset();
    doors.forEach((door, index) => setDoorAngle(door, soloDoors[index]));
    game.setMatch();
    game.reset();
    useDestination('lower');
  }

  soloDoors = doors.map(door => door.angle);
  match = createMatchClient({
    join(identity, state) {
      roomPhysics.setNetworkMode(true);
      game.setMatch(match);
      matchMenu.connected(identity);
      receiveMatchState(state);
      $('start').textContent = 'Enter match';
    },
    state: receiveMatchState,
    birds: game.receiveBirds,
    event(event) {
      if (event.type === 'feed') {
        matchMenu.feed(event.attacker, event.target);
      }
      game.receiveMatchEvent(event);
    },
    status: value => matchMenu.status(value),
    close: leave,
  });
  matchMenu = createMatchMenu(request => match.connect(request), () => leave('Left the room.'),
    weapon => match.buy(weapon), () => {
      matchMenu.shop(false);
      lockPointer();
    });
}

function connectControls() {
  const canvas = renderer.domElement;
  $('copy-diagnostics').addEventListener('click', copyDiagnostics);
  $('start').addEventListener('click', start);
  $('restart-round').addEventListener('click', restartRound);
  for (const key of ['lower', 'team', 'boardroom', 'stairs', 'upper']) {
    $('jump-' + key).addEventListener('click', () => {
      useDestination(key);
      start();
    });
  }
  window.addEventListener('resize', () => {
    sizeScale = Math.min(sizeScale, resolutionCeiling());
    renderer.setPixelRatio(sizeScale);
    resize();
    renderScene();
  });
  const quality = $('quality');
  quality.options[0].disabled = !highQualitySupported;
  quality.value = highQuality ? 'high' : 'balanced';
  quality.addEventListener('change', () => {
    highQuality = quality.value === 'high';
    setSurfaceLighting?.(highQuality);
    localStorage.setItem('office-graphics', quality.value);
    sizeScale = resolutionCeiling();
    gpuTimer?.reset();
    renderBudget.reset();
    effectsScale = 1;
    rendering.setEffectsScale(effectsScale);
    renderer.setPixelRatio(sizeScale);
    renderer.shadowMap.enabled = highQuality;
    resize();
    updateLights();
    renderScene();
  });
  window.addEventListener('blur', () => {
    keys.clear();
    game.setShooting(false);
    if (!document.hasFocus() && movementStarted) {
      pause();
    }
  });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked && mouseLocked && !matchMenu.shopOpen) {
      pause();
    }
    mouseLocked = locked;
  });
  document.addEventListener('mousemove', (event) => {
    if (playing && mouseLocked && !matchMenu.shopOpen) {
      look(event.movementX, event.movementY);
    }
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (!playing || event.button !== 0) {
      return;
    }
    if (mouseLocked) {
      updateCamera();
      game.setShooting(true);
    } else {
      canvas.setPointerCapture(event.pointerId);
      dragStart = { x: event.clientX, y: event.clientY, dragged: false };
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (playing && !mouseLocked && dragStart) {
      const x = event.clientX - dragStart.x;
      const y = event.clientY - dragStart.y;
      look(x, y);
      dragStart = { x: event.clientX, y: event.clientY, dragged: dragStart.dragged || x !== 0 || y !== 0 };
    }
  });
  window.addEventListener('pointerup', (event) => {
    if (event.button !== 0) {
      return;
    }
    if (playing && !mouseLocked && dragStart && !dragStart.dragged) {
      updateCamera();
      game.setShooting(true);
    }
    game.setShooting(false);
    dragStart = undefined;
  });
  canvas.addEventListener('pointercancel', () => game.setShooting(false));
  canvas.addEventListener('lostpointercapture', () => { dragStart = undefined; });
  window.addEventListener('keydown', (event) => {
    if (!playing || event.metaKey || event.altKey || event.ctrlKey) {
      return;
    }
    if (match.identity && event.code === 'KeyB') {
      event.preventDefault();
      if (!event.repeat) {
        if (matchMenu.shopOpen) {
          matchMenu.shop(false);
          lockPointer();
        } else if (matchMenu.shop(true)) {
          keys.clear();
          game.setShooting(false);
          match.input(0, 0, false, yaw, pitch, false, true);
          if (document.pointerLockElement) {
            document.exitPointerLock();
          }
        }
      }
      return;
    }
    if (event.code === 'Tab') {
      event.preventDefault();
      pause();
      $('copy-diagnostics').focus();
      return;
    }
    if (matchMenu.shopOpen) {
      if (event.code === 'Escape') {
        matchMenu.shop(false);
      }
      return;
    }
    if (event.code === 'Escape') {
      event.preventDefault();
      pause();
    } else if (event.code === 'KeyR' && !event.repeat) {
      game.reload();
    } else if (event.code === 'KeyQ' && !event.repeat) {
      event.preventDefault();
      game.swapWeapon();
    } else if (event.code === 'KeyF' && !event.repeat) {
      event.preventDefault();
      updateCamera();
      game.collectShotgun();
    } else if ((event.code === 'Digit1' || event.code === 'Digit2') && !event.repeat) {
      event.preventDefault();
      game.selectFieldWeapon(event.code === 'Digit1' ? 'primary' : 'shotgun');
    } else if (event.code === 'KeyG' && !event.repeat) {
      event.preventDefault();
      updateCamera();
      game.throwGrenade();
    } else if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat && game.alive && (!match.identity || match.canMove)) {
        physics.jump();
        match.input(Number(keys.has('KeyD')) - Number(keys.has('KeyA')),
          Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown')),
          keys.has('ShiftLeft') || keys.has('ShiftRight'), yaw, pitch, true);
      }
    } else if (event.code === 'KeyE' && !event.repeat) {
      updateInteraction();
      if (match.identity) {
        match.door(yaw, pitch);
      } else if (interaction) {
        interaction.open = !interaction.open;
        interaction.target = interaction.open ? interaction.closed + interaction.swing : interaction.closed;
        $('door-action').textContent = interaction.open ? 'Close door' : 'Open door';
      }
    } else if (moveCodes.has(event.code)) {
      event.preventDefault();
      keys.add(event.code);
    }
  });
  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
  });
}

async function init() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch {
    throw new Error('A WebGL 2 desktop browser is needed to walk around the office. Try the local walkthrough in Chrome.');
  }
  gpuTimer = createGpuTimer(renderer.getContext());
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    gpuTimer = createGpuTimer(renderer.getContext());
    renderBudget.reset();
    roomPhysics?.restoreGpu();
  });
  highQualitySupported = renderer.extensions.has('EXT_color_buffer_float');
  highQuality &&= highQualitySupported;
  sizeScale = resolutionCeiling();
  renderer.setPixelRatio(sizeScale);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = highQuality;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute('aria-label', 'Interactive office scene');
  $('view').prepend(renderer.domElement);
  rendering = officeRendering(renderer, scene, camera);
  resize();

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const compact = guest && !highQuality;
  const modelRequest = compact
    ? loader.loadAsync('../office-browser.glb?quality=balanced', progress)
      .catch(() => loader.loadAsync('../office-browser.glb', progress))
    : loader.loadAsync('../office-browser.glb', progress);
  const layoutRequest = manifest();
  const floorLightRequest = layoutRequest.then(loadFloorLighting).catch((error) => {
    console.warn('The baked floor lighting is unavailable.', error);
    return null;
  });
  const [model, solid, layout, floorLight, displayGrade, roomLight] = await Promise.all([
    modelRequest.catch(() => loader.loadAsync('../office.glb', progress)),
    loader.loadAsync('../office-collision.glb'),
    layoutRequest,
    floorLightRequest,
    highQualitySupported ? loadDisplayGrade().catch(() => null) : null,
    loadRoomLighting(),
  ]);
  metadata = layout;
  status.textContent = 'Preparing the walkthrough…';
  const materials = prepareMaterials(model.scene);
  rendering.setDisplayGrade(displayGrade);
  if (floorLight) {
    applyFloorLighting(materials, floorLight);
  }
  applyRoomLighting(materials, roomLight, metadata.levels[1].elevation_m);
  setSurfaceLighting = await loadBakedSurfaceLighting(model.scene, metadata).catch(() => null);
  setSurfaceLighting?.(highQuality);
  maskReflectiveSurfaces(materials, metadata.levels[1].elevation_m);
  installGalleryRoof(model.scene, solid.scene, { render: true });
  scene.add(model.scene);
  doors = doorLeaves(model.scene);
  const paneHulls = new Map();
  const furnitureHulls = new Map();
  const removableHulls = new Set();
  solid.scene.traverse((object) => {
    const id = breakableId(object);
    if (object.isMesh && id) {
      paneHulls.set(id, object);
      removableHulls.add(object);
    }
    const furnitureId = destructionHullId(object);
    if (object.isMesh && furnitureId) {
      if (!furnitureHulls.has(furnitureId)) {
        furnitureHulls.set(furnitureId, []);
      }
      furnitureHulls.get(furnitureId).push(object);
      removableHulls.add(object);
    }
  });
  const collider = collisionMesh(solid.scene, removableHulls);
  const destruction = createFurnitureDestruction(scene, model.scene, metadata, furnitureHulls);
  destruction.bindCollider(collider);
  roomPhysics = await createRoomPhysics(scene, model.scene, collider, paneHulls, metadata.levels[1].elevation_m,
    doors, destruction, metadata);
  physics = new WalkingBody(collider, doors, roomPhysics);
  footstepSurface = createFootstepSurface(model.scene, metadata.levels);

  const lobby = model.scene.getObjectByName('SPAWN_L1_Lobby')?.getWorldPosition(new THREE.Vector3());
  const lower = lobby ?? model.scene.getObjectByName('SPAWN_L1_Corridor')?.getWorldPosition(new THREE.Vector3())
    ?? scenePoint([-1.16, -12.05, 0]);
  const upper = model.scene.getObjectByName('SPAWN_L2_Cafe')?.getWorldPosition(new THREE.Vector3())
    ?? scenePoint([-8.35, 19.89, metadata.levels[1].elevation_m]);
  const team = model.scene.getObjectByName('SPAWN_L1_Team')?.getWorldPosition(new THREE.Vector3())
    ?? scenePoint([0.43, -11.48, 0]);
  const steps = metadata.routes.stair_bottom_to_top_blender_xyz_m;
  const stairMiddle = scenePoint(steps[Math.floor(steps.length / 2)]);
  updateVisibility = floorVisibility(model.scene, stairMiddle, metadata.levels[1].elevation_m);
  const movingNodes = new Set(doors.map(door => door.object));
  model.scene.traverse((object) => {
    if (object.userData.asset === 'Breakable pane' && object.userData.prop_id) {
      movingNodes.add(object);
    }
  });
  freezeStaticTransforms(model.scene, movingNodes);
  const stairApproach = metadata.routes.level_1_stair_approach_blender_xyz_m.at(-2);
  const [teamWest, teamEast] = metadata.room_layout.find((room) =>
    room.floor === 1 && room.name === 'Team office').bounds_blender_xy_m;
  const [boardroomWest, boardroomEast, boardroomSouth, boardroomNorth] = metadata.room_layout.find((room) =>
    room.floor === 1 && room.name === 'Boardroom A').bounds_blender_xy_m;
  const boardroomEntry = metadata.routes.level_1_team_to_boardroom_blender_xyz_m.at(-1);
  destinations = {
    lower: { point: lower, toward: lobby ? scenePoint(steps[0]) : scenePoint([-1.16, 7.6, 0]) },
    team: { point: team, toward: new THREE.Vector3((teamWest + teamEast) / 2, team.y, team.z) },
    boardroom: {
      point: scenePoint(boardroomEntry),
      toward: scenePoint([(boardroomWest + boardroomEast) / 2, (boardroomSouth + boardroomNorth) / 2, 0]),
    },
    upper: { point: upper, toward: scenePoint([6.34, 18.78, upper.y]) },
    stairs: { point: scenePoint(stairApproach), toward: scenePoint(steps[1]) },
  };
  setupLights();
  const galleryTexture = roomLight.find((surface) => surface.file === 'lift-gallery-wall')?.texture;
  updateFixtureLights = setupFixtureLights(renderer, scene, metadata, galleryTexture);
  await updateFixtureLights.ready;
  useDestination('lower');
  const shooterUI = createShooterUI();
  foodVisuals = createFoodPickupVisuals(scene);
  let weaponVisual;
  game = createPigeonGame({
    scene, camera, collider, metadata, doors, ui: shooterUI, roomPhysics,
    onRespawn: () => useDestination('lower'),
    onFoodPickups: foodVisuals.sync,
    onWeaponVisual: visualMode === 'hands' ? visual => { weaponVisual = visual; } : undefined,
  });
  game.resize(renderer.domElement.height);
  await roomPhysics.prepareRendering(async (objects) => {
    for (const quality of highQualitySupported && !compact ? [false, true] : [false]) {
      updateLocalFixtures(physics.feet, camera, physics.mesh, quality, doors, roomPhysics.revision);
      await rendering.compileProps(objects, quality);
    }
    updateLights();
  });
  connectMultiplayer();
  connectControls();
  $('load-state').hidden = true;
  $('menu-actions').hidden = false;
  menu.classList.remove('loading');
  const scenario = new URLSearchParams(location.search).get('benchmark');
  if (location.hostname === '127.0.0.1' && ['office', 'stairs', 'destruction', 'adaptive'].includes(scenario)) {
    const { createCapture } = await import('./performance-capture.js');
    const banquette = metadata.destructible_furniture.find(item => item.id === 17);
    const [min, max] = banquette.bounds_blender_xyz_m.map(scenePoint);
    const origin = min.lerp(max, 0.5);
    capture = createCapture({ renderer, gpuTimer, scenario, route: steps.map(scenePoint), body: physics,
      aim(a, b) { yaw = Math.atan2(a.x - b.x, a.z - b.z); },
      blast() { roomPhysics.explode(origin, 3, 12345); },
      destroyed() { return destruction.isDestroyed(banquette.id); },
    });
    window.officePerformanceReady = true;
  }
  if (visualMode === 'legs') {
    const { createLegsVisual } = await import('./legs-visual.js');
    window.officeLegsVisual = createLegsVisual({ draw, renderScene, renderer, camera, root: playerLegs.root, physics,
      getPose: () => ({ walkingPhase: gait.phase, grounded: physics.grounded, playing }) });
  } else if (weaponVisual) {
    const { createHandsVisual } = await import('./hands-visual.js');
    window.officeHandsVisual = createHandsVisual({ draw, renderScene, renderer, ...weaponVisual });
  } else {
    renderer.setAnimationLoop(draw);
  }
}

init().catch(showError);
