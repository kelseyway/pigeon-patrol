import { BufferGeometry } from 'three';

export function hideTriangles(parts, originals) {
  for (const { object, geometry, triangles } of parts) {
    if (!originals.has(object)) {
      const replacement = new BufferGeometry();
      for (const [name, attribute] of Object.entries(geometry.attributes)) {
        replacement.setAttribute(name, attribute);
      }
      replacement.setIndex(geometry.index?.clone()
        ?? Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
      replacement.groups = geometry.groups.map(group => ({ ...group }));
      replacement.boundingBox = geometry.boundingBox;
      replacement.boundingSphere = geometry.boundingSphere;
      replacement.drawRange = { ...geometry.drawRange };
      replacement.morphAttributes = geometry.morphAttributes;
      replacement.userData = { ...geometry.userData };
      originals.set(object, object.geometry);
      object.geometry = replacement;
    }
    const index = object.geometry.index;
    let start = triangles[0];
    let end = start;
    for (const triangle of triangles) {
      if (triangle > end + 24) {
        index.addUpdateRange(start, end - start);
        start = triangle;
      }
      index.setX(triangle, 0);
      index.setX(triangle + 1, 0);
      index.setX(triangle + 2, 0);
      end = triangle + 3;
    }
    index.addUpdateRange(start, end - start);
    index.needsUpdate = true;
  }
}

export function restoreTriangles(originals) {
  for (const [object, original] of originals) {
    for (const name of Object.keys(object.geometry.attributes)) {
      object.geometry.deleteAttribute(name);
    }
    object.geometry.dispose();
    object.geometry = original;
  }
  originals.clear();
}
