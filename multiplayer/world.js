import { readFile } from 'node:fs/promises';
import { Group, Mesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { installGalleryRoof } from '../walkthrough/gallery-roof.js';
import { collisionMesh, doorLeaves } from '../walkthrough/physics.js';
import { breakableId, createRoomPhysics } from '../walkthrough/room-physics.js';
import { createFurnitureDestruction, destructionHullId } from '../walkthrough/furniture-destruction.js';
import { createFlightMap } from '../walkthrough/pigeon-flight.js';

const root = new URL('../', import.meta.url);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

async function loadScene(file, stripTextures = false) {
  let glb = await readFile(new URL(file, root));
  if (stripTextures) {
    const length = glb.readUInt32LE(12);
    const document = JSON.parse(glb.toString('utf8', 20, 20 + length));
    delete document.images;
    delete document.textures;
    delete document.samplers;
    // Preserve geometry, node IDs and UV channels used by the collision code.
    document.materials = (document.materials ?? []).map(({ name }) => ({ name }));
    const json = Buffer.from(JSON.stringify(document));
    const padded = Math.ceil(json.length / 4) * 4;
    const binary = glb.subarray(20 + length);
    const header = Buffer.from(glb.subarray(0, 20));
    header.writeUInt32LE(20 + padded + binary.length, 8);
    header.writeUInt32LE(padded, 12);
    glb = Buffer.concat([header, json, Buffer.alloc(padded - json.length, 0x20), binary]);
  }
  return (await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '')).scene;
}

export async function loadWorldTemplate() {
  const [model, solid, layout] = await Promise.all([
    loadScene('office-browser.glb', true).catch(() => loadScene('office.glb', true)),
    loadScene('office-collision.glb'),
    readFile(new URL('scene-index.json', root), 'utf8'),
  ]);
  const metadata = JSON.parse(layout);
  installGalleryRoof(model, solid);
  const excluded = new Set();
  solid.traverse((object) => {
    if (object.isMesh && (breakableId(object) || destructionHullId(object))) {
      excluded.add(object);
    }
  });
  const structure = collisionMesh(solid, excluded);
  const spawnRoutes = [
    metadata.routes.level_1_lobby_to_main_corridor_blender_xyz_m,
    metadata.routes.level_1_circulation_blender_xyz_m.slice(1, 3).reverse(),
  ];
  const spawns = spawnRoutes.map(([[x, z, y], [towardX, towardZ]]) => ({
    position: new Vector3(x, y, -z),
    yaw: Math.atan2(x - towardX, towardZ - z),
  }));
  return async () => {
    const scene = new Group();
    const modelCopy = model.clone(true);
    scene.add(modelCopy);
    const doors = doorLeaves(modelCopy);
    const paneHulls = new Map();
    const furnitureHulls = new Map();
    const collision = new Mesh(structure.geometry, structure.material);
    collision.raycast = structure.raycast;
    const solids = solid.clone(true);
    solids.updateMatrixWorld(true);
    solids.traverse((object) => {
      if (!object.isMesh) {
        return;
      }
      const pane = breakableId(object);
      const furniture = destructionHullId(object);
      if (pane) {
        paneHulls.set(pane, object);
      }
      if (furniture) {
        if (!furnitureHulls.has(furniture)) {
          furnitureHulls.set(furniture, []);
        }
        furnitureHulls.get(furniture).push(object);
      }
    });
    const destruction = createFurnitureDestruction(scene, modelCopy, metadata, furnitureHulls, { headless: true });
    destruction.bindCollider(collision);
    const roomPhysics = await createRoomPhysics(scene, modelCopy, collision, paneHulls,
      metadata.levels[1].elevation_m, doors, destruction, metadata, { headless: true });
    const map = createFlightMap(collision, metadata, doors);
    return { collision, roomPhysics, doors, map, spawns, metadata };
  };
}
