import {
  BoxGeometry, CanvasTexture, CapsuleGeometry, CylinderGeometry, Group, MathUtils, Mesh, MeshStandardMaterial,
  SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3,
} from 'three';
import { createAlleyShotgunModel } from './alley-shotgun.js';

const colors = [0xb57a3b, 0x467f96];
const uniform = colors.map(color => new MeshStandardMaterial({ color, roughness: .83 }));
const vest = new MeshStandardMaterial({ color: 0x313840, roughness: .84 });
const rubber = new MeshStandardMaterial({ color: 0x25252a, roughness: .97 });
const face = new MeshStandardMaterial({ color: 0xa77f63, roughness: .80 });
const helmet = new MeshStandardMaterial({ color: 0x454846, roughness: .76 });
const visor = new MeshStandardMaterial({ color: 0x18222a, roughness: .42, metalness: .42 });
const metal = new MeshStandardMaterial({ color: 0x33383b, roughness: .56, metalness: .48 });
const block = new BoxGeometry();
const joint = new CapsuleGeometry(.5, .65, 6, 8);
const launcherTube = new CylinderGeometry(.5, .5, 1, 12).rotateX(Math.PI / 2);
const weaponLength = { sidearm: .54, compact: .74, carbine: 1, scatter: 1.19, bazooka: 1 };
const ball = new SphereGeometry(.5, 12, 10);

function piece(parent, geometry, material, x, y, z, w, h, d) {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

function nameplate(name, team) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 52;
  const context = canvas.getContext('2d');
  context.fillStyle = team ? '#14262ebf' : '#382616bf';
  context.fillRect(0, 6, 256, 40);
  context.fillStyle = '#fff1dc';
  context.font = '600 23px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(name, 128, 26, 236);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteMaterial({ map, transparent: true, depthWrite: false }));
  sprite.position.y = 2.02;
  sprite.scale.set(.79, .16, 1);
  return sprite;
}

function playerModel(player) {
  const root = new Group();
  const torso = new Group();
  root.add(torso);
  torso.position.y = 1.13;
  piece(torso, joint, uniform[player.team], 0, .04, 0, .53, .34, .34);
  piece(torso, block, vest, 0, -.02, -.065, .45, .39, .33);
  piece(torso, block, uniform[player.team], 0, .015, -.24, .32, .075, .014);
  for (const x of [-.135, -.048, .05, .14]) {
    piece(torso, block, rubber, x, -.145, -.246, .077, .135, .055);
  }
  piece(torso, block, vest, 0, -.025, .16, .33, .32, .17);
  piece(torso, block, rubber, 0, -.27, .02, .38, .10, .28);
  const head = new Group();
  head.position.set(0, .46, -.014);
  torso.add(head);
  piece(head, ball, face, 0, 0, 0, .26, .29, .25);
  piece(head, ball, helmet, 0, .061, .018, .31, .28, .30);
  piece(head, block, visor, 0, .013, -.126, .243, .083, .052);
  piece(head, block, rubber, 0, -.065, -.095, .22, .09, .10);
  const weapon = new Group();
  torso.add(weapon);
  weapon.position.set(.19, .01, -.37);
  const primary = new Group();
  weapon.add(primary);
  const upper = piece(primary, block, metal, 0, 0, -.19, .083, .095, .40);
  piece(primary, block, visor, 0, -.082, -.11, .076, .12, .13);
  piece(primary, block, metal, 0, .053, -.43, .045, .046, .19);
  const launcher = new Group();
  weapon.add(launcher);
  piece(launcher, launcherTube, helmet, 0, .10, -.12, .17, .17, .78);
  piece(launcher, launcherTube, rubber, 0, .10, -.50, .20, .20, .08);
  launcher.visible = false;
  const legs = [];
  for (const sign of [-1, 1]) {
    const leg = new Group();
    leg.position.set(sign * .115, .85, .018);
    root.add(leg);
    piece(leg, joint, uniform[player.team], 0, -.206, 0, .183, .24, .19);
    piece(leg, block, vest, 0, -.425, -.04, .16, .12, .13);
    piece(leg, joint, uniform[player.team], 0, -.607, .012, .149, .25, .15);
    piece(leg, block, rubber, 0, -.794, -.057, .17, .11, .26);
    legs.push(leg);
    const arm = new Group();
    arm.position.set(sign * .245, .12, .005);
    arm.rotation.x = -1.26;
    torso.add(arm);
    piece(arm, joint, uniform[player.team], 0, -.18, 0, .18, .22, .20);
    piece(arm, joint, uniform[player.team], sign * -.06, -.39, -.06, .148, .16, .15);
    piece(arm, ball, rubber, sign * -.085, -.54, -.06, .15, .15, .16);
  }
  const plate = nameplate(player.name, player.team);
  root.add(plate);
  return {
    root, head, weapon, primary, launcher, upper, legs, plate,
    target: new Vector3().fromArray(player.p), yaw: player.yaw, pitch: 0,
    spawn: player.spawn, step: 0, alive: true, fireTime: 0,
  };
}

