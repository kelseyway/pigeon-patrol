import { Euler, Matrix4, Mesh, MeshBasicMaterial, Float32BufferAttribute,
  BufferGeometry, DoubleSide, Raycaster, Vector3 } from 'three';
import { acceleratedRaycast, MeshBVH } from './vendor/three-mesh-bvh.js';

export const playerRadius = 0.205;
export const eyeHeight = 1.62;
const stepHeight = 0.245;
const probeHeights = [0.29, 0.66, 0.99, 1.15, 1.56];
const probeSides = [-0.78, 0, 0.78];
const down = new Vector3(0, -1, 0);

export function collisionMesh(root, excluded = new Set(), transform) {
  const points = [];
  const v = new Vector3();
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!object.isMesh || excluded.has(object)) {
      return;
    }
    const { attributes, index } = object.geometry;
    const vertices = attributes.position;
    const length = index ? index.count : vertices.count;
    for (let i = 0; i < length; i++) {
      v.fromBufferAttribute(vertices, index ? index.getX(i) : i)
        .applyMatrix4(object.matrixWorld);
      if (transform) {
        v.applyMatrix4(transform);
      }
      points.push(v.x, v.y, v.z);
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.boundsTree = new MeshBVH(geometry, { maxLeafTris: 12 });
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  mesh.raycast = acceleratedRaycast;
  mesh.updateMatrixWorld();
  return mesh;
}

export function doorLeaves(scene) {
  const doors = [];
  const euler = new Euler(0, 0, 0, 'YXZ');
  const inverse = new Matrix4();
  const corner = new Vector3();
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    const booth = object.userData.asset === 'Phone booth door';
    if (!booth && object.userData.asset !== 'Door') {
      return;
    }
    const hinge = object.getWorldPosition(new Vector3());
    const measured = euler.setFromQuaternion(object.quaternion).y;
    let minX = 0;
    let maxX = 0;
    const meshes = [];
    const paneMeshes = new Set();
    inverse.copy(object.matrixWorld).invert();
    object.traverse((part) => {
      if (!part.isMesh) {
        return;
      }
      const attribute = part.geometry.getAttribute('position');
      for (let i = 0; i < attribute.count; i++) {
        corner.fromBufferAttribute(attribute, i).applyMatrix4(part.matrixWorld).applyMatrix4(inverse);
        minX = Math.min(minX, corner.x);
        maxX = Math.max(maxX, corner.x);
      }
      let parent = part;
      while (parent !== object && parent.userData.asset !== 'Breakable pane') {
        parent = parent.parent;
      }
      if (parent !== object) {
        paneMeshes.add(part);
      } else {
        meshes.push(part);
      }
    });
    const leafDirection = object.userData.leaf_direction ?? (Math.abs(minX) > maxX ? -1 : 1);
    const swing = object.userData.swing_radians ?? -leafDirection * 87 * Math.PI / 180;
    const openDegrees = booth ? Number(object.userData.open_degrees) || 0
      : Math.abs(Math.sin(measured)) < 0.5 ? 87 : 0;
    const closed = object.userData.closed_yaw ?? measured - Math.sign(swing) * openDegrees * Math.PI / 180;
    const initial = closed + Math.atan2(Math.sin(measured - closed), Math.cos(measured - closed));
    const hull = collisionMesh(object, paneMeshes, inverse);
    hull.name = object.name + ' / Frame collision';
    hull.matrixAutoUpdate = false;
    hull.matrixWorldAutoUpdate = false;
    hull.matrixWorld.copy(object.matrixWorld);
    hull.geometry.computeBoundingBox();
    doors.push({
      object, hinge, closed, swing, leafDirection, width: leafDirection < 0 ? -minX : maxX,
      meshes, hull, angle: initial, target: initial, open: Math.abs(initial - closed) > 0.02,
    });
  });
  return doors;
}

function overlapsDoor(feet, door, angle) {
  if (Math.abs(feet.y - door.hinge.y) > 0.82) {
    return false;
  }
  const x = feet.x - door.hinge.x;
  const z = feet.z - door.hinge.z;
  const ux = Math.cos(angle) * door.leafDirection;
  const uz = -Math.sin(angle) * door.leafDirection;
  const reach = Math.max(0, Math.min(door.width, x * ux + z * uz));
  return (x - reach * ux) ** 2 + (z - reach * uz) ** 2 < (playerRadius + 0.033) ** 2;
}

export function stepDoors(doorList, feet, seconds) {
  for (const door of doorList) {
    const step = 3.4 * seconds;
    const angle = door.angle + Math.max(-step, Math.min(step, door.target - door.angle));
    if (door.angle === angle) {
      continue;
    }
    const blocked = Array.isArray(feet) ? feet.some(point => overlapsDoor(point, door, angle))
      : overlapsDoor(feet, door, angle);
    if (!blocked) {
      door.angle = angle;
      door.object.rotation.set(0, angle, 0);
      door.object.updateMatrixWorld(true);
    }
  }
}

export class WalkingBody {
  constructor(mesh, doors = [], roomPhysics) {
    this.mesh = mesh;
    this.doors = doors;
    this.roomPhysics = roomPhysics;
    this.feet = new Vector3();
    this.direction = new Vector3();
    this.origin = new Vector3();
    this.target = new Vector3();
    this.floorNormal = new Vector3();
    this.ray = new Raycaster();
    this.hits = [];
    this.verticalVelocity = 0;
    this.grounded = true;
    this.airProbeHeights = [0.06, ...probeHeights, 1.72];
    this.headOffsets = [[0, 0], [playerRadius, 0], [-playerRadius, 0],
      [0, playerRadius], [0, -playerRadius]];
  }

