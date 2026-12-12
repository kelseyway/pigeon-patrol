import {
  Box3, FrontSide, Group, Matrix4, Object3D, Quaternion, Ray, Vector3,
} from 'three';
import Rapier from './vendor/rapier.mjs';
import { createPropRendering } from './prop-rendering.js';

const profiles = {
  desk: [42, 0.71, 0.08], counter: [135, 0.76, 0.06], table: [36, 0.68, 0.08], chair: [9, 0.53, 0.11],
  plant: [1.8, 0.67, 0.09], monitor: [5.6, 0.61, 0.12], electronics: [1.2, 0.63, 0.18],
  equipment: [7, 0.66, 0.11], metal: [0.62, 0.49, 0.19], plastic: [0.27, 0.56, 0.18],
  paper: [0.035, 0.69, 0.04], book: [0.44, 0.61, 0.09], bottle: [0.38, 0.54, 0.21],
  cup: [0.32, 0.54, 0.18], fabric: [0.60, 0.82, 0.06],
};
const up = new Vector3(0, 1, 0);
const step = 1 / 60;
const maxSubsteps = 3;
const cellSize = 2;
const directions = [];
for (const x of [-1, 0, 1]) {
  for (const y of [-1, 0, 1]) {
    for (const z of [-1, 0, 1]) {
      if (x || y || z) {
        directions.push(new Vector3(x, y, z));
      }
    }
  }
}
const scenePoint = ([x, y, z]) => new Vector3(x, z, -y);

function triangleCollider(world, mesh, body, material = {}) {
  const { attributes, index } = mesh.geometry;
  const positions = new Float32Array(attributes.position.count * 3);
  const point = new Vector3();
  for (let i = 0; i < attributes.position.count; i++) {
    point.fromBufferAttribute(attributes.position, i);
    if (!body) {
      point.applyMatrix4(mesh.matrixWorld);
    }
    point.toArray(positions, i * 3);
  }
  const indices = index ? Uint32Array.from(index.array) : Uint32Array.from(
    { length: attributes.position.count }, (_, i) => i);
  const desc = Rapier.ColliderDesc.trimesh(positions, indices, Rapier.TriMeshFlags.FIX_INTERNAL_EDGES)
    .setFriction(material.friction ?? 0.6).setRestitution(material.restitution ?? 0.08);
  return world.createCollider(desc, body);
}

