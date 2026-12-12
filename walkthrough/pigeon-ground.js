import { Vector3 } from 'three';
import { pigeonStandHeight as groundCenter } from './pigeon-variants.js';
import { eyeHeight } from './physics.js';

const spacing = .66;
const layers = [.09, .24, .425];
const radius = .30;
const up = new Vector3(0, 1, 0);
const down = new Vector3(0, -1, 0);
const compass = Array.from({ length: 8 }, (_, i) =>
  new Vector3(Math.sin(i * Math.PI / 4), 0, Math.cos(i * Math.PI / 4)));

export function createPigeonGround(zones, metadata, upper, contact, clearSegment) {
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

  function build(area, meeting) {
    const [west, east, south, north] = area.bounds;
    const floor = area.floor ? upper : 0;
    const furniture = meeting ? (metadata.destructible_furniture ?? []).map(item => item.bounds_blender_xyz_m)
      .filter(([[x, z, y], [xx, zz, yy]]) =>
        x < east && xx > west && z < north && zz > south && y < floor + .8 && yy > floor + .32) : [];
    const grid = new Map();
    for (let i = 0; i <= (east - west - .72) / spacing; i++) {
      for (let j = 0; j <= (north - south - .72) / spacing; j++) {
        const position = new Vector3(west + .36 + i * spacing, floor + groundCenter,
          -(south + .36 + j * spacing));
        if (!clear(position)) {
          continue;
        }
        const nearFurniture = furniture.some(([[x, z], [xx, zz]]) =>
          position.x > x - .5 && position.x < xx + .5 && -position.z > z - .5 && -position.z < zz + .5);
        const under = nearFurniture && Boolean(contact(position, up, .81, false, 'all'));
        grid.set(i + ',' + j, { position, i, j, edges: [], nearFurniture, under });
      }
    }
    const nodes = [...grid.values()];
    for (const node of nodes) {
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const next = grid.get((node.i + di) + ',' + (node.j + dj));
        if (next && path(node.position, next.position)) {
          node.edges.push(next);
          next.edges.push(node);
        }
      }
    }
    if (meeting) {
      const standing = nodes.filter(({ position }) => {
        probe.copy(position).y += .24;
        return !contact(probe, up, eyeHeight - .37, false, 'all');
      });
      for (const node of nodes) {
        node.hide = node.nearFurniture && node.edges.length > 0 && standing.some(({ position }) => {
          const distance = position.distanceToSquared(node.position);
          if (distance < .4 ** 2 || distance > 2.2 ** 2) {
            return false;
          }
          probe.copy(position).y += eyeHeight - groundCenter;
          return clearSegment(probe, node.position, false, 'all', 0);
        });
      }
    }
    return nodes.filter(node => node.edges.length);
  }

  const caches = new Map();
  const alley = { name: 'Back alley', floor: 0, bounds: [-10.5, -7.3, 63.8, 68.8] };
  const hiding = zones.filter(area => area.bounds && /\b(meeting|boardroom)\b/i.test(area.name)
    && !/passage|court/i.test(area.name));
  const corridors = zones.filter(area => area.bounds && /corridor|passage|connector/i.test(area.name));
  const meetingAreas = new Set(hiding);
  const corridorAreas = new Set(corridors);

  function routes(area) {
    if (!caches.has(area)) {
      const meeting = meetingAreas.has(area);
      caches.set(area, area === alley || meeting || corridorAreas.has(area) ? build(area, meeting) : []);
    }
    return caches.get(area);
  }

  return {
    clear,
    path,
    corridors,
    hiding,
    alley,
    routes,
  };
}
