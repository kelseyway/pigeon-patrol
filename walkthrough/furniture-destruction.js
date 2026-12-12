import {
  Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, MathUtils, Matrix3, Mesh,
  MeshBasicMaterial, Quaternion, Raycaster, Vector3,
} from 'three';
import { hideTriangles, restoreTriangles } from './furniture-geometry.js';

const maxRemnantDraws = 192;
const cellSize = 4;
const gravity = 9.8;
const fragmentSize = 0.8;
const supportDirections = [];
for (const x of [-1, 0, 1]) {
  for (const y of [-1, 0, 1]) {
    for (const z of [-1, 0, 1]) {
      if (x || y || z) {
        supportDirections.push(new Vector3(x, y, z));
      }
    }
  }
}

function clipPolygon(polygon, axis, edge, greater) {
  const result = [];
  let previous = polygon.at(-1);
  let previousInside = greater ? previous[axis] >= edge : previous[axis] <= edge;
  for (const current of polygon) {
    const inside = greater ? current[axis] >= edge : current[axis] <= edge;
    if (inside !== previousInside) {
      const fraction = (edge - previous[axis]) / (current[axis] - previous[axis]);
      result.push(previous.map((value, i) => value + (current[i] - value) * fraction));
    }
    if (inside) {
      result.push(current);
    }
    previous = current;
    previousInside = inside;
  }
  return result;
}

export const destructionHullId = (object) => {
  const match = object.name.match(/DESTRUCT_HULL_(\d+)/);
  return match ? Number(match[1]) : undefined;
};

