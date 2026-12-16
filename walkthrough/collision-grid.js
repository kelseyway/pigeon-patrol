// Index world-space bounds on the office floor plan. Precise tests still use the 3D hulls.
export function createCollisionGrid(cellSize) {
  const cells = new Map();
  const ranges = new WeakMap();
  const candidates = new Set();
  const empty = [];

  function index(item, { min, max }) {
    const x0 = Math.floor(min.x / cellSize);
    const z0 = Math.floor(min.z / cellSize);
    const x1 = Math.floor(max.x / cellSize);
    const z1 = Math.floor(max.z / cellSize);
    const previous = ranges.get(item);
    if (previous) {
      if (previous.x0 === x0 && previous.x1 === x1 && previous.z0 === z0 && previous.z1 === z1) {
        return;
      }
      for (const key of previous.keys) {
        const cell = cells.get(key);
        cell.delete(item);
        if (!cell.size) {
          cells.delete(key);
        }
      }
    }

    const keys = [];
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const key = x + ',' + z;
        if (!cells.has(key)) {
          cells.set(key, new Set());
        }
        cells.get(key).add(item);
        keys.push(key);
      }
    }
    ranges.set(item, { x0, z0, x1, z1, keys });
  }

  // Consume the result before the next query. Most walking probes stay in one cell.
  function nearby(minX, minZ, maxX, maxZ) {
    const x0 = Math.floor(minX / cellSize);
    const z0 = Math.floor(minZ / cellSize);
    const x1 = Math.floor(maxX / cellSize);
    const z1 = Math.floor(maxZ / cellSize);
    if (x0 === x1 && z0 === z1) {
      return cells.get(x0 + ',' + z0) ?? empty;
    }

    candidates.clear();
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        for (const item of cells.get(x + ',' + z) ?? empty) {
          candidates.add(item);
        }
      }
    }
    return candidates;
  }

  return { index, nearby };
}