  place(x, y, z) {
    this.feet.set(x, y, z);
    this.feet.y = this.floor(x, y, z, 0.6) ?? y;
    this.verticalVelocity = 0;
    this.grounded = true;
  }

  jump() {
    if (!this.grounded) {
      return;
    }
    this.verticalVelocity = 4.3;
    this.grounded = false;
  }

  update(seconds) {
    if (seconds <= 0) {
      return;
    }
    if (this.grounded) {
      const support = this.floor(this.feet.x, this.feet.y, this.feet.z, 0.08);
      if (support !== undefined && support >= this.feet.y - 0.03) {
        return;
      }
      this.grounded = false;
      this.verticalVelocity = 0;
    }
    const steps = Math.max(1, Math.ceil(seconds * 90));
    const dt = seconds / steps;
    for (let i = 0; i < steps && !this.grounded; i++) {
      const rise = this.verticalVelocity * dt - 6.75 * dt * dt;
      this.verticalVelocity -= 13.5 * dt;
      if (rise > 0) {
        this.direction.set(0, 1, 0);
        let clearance = rise;
        for (const [x, z] of this.headOffsets) {
          this.origin.set(this.feet.x + x, this.feet.y + 1.74, this.feet.z + z);
          this.ray.set(this.origin, this.direction);
          this.ray.near = 0;
          this.ray.far = rise + 0.015;
          this.ray.firstHitOnly = true;
          this.hits.length = 0;
          this.ray.intersectObject(this.mesh, false, this.hits);
          if (this.hits.length) {
            clearance = Math.min(clearance, Math.max(0, this.hits[0].distance - 0.015));
          }
        }
        this.feet.y += clearance;
        if (clearance < rise) {
          this.verticalVelocity = 0;
        }
      } else {
        const floor = this.floor(this.feet.x, this.feet.y, this.feet.z, -rise + 0.02);
        if (floor !== undefined && floor <= this.feet.y + 0.002 && this.feet.y + rise <= floor) {
          this.feet.y = floor;
          this.verticalVelocity = 0;
          this.grounded = true;
        } else {
          this.feet.y += rise;
        }
      }
    }
  }

  floor(x, y, z, drop) {
    this.origin.set(x, y + stepHeight, z);
    this.hits.length = 0;
    this.ray.set(this.origin, down);
    this.ray.near = 0.001;
    this.ray.far = stepHeight + drop;
    // The stack includes rails and reversed faces. Look for a walkable top.
    this.ray.firstHitOnly = false;
    this.ray.propFloor = true;
    this.ray.intersectObject(this.mesh, false, this.hits);
    this.ray.propFloor = false;
    const top = this.hits.find((hit) => (hit.object === this.mesh || hit.object.userData.prop || /DESTRUCT_HULL_/.test(hit.object.name))
      && this.floorNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y > 0.43);
    return top?.point.y;
  }

  obstacle(direction, distance, floor) {
    for (const side of probeSides) {
      const sideOffset = side * playerRadius;
      const reach = Math.sqrt(playerRadius ** 2 - sideOffset ** 2);
      for (const height of this.grounded ? probeHeights : this.airProbeHeights) {
        this.origin.set(
          this.feet.x + direction.z * sideOffset,
          Math.max(this.feet.y, floor) + height,
          this.feet.z - direction.x * sideOffset,
        );
        this.hits.length = 0;
        this.ray.set(this.origin, direction);
        this.ray.near = 0.002;
        this.ray.far = distance + reach;
        this.ray.firstHitOnly = true;
        this.ray.intersectObject(this.mesh, false, this.hits);
        if (this.hits.length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  attempt(dx, dz, speed) {
    const distance = Math.hypot(dx, dz);
    if (distance < 0.00001) {
      return false;
    }
    const x = this.feet.x + dx;
    const z = this.feet.z + dz;
    const floor = this.grounded ? this.floor(x, this.feet.y, z, 0.42) : this.feet.y;
    if (floor === undefined || (!this.grounded && this.floor(x, this.feet.y, z, 12) === undefined)) {
      return false;
    }
    this.target.set(x, floor, z);
    if (this.doors.some((door) => !door.hull && overlapsDoor(this.target, door, door.angle))) {
      return false;
    }
    this.direction.set(dx / distance, 0, dz / distance);
    const blockedByProp = this.roomPhysics?.blocksMovement(this.target, this.direction, speed);
    if (blockedByProp || this.obstacle(this.direction, distance, floor)) {
      return false;
    }
    this.feet.copy(this.target);
    return true;
  }

  walk(dx, dz, speed = 0) {
    // Small slices preserve consistent collision at low frame rates.
    const count = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.035));
    const x = dx / count;
    const z = dz / count;
    for (let i = 0; i < count; i++) {
      if (!this.attempt(x, z, speed)) {
        if (Math.abs(x) >= Math.abs(z)) {
          this.attempt(x, 0, speed);
          this.attempt(0, z, speed);
        } else {
          this.attempt(0, z, speed);
          this.attempt(x, 0, speed);
        }
      }
    }
  }
}