export async function createPropPhysics(scene, model, metadata, staticMesh, destruction, doors, panes, headless) {
  if (!metadata.physics_props?.length) {
    return null;
  }
  await Rapier.init();
  const upperFloor = metadata.levels[1].elevation_m;
  const world = new Rapier.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = step;
  world.integrationParameters.numSolverIterations = 4;
  const rendering = headless ? null : createPropRendering(scene, metadata.physics_props.length, upperFloor);
  const events = new Rapier.EventQueue(true);
  // Older exports tagged both ceiling fan cages with the desktop fan model.
  const movable = metadata.physics_props.filter(entry => !entry.name.includes('Team office fan cages'));
  const bodies = new Map(movable.map((entry) => [entry.id, {
    ...entry, parts: [], surfaces: [], bounds: new Box3(), localBounds: new Box3(), cells: [],
  }]));
  const colliderOwners = new Map();
  const grid = new Map();
  const awake = new Set();
  const renderBodies = new Set();
  const dirtyBodies = new Set();
  const candidates = new Set();
  const hitPoint = new Vector3();
  const target = new Vector3();
  const direction = new Vector3();
  const normal = new Vector3();
  const impulse = new Vector3();
  const blastCenter = new Vector3();
  const side = new Vector3();
  const rotation = new Quaternion();
  const floorRay = new Ray(new Vector3(), new Vector3(0, -1, 0));
  const transform = new Matrix4();
  const pose = new Matrix4();
  const unitScale = new Vector3(1, 1, 1);
  const playerShape = new Rapier.Capsule(0.67, 0.201);
  const playerBody = world.createRigidBody(Rapier.RigidBodyDesc.kinematicPositionBased()
    .setTranslation(0, -50, 0));
  world.createCollider(new Rapier.ColliderDesc(playerShape).setFriction(0.44), playerBody);
  const castRay = new Rapier.Ray(new Vector3(), new Vector3());
  const movingGroup = new Group();
  scene.add(movingGroup);
  let accumulator = 0;
  let time = 0;
  let revision = 0;
  let paneRevision = -1;
  let furnitureRevision = -1;

  triangleCollider(world, staticMesh);
  const furniture = destruction.fixedHulls().map(({ hull, record }) => ({
    collider: triangleCollider(world, hull), record,
  }));
  const doorBodies = doors.map((door) => {
    const body = world.createRigidBody(Rapier.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(...door.hinge).setRotation(door.object.quaternion));
    triangleCollider(world, door.hull, body);
    return { body, door };
  });

  const glass = [];
  for (const pane of panes) {
    if (pane.propId || pane.screenMaterials.size) {
      continue;
    }
    const doorBody = doorBodies.find(entry => entry.door === pane.door)?.body;
    glass.push({ pane, collider: triangleCollider(world, pane.hull, doorBody, { restitution: 0.16 }) });
  }

  model.updateMatrixWorld(true);
  model.traverse((object) => {
    if (object.userData.asset === 'Breakable pane') {
      const prop = bodies.get(object.userData.prop_id);
      if (prop) {
        prop.surfaces.push({ root: object, parent: object.parent, local: object.matrix.clone() });
      }
    }
    if (!object.isMesh || !object.geometry.attributes.uv1) {
      return;
    }
    for (let node = object; node; node = node.parent) {
      if (node.userData.asset === 'Breakable pane') {
        return;
      }
    }
    const geometry = object.geometry;
    const ids = geometry.attributes.uv1;
    const index = geometry.index;
    const count = index?.count ?? ids.count;
    const groups = geometry.groups.length ? geometry.groups
      : [{ start: 0, count, materialIndex: 0 }];
    for (const { start, count, materialIndex } of groups) {
      const material = Array.isArray(object.material) ? object.material[materialIndex] : object.material;
      const parts = new Map();
      for (let i = start; i < start + count; i += 3) {
        const id = Math.round(ids.getY(index ? index.getX(i) : i) * 65535);
        const prop = bodies.get(id);
        if (!prop) {
          continue;
        }
        if (!parts.has(id)) {
          const part = { object, geometry, material, triangles: [] };
          parts.set(id, part);
          prop.parts.push(part);
        }
        parts.get(id).triangles.push(i);
      }
    }
  });

  function indexBody(prop) {
    const { min, max } = prop.bounds;
    const minX = Math.floor(min.x / cellSize);
    const minZ = Math.floor(min.z / cellSize);
    const maxX = Math.floor(max.x / cellSize);
    const maxZ = Math.floor(max.z / cellSize);
    if (minX === prop.minX && minZ === prop.minZ && maxX === prop.maxX && maxZ === prop.maxZ) {
      return;
    }
    prop.minX = minX;
    prop.minZ = minZ;
    prop.maxX = maxX;
    prop.maxZ = maxZ;
    for (const key of prop.cells) {
      const cell = grid.get(key);
      cell.delete(prop);
      if (!cell.size) {
        grid.delete(key);
      }
    }
    prop.cells.length = 0;
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const key = x + ',' + z;
        if (!grid.has(key)) {
          grid.set(key, new Set());
        }
        grid.get(key).add(prop);
        prop.cells.push(key);
      }
    }
  }

  function nearby(minX, minZ, maxX, maxZ) {
    candidates.clear();
    for (let x = Math.floor(minX / cellSize); x <= Math.floor(maxX / cellSize); x++) {
      for (let z = Math.floor(minZ / cellSize); z <= Math.floor(maxZ / cellSize); z++) {
        for (const prop of grid.get(x + ',' + z) ?? []) {
          candidates.add(prop);
        }
      }
    }
    return candidates;
  }

  for (const [id, prop] of bodies) {
    const origin = scenePoint(prop.origin);
    const orientation = new Quaternion().setFromAxisAngle(up, prop.yaw);
    const inverse = new Matrix4().compose(origin, orientation, new Vector3(1, 1, 1)).invert();
    const support = directions.map(() => new Vector3());
    const scores = directions.map(() => -Infinity);
    const point = new Vector3();
    const rigidBounds = new Box3();
    function measure(part, triangles) {
      const { geometry, matrixWorld } = part;
      const position = geometry.attributes.position;
      const plantLeaf = prop.kind === 'plant' && /leaf|foliage|stem|rubber plant|branch/i.test(part.material?.name);
      transform.multiplyMatrices(inverse, matrixWorld);
      const index = geometry.index;
      const examined = new Set();
      for (const start of triangles) {
        for (let i = start; i < start + 3; i++) {
          const vertex = index ? index.getX(i) : i;
          if (examined.has(vertex)) {
            continue;
          }
          examined.add(vertex);
          point.fromBufferAttribute(position, vertex).applyMatrix4(transform);
          prop.localBounds.expandByPoint(point);
          if (plantLeaf || prop.boxes.length) {
            continue;
          }
          rigidBounds.expandByPoint(point);
          for (let axis = 0; axis < directions.length; axis++) {
            const score = point.dot(directions[axis]);
            if (score > scores[axis]) {
              scores[axis] = score;
              support[axis].copy(point);
            }
          }
        }
      }
    }
    for (const { object, geometry, material, triangles } of prop.parts) {
      measure({ geometry, matrixWorld: object.matrixWorld, material }, triangles);
    }
    for (const { root } of prop.surfaces) {
      root.traverse((part) => {
        if (part.isMesh) {
          measure(part, Array.from({ length: (part.geometry.index?.count
            ?? part.geometry.attributes.position.count) / 3 }, (_, i) => i * 3));
        }
      });
    }
    if (prop.localBounds.isEmpty()) {
      bodies.delete(id);
      continue;
    }
    if (rigidBounds.isEmpty()) {
      rigidBounds.copy(prop.localBounds);
    }
    prop.size = rigidBounds.getSize(new Vector3());
    prop.thin = Math.min(...prop.size) < 0.018;
    const center = rigidBounds.getCenter(new Vector3());
    prop.home = center.clone().applyQuaternion(orientation).add(origin);
    prop.orientation = orientation;
    prop.frame = new Matrix4().compose(prop.home, orientation, new Vector3(1, 1, 1));
    prop.inverse = prop.frame.clone().invert();
    prop.localBounds.translate(center.clone().negate());
    prop.bounds.copy(prop.localBounds).applyMatrix4(prop.frame);
    prop.proxy = new Object3D();
    prop.proxy.name = prop.name;
    prop.proxy.userData.prop = prop;
    const [typicalMass, friction, restitution] = profiles[prop.kind] ?? profiles.plastic;
    let mass = typicalMass;
    if (prop.kind === 'plant') {
      mass *= Math.min(5, Math.max(0.12, prop.size.length() * 3));
    } else if (prop.kind === 'table') {
      mass *= Math.max(1, prop.size.length() * 0.55);
    } else if (prop.kind === 'plastic') {
      mass = Math.max(0.025, Math.min(2.8, 175 * prop.size.x * prop.size.y * prop.size.z));
    }
    prop.mass = mass;
    prop.body = world.createRigidBody(Rapier.RigidBodyDesc.fixed()
      .setTranslation(...prop.home).setRotation(orientation)
      .setLinearDamping(prop.kind === 'paper' ? 3.4 : 0.33)
      .setAngularDamping(prop.kind === 'paper' ? 3.4 : 0.72));
    const parts = [];
    if (prop.boxes.length) {
      for (const [x, y, z, sx, sy, sz] of prop.boxes) {
        const c = scenePoint([x, y, z]).sub(center);
        parts.push({
          desc: Rapier.ColliderDesc.cuboid(sx / 2, sz / 2, sy / 2).setTranslation(...c),
          volume: sx * sy * sz,
        });
      }
    } else {
      const half = prop.size.clone().multiplyScalar(0.5).max(new Vector3(0.004, 0.0025, 0.004));
      const useHull = scores[0] !== -Infinity && Math.min(...prop.size) > 0.006;
      const coords = Float32Array.from(support.flatMap(p => [p.x - center.x, p.y - center.y, p.z - center.z]));
      const desc = (useHull && Rapier.ColliderDesc.convexHull(coords))
        || Rapier.ColliderDesc.cuboid(...half);
      parts.push({ desc, volume: 1 });
    }
    const volume = parts.reduce((total, part) => total + part.volume, 0);
    prop.bounds.union(rigidBounds.clone().expandByScalar(0.007).applyMatrix4(
      new Matrix4().compose(origin, orientation, new Vector3(1, 1, 1))));
    prop.localBounds.expandByScalar(0.007);
    prop.colliders = parts.map(({ desc, volume: partVolume }) => {
      const collider = world.createCollider(desc.setMass(prop.mass * partVolume / volume)
        .setFriction(friction).setRestitution(restitution)
        .setActiveEvents(Rapier.ActiveEvents.COLLISION_EVENTS), prop.body);
      colliderOwners.set(collider.handle, prop);
      return collider;
    });
    prop.large = prop.kind === 'desk' || prop.kind === 'counter' || prop.kind === 'table'
      || prop.kind === 'chair' || prop.size.y > 0.48;
    indexBody(prop);
  }

  // A resting object should fall if the desk, shelf or object under it moves.
  for (const prop of bodies.values()) {
    const base = prop.bounds.min.y;
    prop.supports = new Set();
    for (const support of nearby(prop.bounds.min.x, prop.bounds.min.z, prop.bounds.max.x, prop.bounds.max.z)) {
      if (support === prop || support.bounds.min.y >= base - 0.008
          || support.bounds.max.y < base - 0.065) {
        continue;
      }
      for (const [x, z] of [[prop.home.x, prop.home.z], [prop.bounds.min.x, prop.bounds.min.z],
        [prop.bounds.min.x, prop.bounds.max.z], [prop.bounds.max.x, prop.bounds.min.z],
        [prop.bounds.max.x, prop.bounds.max.z]]) {
        castRay.origin.set(x, base + 0.012, z);
        castRay.dir.set(0, -1, 0);
        if (support.colliders.some(collider => collider.castRayAndGetNormal(castRay, 0.077, false)?.normal.y > 0.35)) {
          prop.supports.add(support);
          (support.contents ??= new Set()).add(prop);
          break;
        }
      }
    }
  }

  // Populate the broad phase while the loading screen is still showing.
  world.step();

  function wake(prop) {
    if (prop.broken || prop.dynamic) {
      return;
    }
    prop.dynamic = true;
    prop.body.setBodyType(Rapier.RigidBodyType.Dynamic, true);
    // Rapier updates effective inverse mass during the next step. Impacts apply immediately.
    prop.body.recomputeMassPropertiesFromColliders();
    prop.body.enableCcd(prop.thin);
    prop.beforeStep ??= new Vector3();
    prop.beforeStep.set(0, 0, 0);
    prop.previousY = prop.body.translation().y;
    awake.add(prop);
  }

  function reveal(prop) {
    rendering?.add(prop);
    if (rendering) {
      destruction.hideProp(prop.parts);
    }
    if (prop.surfaces.length) {
      const group = new Group();
      group.name = prop.name;
      group.position.copy(prop.home);
      group.quaternion.copy(prop.orientation);
      movingGroup.add(group);
      group.updateMatrixWorld();
      for (const surface of prop.surfaces) {
        group.attach(surface.root);
      }
      prop.group = group;
    }
    renderBodies.add(prop);
    revision++;
  }

  function sync(prop, canReveal) {
    const position = prop.body.translation();
    const orientation = rotation.copy(prop.body.rotation());
    prop.bounds.copy(prop.localBounds).applyMatrix4(pose.compose(position, orientation, unitScale));
    if (position.y < prop.previousY - 0.012) {
      const floor = prop.previousY >= upperFloor - 0.06 ? upperFloor : 0;
      if (prop.previousY >= floor - 0.06 && position.y < floor - 0.009) {
        // Backstop sheets that cross a slab seam edge-on. A stair opening has no supporting hit.
        floorRay.origin.set(position.x, Math.max(prop.previousY, floor) + 0.07, position.z);
        const distance = floorRay.origin.y - position.y;
        const hit = staticMesh.geometry.boundsTree.raycastFirst(floorRay, FrontSide, 0, distance);
        if (hit?.face.normal.y > 0.55) {
          const lift = hit.point.y - prop.bounds.min.y + 0.002;
          position.y += lift;
          prop.bounds.min.y += lift;
          prop.bounds.max.y += lift;
          prop.body.setTranslation(position, true);
          const velocity = prop.body.linvel();
          velocity.y = 0;
          prop.body.setLinvel(velocity, false);
        }
      }
    }
    prop.previousY = position.y;
    const offset = prop.home.distanceToSquared(position);
    const turn = 1 - Math.abs(prop.orientation.dot(orientation));
    if (!prop.contentsReleased && prop.contents && (offset > 0.000225 || turn > 0.00012)) {
      prop.contentsReleased = true;
      for (const object of prop.contents) {
        wake(object);
      }
    }
    prop.waitingToRender = !renderBodies.has(prop) && (offset > 0.000004 || turn > 0.00001);
    if (prop.waitingToRender && canReveal) {
      reveal(prop);
      prop.waitingToRender = false;
    }
    indexBody(prop);
    if (!renderBodies.has(prop)) {
      return false;
    }
    if (headless) {
      dirtyBodies.add(prop);
    }
    rendering?.pose(prop, position, orientation);
    if (prop.group) {
      prop.group.position.copy(position);
      prop.group.quaternion.copy(orientation);
      prop.group.updateMatrixWorld(true);
    }
    return Boolean(prop.group);
  }

  function apply(prop, force, point) {
    wake(prop);
    if (!prop.dynamic || prop.broken) {
      return;
    }
    if (!prop.large && force.lengthSq() > (prop.mass * 2.5) ** 2) {
      prop.body.enableCcd(true);
    }
    prop.quiet = 0;
    prop.body.applyImpulseAtPoint(force, point, true);
    awake.add(prop);
  }

  function supported(prop) {
    let grounded = false;
    for (const collider of prop.colliders) {
      world.contactPairsWith(collider, (other) => {
        if (grounded || other.parent()?.handle === playerBody.handle) {
          return;
        }
        const support = colliderOwners.get(other.handle);
        if (support?.dynamic && !support.body.isSleeping()) {
          const velocity = support.body.linvel();
          if (velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2 > 0.08 ** 2) {
            return;
          }
        }
        world.contactPair(collider, other, (manifold, flipped) => {
          if (manifold.numSolverContacts() && manifold.normal().y * (flipped ? 1 : -1) > 0.55) {
            grounded = true;
          }
        });
      });
      if (grounded) {
        break;
      }
    }
    return grounded;
  }

  function settle(prop, dt) {
    const body = prop.body;
    const velocity = body.linvel();
    if (Math.abs(velocity.y) > 0.30 || !supported(prop)) {
      prop.quiet = 0;
      return;
    }
    // Ground contact resists rolling and the slow spin a single rigid contact cannot resolve.
    const angular = body.angvel();
    const slide = Math.exp(-dt * (prop.kind === 'chair' ? 3.6 : 5.7));
    const roll = Math.exp(-dt * 6.2);
    velocity.x *= slide;
    velocity.z *= slide;
    angular.x *= roll;
    angular.y *= roll;
    angular.z *= roll;
    body.setLinvel(velocity, false);
    body.setAngvel(angular, false);
    if (velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2 < 0.065 ** 2
        && angular.x ** 2 + angular.y ** 2 + angular.z ** 2 < 0.18 ** 2) {
      prop.quiet = (prop.quiet ?? 0) + dt;
      if (prop.quiet > 0.19) {
        body.sleep();
      }
    } else {
      prop.quiet = 0;
    }
  }

  return {
    get revision() { return revision; },
    prepareRendering(compile) {
      return rendering?.prepare([...bodies.values()].flatMap(prop => prop.parts), compile);
    },
    restoreGpu() { rendering?.restoreGpu(); },
    ownerOf(id) { return bodies.get(id); },
    dispose() { events.free(); world.free(); },
    takeNetworkPoses(full) {
      const records = [];
      for (const prop of full ? renderBodies : dirtyBodies) {
        const { x, y, z } = prop.body.translation();
        const q = prop.body.rotation();
        records.push([prop.id, +x.toFixed(3), +y.toFixed(3), +z.toFixed(3),
          +q.x.toFixed(5), +q.y.toFixed(5), +q.z.toFixed(5), +q.w.toFixed(5), Number(prop.broken)]);
      }
      if (!full) {
        dirtyBodies.clear();
      }
      return records;
    },
    applyNetworkPoses(records) {
      if (!records.length) {
        return;
      }
      for (const [id, x, y, z, qx, qy, qz, qw, broken] of records) {
        const prop = bodies.get(id);
        if (!prop) {
          continue;
        }
        target.set(x, y, z);
        rotation.set(qx, qy, qz, qw).normalize();
        prop.remoteMoved = true;
        prop.broken = Boolean(broken);
        prop.body.setEnabled(!broken);
        prop.body.setTranslation(target, false);
        prop.body.setRotation(rotation, false);
        prop.bounds.copy(prop.localBounds).applyMatrix4(pose.compose(target, rotation, unitScale));
        indexBody(prop);
        if (!renderBodies.has(prop)) {
          reveal(prop);
        }
        rendering?.pose(prop, target, rotation);
        if (prop.group) {
          prop.group.visible = !broken;
          prop.group.position.copy(target);
          prop.group.quaternion.copy(rotation);
          prop.group.updateMatrixWorld(true);
        }
      }
      world.propagateModifiedBodyPositionsToColliders();
    },
    renderNetwork(feet) { rendering?.update(feet); },
    raycast(ray, hits) {
      const maximum = Math.min(ray.far, hits.reduce((best, hit) => Math.min(best, hit.distance), Infinity));
      castRay.origin.copy(ray.ray.origin).addScaledVector(ray.ray.direction, ray.near);
      castRay.dir.copy(ray.ray.direction);
      const from = castRay.origin;
      const limit = maximum - ray.near;
      if (limit <= 0) {
        return;
      }
      const to = target.copy(from).addScaledVector(castRay.dir, limit);
      const possible = limit < 9
        ? nearby(Math.min(from.x, to.x), Math.min(from.z, to.z), Math.max(from.x, to.x), Math.max(from.z, to.z))
        : bodies.values();
      for (const prop of possible) {
        if (prop.broken || (ray.propFloor && !prop.large) || !ray.ray.intersectsBox(prop.bounds)) {
          continue;
        }
        for (const collider of prop.colliders) {
          const hit = collider.castRayAndGetNormal(castRay, limit, false);
          if (!hit) {
            continue;
          }
          const distance = hit.timeOfImpact + ray.near;
          hits.push({
            object: prop.proxy, distance, point: ray.ray.at(distance, new Vector3()),
            face: { normal: new Vector3().copy(hit.normal) },
          });
        }
      }
    },
    push(feet, movement, speed) {
      const reach = 0.22;
      target.copy(feet).addScaledVector(up, 0.87);
      let blocked = false;
      for (const prop of nearby(feet.x - reach, feet.z - reach, feet.x + reach, feet.z + reach)) {
        const bounds = prop.bounds;
        if (prop.broken || bounds.max.y < feet.y + 0.002 || bounds.min.y > feet.y + 1.74
            || !prop.colliders.some(collider => collider.intersectsShape(playerShape, target, rotation.identity()))) {
          continue;
        }
        bounds.clampPoint(target, hitPoint);
        direction.subVectors(bounds.getCenter(normal), target).setY(0);
        if (direction.dot(movement) < -0.01) {
          continue;
        }
        if (speed > 0 && time >= (prop.nextPush ?? 0)) {
          prop.nextPush = time + 0.085;
          impulse.copy(movement).multiplyScalar(Math.min(prop.mass * (0.55 + speed * 0.52), 4.2 + 4.0 * speed));
          impulse.y = prop.large ? 0 : Math.min(impulse.length() * 0.24, 1.1);
          hitPoint.y = Math.min(bounds.max.y - 0.003, feet.y + (prop.large ? 0.63 : 0.32));
          apply(prop, impulse, hitPoint);
        }
        blocked ||= prop.large;
      }
      return blocked;
    },
    shoot(prop, point, heading) {
      if (!prop) {
        return;
      }
      const strength = Math.min(prop.mass * 3.6, 3.0, 0.16 + prop.mass ** 0.6 * 0.60);
      impulse.copy(heading).multiplyScalar(strength);
      apply(prop, impulse, point);
    },
    explode(origin, radius, exposed) {
      // Exposure casts share the ray grid, so snapshot the blast candidates first.
      const floor = origin.y > upperFloor ? upperFloor : 0;
      const affected = [...nearby(origin.x - radius, origin.z - radius, origin.x + radius, origin.z + radius)];
      for (const prop of affected) {
        if (prop.broken || prop.bounds.distanceToPoint(origin) > radius) {
          continue;
        }
        prop.bounds.getCenter(blastCenter);
        hitPoint.copy(blastCenter);
        const distance = hitPoint.distanceTo(origin);
        if (distance >= radius) {
          continue;
        }
        const topSpeed = prop.large ? (prop.kind === 'chair' ? 2.4 : 1.65) : 4.2;
        const falloff = (1 - distance / radius) ** 1.7;
        const unshieldedSpeed = Math.min(topSpeed, 8 / Math.sqrt(prop.mass)) * falloff;
        if (unshieldedSpeed < 0.15) {
          continue;
        }
        let transmission = exposed(origin, hitPoint, prop);
        if (transmission < 1 && prop.large) {
          // A chair or the edge of a desk can shield its centre while leaving one side exposed.
          side.subVectors(blastCenter, origin).cross(up).normalize();
          const size = prop.bounds.getSize(normal);
          side.multiplyScalar(0.39 * Math.hypot(size.x, size.z));
          for (const sign of [-1, 1]) {
            const sample = blastCenter.clone().addScaledVector(side, sign);
            prop.bounds.clampPoint(sample, sample);
            sample.y += size.y * 0.17;
            if (sample.distanceToSquared(origin) >= radius * radius) {
              continue;
            }
            const exposure = exposed(origin, sample, prop);
            if (exposure > transmission) {
              hitPoint.copy(sample);
              transmission = exposure;
            }
            if (transmission === 1) {
              break;
            }
          }
        }
        if (!transmission) {
          continue;
        }
        direction.subVectors(hitPoint, origin);
        direction.y += origin.y - floor < 0.42 ? 0.17 : 0;
        direction.normalize();
        const speed = unshieldedSpeed * transmission;
        if (speed < 0.15) {
          continue;
        }
        impulse.copy(direction).multiplyScalar(speed * prop.mass);
        hitPoint.y -= Math.min(prop.size.y * 0.16, 0.16);
        apply(prop, impulse, hitPoint);
      }
    },
    impact(prop, point, velocity, normal) {
      const strength = Math.min(0.75, -velocity.dot(normal) * 0.12);
      if (prop && strength > 0.015) {
        impulse.copy(normal).multiplyScalar(-strength);
        apply(prop, impulse, point);
      }
    },
    breakSurface(root) {
      const prop = bodies.get(root.userData.prop_id);
      if (prop && !prop.parts.length && prop.surfaces.every(surface => !surface.root.visible)) {
        prop.broken = true;
        prop.body.setEnabled(false);
        awake.delete(prop);
        return;
      }
    },
    update(seconds, feet, glassChanges) {
      time += seconds;
      if (!awake.size) {
        target.copy(feet).addScaledVector(up, 0.875);
        playerBody.setTranslation(target, false);
        accumulator = 0;
        rendering?.update(feet);
        return false;
      }
      accumulator = Math.min(accumulator + seconds, step * maxSubsteps);
      if (accumulator < step) {
        return false;
      }
      target.copy(feet).addScaledVector(up, 0.875);
      if (target.distanceToSquared(playerBody.translation()) > 0.25) {
        playerBody.setTranslation(target, false);
      }
      playerBody.setNextKinematicTranslation(target);
      const furnitureChanged = furnitureRevision !== destruction.revision;
      if (furnitureChanged) {
        furnitureRevision = destruction.revision;
        for (const { collider, record } of furniture) {
          if (collider.isEnabled() === record.destroyed) {
            collider.setEnabled(!record.destroyed);
          }
        }
      }
      if (paneRevision !== glassChanges || furnitureChanged) {
        paneRevision = glassChanges;
        for (const { pane, collider } of glass) {
          const enabled = !pane.broken && !destruction.isDestroyed(pane.root);
          if (collider.isEnabled() !== enabled) {
            collider.setEnabled(enabled);
          }
        }
      }
      for (const { body, door } of doorBodies) {
        body.setNextKinematicRotation(door.object.quaternion);
      }
      let simulated = 0;
      while (accumulator >= step) {
        for (const prop of awake) {
          prop.beforeStep.copy(prop.body.linvel());
        }
        world.step(events);
        accumulator -= step;
        simulated += step;
        events.drainCollisionEvents((a, b, started) => {
          if (!started) {
            return;
          }
          const first = colliderOwners.get(a);
          const second = colliderOwners.get(b);
          if (!first || !second || first.dynamic === second.dynamic) {
            return;
          }
          const moving = first.dynamic ? first : second;
          const still = first.dynamic ? second : first;
          direction.copy(still.body.translation()).sub(moving.body.translation()).normalize();
          const approach = moving.beforeStep.dot(direction);
          if (approach < 0.45 || moving.supports.has(still)) {
            return;
          }
          const transfer = approach * (moving.mass / (moving.mass + still.mass)) * 0.44;
          if (transfer > 0.15) {
            impulse.copy(direction).multiplyScalar(Math.min(transfer, 0.8) * still.mass);
            apply(still, impulse, still.body.translation());
          }
        });
      }
      world.forEachActiveRigidBody((body) => {
        if (body.isDynamic()) {
          const prop = colliderOwners.get(body.collider(0)?.handle);
          if (prop) {
            awake.add(prop);
          }
        }
      });
      const revealDeadline = headless ? Infinity : performance.now() + 3;
      let movedPanes = false;
      for (const prop of awake) {
        const position = prop.body.translation();
        if (position.y < -2) {
          prop.broken = true;
          prop.body.setEnabled(false);
          if (headless) {
            dirtyBodies.add(prop);
            renderBodies.add(prop);
          }
          if (prop.group) {
            prop.group.visible = false;
          }
          if (prop.batches) {
            rendering?.pose(prop, position, prop.body.rotation());
          }
          awake.delete(prop);
          continue;
        }
        movedPanes = sync(prop, performance.now() < revealDeadline) || movedPanes;
        if (!prop.thin && prop.body.isCcdEnabled() && prop.beforeStep.lengthSq() < 1) {
          prop.body.enableCcd(false);
        }
        if (!prop.body.isSleeping()) {
          settle(prop, simulated);
        }
        if (prop.body.isSleeping() && !prop.waitingToRender) {
          awake.delete(prop);
        }
      }
      rendering?.update(feet);
      return movedPanes;
    },
    reset() {
      for (const prop of bodies.values()) {
        if (prop.dynamic || prop.broken || prop.remoteMoved) {
          prop.body.setEnabled(true);
          prop.body.setBodyType(Rapier.RigidBodyType.Fixed, false);
          prop.body.setTranslation(prop.home, false);
          prop.body.setRotation(prop.orientation, false);
          prop.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
          prop.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
          prop.bounds.copy(prop.localBounds).applyMatrix4(prop.frame);
          prop.dynamic = false;
          prop.remoteMoved = false;
          prop.broken = false;
          prop.nextPush = 0;
          prop.quiet = 0;
          prop.contentsReleased = false;
          prop.body.enableCcd(false);
          indexBody(prop);
        }
      }
      for (const prop of renderBodies) {
        for (const { root, parent, local } of prop.surfaces) {
          parent.add(root);
          local.decompose(root.position, root.quaternion, root.scale);
          root.updateMatrixWorld(true);
        }
        prop.group?.removeFromParent();
        prop.group = null;
        prop.batches = null;
      }
      rendering?.reset();
      renderBodies.clear();
      dirtyBodies.clear();
      awake.clear();
      world.propagateModifiedBodyPositionsToColliders();
      accumulator = 0;
      revision++;
    },
  };
}
