import { Vector3 } from 'three';
import { pigeonStandHeight as groundCenter } from './pigeon-variants.js';
import { eyeHeight, playerRadius } from './physics.js';

const spacing = .66;
const layers = [.09, .24, .425];
const radius = .30;
const up = new Vector3(0, 1, 0);
const down = new Vector3(0, -1, 0);
const compass = Array.from({ length: 8 }, (_, i) =>
  new Vector3(Math.sin(i * Math.PI / 4), 0, Math.cos(i * Math.PI / 4)));

export function createPigeonGround(zones, upper, contact, clearSegment, doors) {
  const probe = new Vector3();
  const from = new Vector3();
  const to = new Vector3();

  function supported(position) {
    probe.copy(position).y += .045;
    const hit = contact(probe, down, .31, false, 'all');
    return hit && Math.abs(hit.point.y - position.y + groundCenter) < .035;
  }

  function clear(position) {
    return supported(position) && layers.every(height => {
      probe.copy(position).y += height - groundCenter;
      return compass.every(direction => !contact(probe, direction, radius, false, 'all'));
    }) && !contact(position, up, .23, false, 'all');
  }

  function path(start, end) {
    return supported(end) && layers.every(height => {
      from.copy(start).y += height - groundCenter;
      to.copy(end).y += height - groundCenter;
      return clearSegment(from, to, false, 'all', radius, .19);
    });
  }

  function build(area, flockRoom) {
    const [west, east, south, north] = area.bounds;
    const floor = area.floor ? upper : 0;
    const grid = new Map();
    for (let i = 0; i <= (east - west - .72) / spacing; i++) {
      for (let j = 0; j <= (north - south - .72) / spacing; j++) {
        const position = new Vector3(west + .36 + i * spacing, floor + groundCenter,
          -(south + .36 + j * spacing));
        if (!clear(position)) {
          continue;
        }
        grid.set(i + ',' + j, { position, i, j, edges: [] });
      }
    }
    const nodes = [...grid.values()];
    if (flockRoom) return nodes;
    for (const node of nodes) {
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const next = grid.get((node.i + di) + ',' + (node.j + dj));
        if (next && path(node.position, next.position)) {
          node.edges.push(next);
          next.edges.push(node);
        }
      }
    }
    return nodes.filter(node => node.edges.length);
  }

  const caches = new Map();
  const alley = { name: 'Back alley', floor: 0, bounds: [-10.5, -7.3, 63.8, 68.8] };
  const bathroom = zones.find(area => area.floor === 0 && area.name === 'Toilets');
  const flockRooms = zones.filter(area => area.bounds && /\b(meeting|boardroom|office)\b/i.test(area.name)
    && !/passage|court/i.test(area.name));
  const corridors = zones.filter(area => area.bounds && /corridor|passage|connector/i.test(area.name));
  const flockAreas = new Set(flockRooms);
  const corridorAreas = new Set(corridors);

  function routes(area) {
    if (!caches.has(area)) {
      const flockRoom = flockAreas.has(area);
      caches.set(area, area === alley || area === bathroom || flockRoom || corridorAreas.has(area)
        ? build(area, flockRoom) : []);
    }
    return caches.get(area);
  }

  function entrances(area) {
    const [west, east, south, north] = area.bounds;
    const inside = point => point.x > west && point.x < east && -point.z > south && -point.z < north;
    const floor = area.floor ? upper : 0;
    return doors.flatMap(door => {
      if (door.object.userData.asset !== 'Door' || Math.abs(door.hinge.y - floor) > .1
        || door.width < 2 * playerRadius) return [];
      const along = new Vector3(Math.cos(door.closed), 0, -Math.sin(door.closed));
      const center = door.hinge.clone().addScaledVector(along, door.leafDirection * door.width / 2);
      const normal = new Vector3(-along.z, 0, along.x);
      const first = center.clone().addScaledVector(normal, .55);
      const second = center.clone().addScaledVector(normal, -.55);
      if (inside(first) === inside(second)) return [];
      const [entry, approach] = inside(first) ? [first, second] : [second, first];
      entry.y = approach.y = floor + groundCenter;
      if (!supported(entry) || !supported(approach)) return [];
      entry.y = approach.y = floor + eyeHeight;
      // Evaluate the doorway with its operable leaf open.
      return clearSegment(approach, entry, true, 'all', playerRadius) ? [entry] : [];
    });
  }

  const encounterCache = new Map();
  function encounters(area) {
    if (!encounterCache.has(area)) {
      encounterCache.set(area, entrances(area).flatMap(entry => {
        const visible = routes(area).filter(({ position }) =>
          position.distanceToSquared(entry) <= 3.8 ** 2 && clearSegment(entry, position, false, 'all', 0));
        return visible.flatMap(anchor => {
          const cluster = visible.filter(node => node.position.distanceToSquared(anchor.position) <= 1.35 ** 2)
            .sort((a, b) => a.position.distanceToSquared(anchor.position) - b.position.distanceToSquared(anchor.position));
          return cluster.length >= 5 ? [{ entry, nodes: cluster }] : [];
        });
      }));
    }
    return encounterCache.get(area);
  }

  return {
    clear,
    path,
    corridors,
    flockRooms,
    encounters,
    alley,
    bathroom,
    routes,
  };
}