export function createMatchAvatars(scene) {
  const avatars = new Map();

  function remove(id, avatar) {
    scene.remove(avatar.root);
    avatar.plate.material.map.dispose();
    avatar.plate.material.dispose();
    avatar.shotgun?.traverse(part => part.geometry?.dispose());
    avatars.delete(id);
  }

  return {
    receive(players, self) {
      const ids = new Set();
      for (const player of players) {
        if (player.id === self) {
          continue;
        }
        ids.add(player.id);
        let avatar = avatars.get(player.id);
        if (!avatar) {
          avatar = playerModel(player);
          avatar.root.position.copy(avatar.target);
          avatar.root.rotation.y = player.yaw;
          avatars.set(player.id, avatar);
          scene.add(avatar.root);
        }
        avatar.target.fromArray(player.p);
        avatar.alive = Boolean(player.health);
        avatar.yaw = player.yaw;
        avatar.pitch = player.pitch;
        const hasShotgunEquipped = player.weapon === 'alleyShotgun';
        if (hasShotgunEquipped && !avatar.shotgun) {
          avatar.shotgun = createAlleyShotgunModel().root;
          avatar.weapon.add(avatar.shotgun);
        }
        if (avatar.shotgun) avatar.shotgun.visible = hasShotgunEquipped;
        avatar.launcher.visible = player.weapon === 'bazooka';
        avatar.primary.visible = !avatar.launcher.visible && !hasShotgunEquipped;
        avatar.weapon.scale.z = weaponLength[player.weapon] ?? 1;
        avatar.upper.scale.y = player.weapon === 'scatter' ? .13 : .095;
        if (avatar.spawn !== player.spawn) {
          avatar.spawn = player.spawn;
          avatar.root.position.copy(avatar.target);
        }
      }
      for (const [id, avatar] of avatars) {
        if (!ids.has(id)) {
          remove(id, avatar);
        }
      }
    },
    move(changes) {
      for (const [id, x, y, z, yaw, pitch] of changes) {
        const avatar = avatars.get(id);
        if (avatar) {
          avatar.target.set(x, y, z);
          avatar.yaw = yaw;
          avatar.pitch = pitch;
        }
      }
    },
    fire(id) {
      const avatar = avatars.get(id);
      if (avatar) {
        avatar.fireTime = .11;
      }
    },
    update(dt, camera) {
      const blend = 1 - Math.exp(-dt * 19);
      for (const avatar of avatars.values()) {
        const { root, legs, target } = avatar;
        const speed = Math.min(1, root.position.distanceTo(target) * 5.4);
        root.position.lerp(target, blend);
        const heading = MathUtils.euclideanModulo(avatar.yaw - root.rotation.y + Math.PI, 2 * Math.PI) - Math.PI;
        root.rotation.y += heading * blend;
        avatar.head.rotation.x = avatar.pitch * .78;
        avatar.weapon.rotation.x = avatar.pitch * .72 - avatar.fireTime;
        avatar.fireTime = Math.max(0, avatar.fireTime - dt);
        avatar.step += dt * (4 + 10 * speed);
        legs[0].rotation.x = Math.sin(avatar.step) * .48 * speed;
        legs[1].rotation.x = -legs[0].rotation.x;
        root.visible = avatar.alive && Math.abs(root.position.y + 1.3 - camera.position.y) < 3.5
          && root.position.distanceToSquared(camera.position) < 44 ** 2;
      }
    },
    clear() {
      for (const [id, avatar] of avatars) {
        remove(id, avatar);
      }
    },
  };
}
