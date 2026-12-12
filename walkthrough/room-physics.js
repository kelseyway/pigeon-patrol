import { Box3, DoubleSide, Group, Matrix4, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { createGlassEffects } from './glass-effects.js';
import { damagedScreenMaterial } from './damaged-screen.js';
import { collisionMesh } from './physics.js';
import { createPropPhysics } from './prop-physics.js';

export const breakableId = (object) => object.userData.physics_id ?? object.name.match(/BREAK_PANE_\d+/)?.[0];

export async function createRoomPhysics(scene, model, collider, paneHulls, upperFloor, doors, destruction, metadata, { headless = false } = {}) {
  const effects = headless ? null : createGlassEffects(scene);
  const panes = new Map();
  const attachedPanes = [];
  const propPanes = new Map();
  const panesById = new Map();
  const paneChanges = [];
  let remote = false;
  const paneCells = new Map();
  const nearbyPanes = new Set();
  const doorBounds = new Map(doors.map((door) => [door, new Box3()]));
  const doorsByHull = new Map(doors.map((door) => [door.hull, door]));
  const material = new MeshBasicMaterial({ side: DoubleSide });
  let revision = 0;
  let crackedScreen;

  const glass = [];
  model.traverse((node) => {
    if (node.userData.asset === 'Breakable pane') {
      glass.push(node);
    }
  });
  for (const root of glass) {
    const door = doors.find((candidate) => {
      for (let parent = root.parent; parent; parent = parent.parent) {
        if (parent === candidate.object) {
          return true;
        }
      }
      return false;
    });
    const propId = root.userData.prop_id;
    const fixedHull = propId ? undefined : paneHulls.get(root.userData.physics_id);
    const hull = fixedHull ?? collisionMesh(root, new Set(), new Matrix4().copy(root.matrixWorld).invert());
    hull.name = root.userData.physics_id;
    if (door || !fixedHull) {
      hull.matrixAutoUpdate = false;
      hull.matrixWorldAutoUpdate = false;
      hull.matrixWorld.copy(root.matrixWorld);
    }
    // Floor visibility belongs to the holder. Shattering only hides the pane.
    const holder = new Group();
    root.parent.add(holder);
    holder.attach(root);
    hull.material = material;
    hull.geometry.computeBoundingBox();
    const bounds = hull.geometry.boundingBox.clone().applyMatrix4(hull.matrixWorld);
    const screenMaterials = new Map();
    if (root.userData.physics_kind === 'screen') {
      if (!headless) {
        crackedScreen ??= damagedScreenMaterial();
      }
      root.traverse((part) => {
        if (part.isMesh) {
          screenMaterials.set(part, part.material);
        }
      });
    }
    const pane = { root, hull, bounds, door, propId, screenMaterials,
      floor: bounds.min.y > upperFloor * 0.6 ? upperFloor : 0, broken: false };
    panes.set(hull, pane);
    panesById.set(root.userData.physics_id, pane);
    if (door || propId) {
      attachedPanes.push(pane);
      if (propId) {
        propPanes.set(root, pane);
      }
    } else {
      for (let x = Math.floor(bounds.min.x / 4); x <= Math.floor(bounds.max.x / 4); x++) {
        for (let z = Math.floor(bounds.min.z / 4); z <= Math.floor(bounds.max.z / 4); z++) {
          const key = x + ',' + z;
          if (!paneCells.has(key)) {
            paneCells.set(key, []);
          }
          paneCells.get(key).push(pane);
        }
      }
    }
  }

  const props = await createPropPhysics(scene, model, metadata, collider, destruction, doors, panes.values(), headless);
  const staticRaycast = collider.raycast;
  const normal = new Vector3();
  const cast = new Raycaster();
  cast.firstHitOnly = true;
  const contacts = [];
  const blastPoint = new Vector3();
  const blastDirection = new Vector3();

  function syncAttachedPanes() {
    for (const pane of attachedPanes) {
      if (!pane.hull.matrixWorld.equals(pane.root.matrixWorld)) {
        pane.hull.matrixWorld.copy(pane.root.matrixWorld);
        pane.bounds.copy(pane.hull.geometry.boundingBox).applyMatrix4(pane.hull.matrixWorld);
      }
    }
  }

  function syncDoors() {
    let changed = false;
    for (const door of doors) {
      if (door.collisionAngle === door.angle) {
        continue;
      }
      changed = true;
      door.collisionAngle = door.angle;
      door.hull.matrixWorld.copy(door.object.matrixWorld);
      doorBounds.get(door).copy(door.hull.geometry.boundingBox).applyMatrix4(door.hull.matrixWorld);
    }
    if (changed) {
      syncAttachedPanes();
    }
  }

  collider.raycast = function (ray, hits) {
    syncDoors();
    staticRaycast.call(this, ray, hits);
    const end = Math.min(ray.far, hits[0]?.distance ?? Infinity);
    const origin = ray.ray.origin;
    const endY = Number.isFinite(end) ? origin.y + ray.ray.direction.y * end : origin.y;
    let candidates = ray.ignorePanes ? [] : panes.values();
    if (!ray.ignorePanes && end < 3) {
      nearbyPanes.clear();
      const endX = origin.x + ray.ray.direction.x * end;
      const endZ = origin.z + ray.ray.direction.z * end;
      for (let x = Math.floor(Math.min(origin.x, endX) / 4); x <= Math.floor(Math.max(origin.x, endX) / 4); x++) {
        for (let z = Math.floor(Math.min(origin.z, endZ) / 4); z <= Math.floor(Math.max(origin.z, endZ) / 4); z++) {
          for (const pane of paneCells.get(x + ',' + z) ?? []) {
            nearbyPanes.add(pane);
          }
        }
      }
      for (const pane of attachedPanes) {
        if (ray.roomProps || !pane.propId) {
          nearbyPanes.add(pane);
        }
      }
      candidates = nearbyPanes;
    }
    for (const pane of candidates) {
      if ((ray.flightPlanning && pane.door) || (!ray.roomProps && pane.propId)
          || pane.broken || destruction.isDestroyed(pane.root)
          || (Number.isFinite(end) && ((origin.y < pane.bounds.min.y && endY < pane.bounds.min.y)
          || (origin.y > pane.bounds.max.y && endY > pane.bounds.max.y)))) {
        continue;
      }
      if (ray.ray.intersectsBox(pane.bounds)) {
        pane.hull.raycast(ray, hits);
      }
    }
    for (const [door, bounds] of doorBounds) {
      if (!ray.flightPlanning && ray.ray.intersectsBox(bounds)) {
        door.hull.raycast(ray, hits);
      }
    }
    destruction.raycast(ray, hits);
    if (ray.roomProps || ray.propFloor) {
      props?.raycast(ray, hits);
    }
  };

  function trace(from, to, tolerance, roomProps = false) {
    blastDirection.subVectors(to, from);
    const distance = blastDirection.length();
    if (distance < 0.001) {
      blastDirection.set(0, 1, 0);
    } else {
      blastDirection.divideScalar(distance);
    }
    cast.set(from, blastDirection);
    cast.near = 0.014;
    cast.far = Math.max(cast.near, distance - tolerance);
    cast.roomProps = roomProps;
    cast.ignorePanes = true;
    contacts.length = 0;
    cast.intersectObject(collider, false, contacts);
  }

  function shatter(pane, point, normal, direction) {
    pane.broken = true;
    if (pane.screenMaterials.size) {
      for (const part of pane.screenMaterials.keys()) {
        if (crackedScreen) {
          part.material = crackedScreen;
        }
      }
    } else {
      pane.root.visible = false;
    }
    effects?.burst(point, normal, pane.floor, direction);
    if (headless) {
      paneChanges.push([pane.root.userData.physics_id, ...point, ...normal, ...direction]);
    }
    props?.breakSurface(pane.root);
    revision++;
  }

  return {
    get revision() { return revision + destruction.revision + (props?.revision ?? 0); },
    prepareRendering(compile) { return props?.prepareRendering(compile); },
    restoreGpu() { props?.restoreGpu(); },
    dispose() { props?.dispose(); },
    setNetworkMode(enabled) { remote = enabled; },
    takeNetworkState(full = false) {
      const glass = full
        ? [...panesById].flatMap(([id, pane]) => pane.broken ? [[id]] : [])
        : paneChanges.splice(0);
      return { props: props?.takeNetworkPoses(full) ?? [], glass, furniture: destruction.takeNetworkState(full) };
    },
    applyNetworkState(state) {
      destruction.applyNetworkState(state.furniture ?? []);
      if (state.props.length && props) {
        props.applyNetworkPoses(state.props);
        syncAttachedPanes();
      }
      for (const [id, x, y, z, nx, ny, nz, dx, dy, dz] of state.glass) {
        const pane = panesById.get(id);
        if (!pane || pane.broken) {
          continue;
        }
        if (x === undefined) {
          pane.broken = true;
          if (pane.screenMaterials.size) {
            for (const part of pane.screenMaterials.keys()) {
              part.material = crackedScreen;
            }
          } else {
            pane.root.visible = false;
          }
          props?.breakSurface(pane.root);
          revision++;
        } else {
          shatter(pane, blastPoint.set(x, y, z), normal.set(nx, ny, nz), blastDirection.set(dx, dy, dz));
        }
      }
    },
    doorAt(hit) {
      return panes.get(hit?.object)?.door ?? doorsByHull.get(hit?.object);
    },
    shoot(hit, direction) {
      const prop = hit.object.userData.prop;
      let pane = panes.get(hit.object);
      let at = hit;
      if (!pane && prop?.surfaces.length) {
        // The convex casing can extend a few millimetres beyond the actual screen.
        blastPoint.copy(hit.point).addScaledVector(direction, -0.032);
        cast.set(blastPoint, direction);
        cast.near = 0;
        cast.far = 0.084;
        contacts.length = 0;
        for (const surface of prop.surfaces) {
          const candidate = propPanes.get(surface.root);
          if (candidate && !candidate.broken) {
            candidate.hull.raycast(cast, contacts);
          }
        }
        at = contacts.sort((a, b) => a.distance - b.distance)[0] ?? hit;
        pane = panes.get(at.object);
      }
      if (pane && !pane.broken) {
        normal.copy(at.face.normal).transformDirection(at.object.matrixWorld);
        if (normal.dot(direction) > 0) {
          normal.negate();
        }
        shatter(pane, at.point, normal, direction);
      }
      props?.shoot(prop ?? props?.ownerOf(pane?.propId), hit.point, direction);
    },
    impact(hit, velocity, normal) {
      const prop = hit.object.userData.prop ?? props?.ownerOf(panes.get(hit.object)?.propId);
      props?.impact(prop, hit.point, velocity, normal);
    },
    explode(origin, radius, seed) {
      syncDoors();
      props?.explode(origin, radius, (from, to, target) => {
        trace(from, to, 0.06, true);
        let transmission = 1;
        for (const hit of contacts) {
          if (panes.has(hit.object)) {
            continue;
          }
          const other = hit.object.userData.prop;
          if (!other) {
            return 0;
          }
          if (other === target || target.supports.has(other) || !other.large) {
            continue;
          }
          if (other.kind === 'chair' || other.kind === 'plant') {
            transmission = 0.62;
          } else {
            return 0;
          }
        }
        return transmission;
      });
      for (const pane of panes.values()) {
        if (pane.broken || pane.bounds.distanceToPoint(origin) > radius) {
          continue;
        }
        pane.bounds.clampPoint(origin, blastPoint);
        trace(origin, blastPoint, 0.08);
        if (contacts.some((hit) => !panes.has(hit.object))) {
          continue;
        }
        normal.copy(blastDirection).negate();
        shatter(pane, blastPoint, normal, blastDirection);
      }
      destruction.explode(origin, radius, (from, target) => {
        trace(from, target, 0.08);
        return !contacts.some((hit) => hit.object === collider || doorsByHull.has(hit.object));
      }, seed);
    },
    blocksMovement(target, direction, speed) {
      return props?.push(target, direction, remote ? 0 : speed);
    },
    update(dt, feet) {
      if (remote) {
        props?.renderNetwork(feet);
      } else if (props?.update(dt, feet, revision)) {
        syncAttachedPanes();
      }
      effects?.update(dt);
      destruction.update(dt, feet);
    },
    reset() {
      props?.reset();
      destruction.reset();
      syncAttachedPanes();
      for (const pane of panes.values()) {
        pane.broken = false;
        pane.root.visible = true;
        for (const [part, original] of pane.screenMaterials) {
          part.material = original;
        }
      }
      effects?.reset();
      paneChanges.length = 0;
      revision++;
    },
  };
}