export function createFurnitureDestruction(scene, model, metadata, hulls = new Map(), { headless = false } = {}) {
  const records = new Map();
  const useProps = Boolean(metadata.physics_props?.length);
  const movingHulls = new Set(metadata.collision_boxes_blender_m
    .filter(entry => entry.prop_body).map(entry => entry.destruction_id));
  const changed = new Map();
  const chunks = [];
  const pending = [];
  const networkChanges = [];
  const remnants = [];
  const attachedSurfaces = [];
  const hullMaterial = new MeshBasicMaterial({ side: DoubleSide });
  const hullCells = new Map();
  const candidates = new Set();
  const point = new Vector3();
  const vertex = new Vector3();
  const normal = new Vector3();
  const normalMatrix = new Matrix3();
  const ray = new Raycaster();
  const direction = new Vector3();
  const rotation = new Quaternion();
  const originCopy = new Vector3();
  let collider;
  let revision = 0;
  let remnantDraws = 0;

  for (const item of metadata.destructible_furniture ?? []) {
    const [low, high] = item.bounds_blender_xyz_m;
    const bounds = new Box3(new Vector3(low[0], low[2], -high[1]), new Vector3(high[0], high[2], -low[1]));
    records.set(item.id, {
      ...item, bounds, parts: [], destroyed: false, root: null,
      hulls: movingHulls.has(item.id) ? [] : hulls.get(item.id) ?? [],
      floor: low[2] > metadata.levels[1].elevation_m * 0.6 ? metadata.levels[1].elevation_m : 0,
    });
  }
  model.traverse((object) => {
    const own = records.get(object.userData.destruction_id);
    if (own && object.userData.physics_body) {
      own.root = object;
    }
    if (own && object.userData.asset === 'Breakable pane' && !object.userData.prop_id) {
      attachedSurfaces.push(object);
      return;
    }
    if (!object.isMesh) {
      return;
    }
    const uv = object.geometry.attributes.uv1;
    if (!uv) {
      return;
    }
    const geometry = object.geometry;
    const index = geometry.index;
    const count = index?.count ?? geometry.attributes.position.count;
    const pieces = new Map();
    for (let i = 0; i < count; i += 3) {
      const vertex = index ? index.getX(i) : i;
      const prop = Math.round(uv.getY(vertex) * 65535);
      if (useProps && prop > 0 && prop <= metadata.physics_props.length) {
        continue;
      }
      const id = Math.round(uv.getX(vertex) * 65535);
      if (!records.has(id)) {
        continue;
      }
      if (!pieces.has(id)) {
        pieces.set(id, []);
      }
      pieces.get(id).push(i);
    }
    for (const [id, triangles] of pieces) {
      records.get(id).parts.push({ object, geometry, triangles });
    }
  });
  for (const record of records.values()) {
    for (const hull of record.hulls) {
      hull.material = hullMaterial;
      hull.geometry.computeBoundingBox();
      const bounds = hull.geometry.boundingBox.clone().applyMatrix4(hull.matrixWorld);
      hull.userData.destructionBounds = bounds;
      for (let x = Math.floor(bounds.min.x / cellSize); x <= Math.floor(bounds.max.x / cellSize); x++) {
        for (let z = Math.floor(bounds.min.z / cellSize); z <= Math.floor(bounds.max.z / cellSize); z++) {
          const key = x + ':' + z;
          if (!hullCells.has(key)) {
            hullCells.set(key, new Set());
          }
          hullCells.get(key).add(record);
        }
      }
    }
  }

  function removeRemnant(remnant) {
    for (const chunk of remnant.chunks) {
      scene.remove(chunk.root);
      for (const mesh of chunk.root.children) {
        mesh.geometry.dispose();
      }
      const i = chunks.indexOf(chunk);
      if (i !== -1) {
        chunks.splice(i, 1);
      }
    }
    remnantDraws -= remnant.draws;
  }

  function removeFurniture(record, origin, radius, seed) {
    if (headless) {
      networkChanges.push([record.id, ...origin, radius, seed]);
    } else {
      hideTriangles(record.parts, changed);
      if (origin) {
        pending.push({ record, origin: origin.clone(), radius, seed });
      }
    }
    record.destroyed = true;
    for (const surface of attachedSurfaces) {
      if (surface.userData.destruction_id === record.id) {
        surface.visible = false;
      }
    }
    revision++;
  }

  function breakFurniture(record, origin, radius, seed) {
    if (seed !== undefined) {
      MathUtils.seededRandom(seed);
    }
    const random = seed === undefined ? Math.random : MathUtils.seededRandom;
    const bounds = record.root ? new Box3().setFromObject(record.root) : record.bounds;
    const base = bounds.min.toArray();
    const triangle = Array.from({ length: 3 }, () => Array(8).fill(0));
    const low = [0, 0, 0];
    const high = [0, 0, 0];
    const pieces = new Map();

    function append(cell, material, a, b, c) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5;
      if (area < 0.0000001) {
        return;
      }
      const key = cell + ':' + material.uuid;
      let piece = pieces.get(key);
      if (!piece) {
        piece = { cell, material, area: 0, position: [], normal: [], uv: [], bounds: new Box3() };
        pieces.set(key, piece);
      }
      piece.area += area;
      for (let corner = 0; corner < 3; corner++) {
        const vertexData = corner === 0 ? a : corner === 1 ? b : c;
        vertex.set(vertexData[0], vertexData[1], vertexData[2]);
        piece.position.push(vertex.x, vertex.y, vertex.z);
        piece.bounds.expandByPoint(vertex);
        normal.set(vertexData[3], vertexData[4], vertexData[5]).normalize();
        piece.normal.push(normal.x, normal.y, normal.z);
        piece.uv.push(vertexData[6], vertexData[7]);
      }
    }

    for (const { object, geometry, triangles } of record.parts) {
      object.updateWorldMatrix(true, false);
      normalMatrix.getNormalMatrix(object.matrixWorld);
      const positions = geometry.attributes.position;
      const normals = geometry.attributes.normal;
      const uvs = geometry.attributes.uv;
      const index = geometry.index;
      const multipleMaterials = Array.isArray(object.material);
      for (const offset of triangles) {
        for (let corner = 0; corner < 3; corner++) {
          const i = index ? index.getX(offset + corner) : offset + corner;
          vertex.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld);
          normal.set(0, 1, 0);
          if (normals) {
            normal.fromBufferAttribute(normals, i).applyNormalMatrix(normalMatrix);
          }
          const data = triangle[corner];
          data[0] = vertex.x; data[1] = vertex.y; data[2] = vertex.z;
          data[3] = normal.x; data[4] = normal.y; data[5] = normal.z;
          data[6] = uvs ? uvs.getX(i) : 0; data[7] = uvs ? uvs.getY(i) : 0;
        }
        const materialIndex = multipleMaterials
          ? geometry.groups.find(g => offset >= g.start && offset < g.start + g.count)?.materialIndex ?? 0 : 0;
        const material = multipleMaterials ? object.material[materialIndex] : object.material;
        for (let axis = 0; axis < 3; axis++) {
          low[axis] = Math.floor((Math.min(triangle[0][axis], triangle[1][axis], triangle[2][axis]) - base[axis]) / fragmentSize);
          high[axis] = Math.max(low[axis], Math.floor((Math.max(triangle[0][axis], triangle[1][axis], triangle[2][axis]) - base[axis] - 0.000001) / fragmentSize));
        }
        if (low[0] === high[0] && low[1] === high[1] && low[2] === high[2]) {
          append(low[0] + ':' + low[1] + ':' + low[2], material, triangle[0], triangle[1], triangle[2]);
          continue;
        }
        for (let x = low[0]; x <= high[0]; x++) {
          for (let y = low[1]; y <= high[1]; y++) {
            for (let z = low[2]; z <= high[2]; z++) {
              const cell = [x, y, z];
              let polygon = triangle;
              for (let axis = 0; axis < 3 && polygon.length >= 3; axis++) {
                polygon = clipPolygon(polygon, axis, base[axis] + cell[axis] * fragmentSize, true);
                if (polygon.length >= 3) {
                  polygon = clipPolygon(polygon, axis, base[axis] + (cell[axis] + 1) * fragmentSize, false);
                }
              }
              for (let i = 1; i < polygon.length - 1; i++) {
                append(cell.join(':'), material, polygon[0], polygon[i], polygon[i + 1]);
              }
            }
          }
        }
      }
    }
    // Retain visible surface area rather than favoring high-poly screws over broad tabletops.
    const selected = [...pieces.values()].sort((a, b) => b.area - a.area).slice(0, 20);
    const remnant = { chunks: [], draws: selected.length };
    const cells = new Map();
    for (const piece of selected) {
      let chunk = cells.get(piece.cell);
      if (!chunk) {
        chunk = { root: new Group(), bounds: new Box3(), pieces: [] };
        cells.set(piece.cell, chunk);
      }
      chunk.bounds.union(piece.bounds);
      chunk.pieces.push(piece);
    }
    for (const chunk of cells.values()) {
      const pivot = chunk.bounds.getCenter(new Vector3());
      chunk.root.position.copy(pivot);
      chunk.root.name = 'Furniture remnant / ' + record.name;
      chunk.support = supportDirections.map(() => new Vector3());
      const supportScores = supportDirections.map(() => -Infinity);
      for (const piece of chunk.pieces) {
        const geometry = new BufferGeometry();
        for (let i = 0; i < piece.position.length; i += 3) {
          piece.position[i] -= pivot.x;
          piece.position[i + 1] -= pivot.y;
          piece.position[i + 2] -= pivot.z;
          vertex.fromArray(piece.position, i);
          for (let d = 0; d < supportDirections.length; d++) {
            const score = vertex.dot(supportDirections[d]);
            if (score > supportScores[d]) {
              supportScores[d] = score;
              chunk.support[d].copy(vertex);
            }
          }
        }
        geometry.setAttribute('position', new Float32BufferAttribute(piece.position, 3));
        if (piece.normal.length) {
          geometry.setAttribute('normal', new Float32BufferAttribute(piece.normal, 3));
        } else {
          geometry.computeVertexNormals();
        }
        if (piece.uv.length) {
          geometry.setAttribute('uv', new Float32BufferAttribute(piece.uv, 2));
        }
        geometry.computeBoundingSphere();
        const mesh = new Mesh(geometry, piece.material);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        chunk.root.add(mesh);
      }
      const distance = pivot.distanceTo(origin);
      const force = Math.max(0.25, 1 - distance / radius);
      direction.copy(pivot).sub(origin);
      direction.y = 0;
      if (direction.lengthSq() < 0.01) {
        direction.set(random() - 0.5, 0, random() - 0.5);
      }
      chunk.velocity = direction.normalize().multiplyScalar(1.3 + force * 3.5);
      chunk.velocity.y = 1.8 + force * 2.2;
      chunk.spin = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      chunk.rate = 1.2 + random() * 3;
      chunk.floor = record.floor;
      chunk.age = 0;
      chunk.settled = false;
      delete chunk.pieces;
      scene.add(chunk.root);
      chunks.push(chunk);
      remnant.chunks.push(chunk);
    }
    remnants.push(remnant);
    remnantDraws += remnant.draws;
    while (remnantDraws > maxRemnantDraws && remnants.length > 1) {
      removeRemnant(remnants.shift());
    }
    revision++;
  }

  return {
    get revision() { return revision; },
    get destroyedCount() { return [...records.values()].filter(record => record.destroyed).length; },
    get remnantCount() { return chunks.length; },
    bindCollider(mesh) { collider = mesh; },
    fixedHulls() {
      return [...records.values()].flatMap(record => record.hulls.map(hull => ({ hull, record })));
    },
    hideProp(parts) { hideTriangles(parts, changed); },
    isDestroyed(value) {
      if (typeof value === 'number') {
        return records.get(value)?.destroyed ?? false;
      }
      for (let object = value; object; object = object.parent) {
        const record = records.get(object.userData.destruction_id);
        if (record) {
          return record.destroyed;
        }
      }
      return false;
    },
    raycast(cast, hits) {
      const near = Number.isFinite(cast.far) && cast.far < 3;
      candidates.clear();
      if (near) {
        const start = cast.ray.origin;
        point.copy(cast.ray.direction).multiplyScalar(cast.far).add(start);
        for (let x = Math.floor(Math.min(start.x, point.x) / cellSize); x <= Math.floor(Math.max(start.x, point.x) / cellSize); x++) {
          for (let z = Math.floor(Math.min(start.z, point.z) / cellSize); z <= Math.floor(Math.max(start.z, point.z) / cellSize); z++) {
            for (const record of hullCells.get(x + ':' + z) ?? []) {
              candidates.add(record);
            }
          }
        }
      }
      for (const record of near ? candidates : records.values()) {
        if (record.destroyed) {
          continue;
        }
        for (const hull of record.hulls) {
          if (cast.ray.intersectsBox(hull.userData.destructionBounds)) {
            hull.raycast(cast, hits);
          }
        }
      }
    },
    takeNetworkState(full) {
      return full ? [...records.values()].filter(record => record.destroyed).map(record => [record.id])
        : networkChanges.splice(0);
    },
    applyNetworkState(changes) {
      for (const [id, x, y, z, radius, seed] of changes) {
        const record = records.get(id);
        if (record && !record.destroyed) {
          removeFurniture(record, x === undefined ? null : originCopy.set(x, y, z), radius, seed);
        }
      }
    },
    explode(origin, radius = 4, clearLine, seed) {
      originCopy.copy(origin);
      let count = 0;
      for (const record of records.values()) {
        if (record.destroyed || !record.parts.length || Math.abs(origin.y - record.floor) > 3) {
          continue;
        }
        const bounds = record.root ? new Box3().setFromObject(record.root) : record.bounds;
        bounds.clampPoint(origin, point);
        if (point.distanceTo(origin) > radius || (clearLine && !clearLine(origin, point, record.id))) {
          continue;
        }
        removeFurniture(record, originCopy, radius, seed === undefined ? undefined : (seed + record.id) >>> 0);
        count++;
      }
      return count;
    },
    update(dt, feet) {
      const step = Math.min(dt, 0.05);
      const deadline = performance.now() + 4;
      while (step > 0 && pending.length && performance.now() < deadline) {
        const blast = pending.shift();
        breakFurniture(blast.record, blast.origin, blast.radius, blast.seed);
      }
      for (const chunk of chunks) {
        chunk.root.visible = Math.abs(feet.y - chunk.floor) < 2.7;
        if (chunk.settled || step <= 0) {
          continue;
        }
        chunk.age += step;
        chunk.velocity.y -= gravity * step;
        const distance = chunk.velocity.length() * step;
        if (collider && distance > 0.005) {
          direction.copy(chunk.velocity).normalize();
          ray.set(chunk.root.position, direction);
          ray.near = 0.02;
          ray.far = distance + 0.06;
          ray.firstHitOnly = true;
          const hit = ray.intersectObject(collider, false)[0];
          if (hit) {
            normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
            chunk.velocity.reflect(normal).multiplyScalar(0.32);
          }
        }
        chunk.root.position.addScaledVector(chunk.velocity, step);
        rotation.setFromAxisAngle(chunk.spin, chunk.rate * step);
        chunk.root.quaternion.premultiply(rotation);
        let bottom = Infinity;
        for (const support of chunk.support) {
          bottom = Math.min(bottom, point.copy(support).applyQuaternion(chunk.root.quaternion).y);
        }
        if (chunk.root.position.y + bottom <= chunk.floor + 0.012) {
          chunk.root.position.y = chunk.floor + 0.012 - bottom;
          chunk.velocity.y = chunk.velocity.y < -0.6 ? -chunk.velocity.y * 0.22 : 0;
          chunk.velocity.x *= Math.exp(-step * 9);
          chunk.velocity.z *= Math.exp(-step * 9);
          chunk.rate *= Math.exp(-step * 6);
          if (chunk.age > 1.8 && chunk.velocity.lengthSq() < 0.05 && chunk.rate < 0.12) {
            // Once motion stops, use every remaining vertex for exact floor contact.
            let lowest = Infinity;
            for (const mesh of chunk.root.children) {
              const positions = mesh.geometry.attributes.position;
              for (let i = 0; i < positions.count; i++) {
                lowest = Math.min(lowest, point.fromBufferAttribute(positions, i).applyQuaternion(chunk.root.quaternion).y);
              }
            }
            chunk.root.position.y = chunk.floor + 0.012 - lowest;
            chunk.settled = true;
            chunk.root.updateMatrixWorld(true);
            chunk.root.matrixAutoUpdate = false;
          }
        }
      }
    },
    reset() {
      pending.length = networkChanges.length = 0;
      restoreTriangles(changed);
      for (const record of records.values()) {
        record.destroyed = false;
      }
      for (const remnant of remnants) {
        removeRemnant(remnant);
      }
      remnants.length = 0;
      revision++;
    },
  };
}
