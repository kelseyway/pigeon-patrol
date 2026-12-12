import { Raycaster, Vector3 } from 'three';
import { bazooka } from './bazooka-rules.js';
import { arsenal } from './match-rules.js';

export const alleyShotgun = Object.freeze({
  name: 'Alley shotgun', capacity: 5, interval: .78, reload: 1.55,
  damage: 13, spread: .077, range: 15, pellets: 8,
  pumpStart: .13, pumpBack: .25, pumpEnd: .43,
});

export const alleyPickupPosition = Object.freeze(new Vector3(-8.997, .65, -64.766));
export const alleyPickupReach = 2.25;

export function weaponRules(weapon) {
  if (weapon === 'alleyShotgun') return alleyShotgun;
  return weapon === 'bazooka' ? bazooka : arsenal[weapon];
}

export function weaponSlot(weapon) {
  return { weapon, ammo: weaponRules(weapon).capacity, reloadAt: 0 };
}

export function activeWeaponSlot(loadout) {
  return loadout.bazookaEquipped ? loadout.bazooka : loadout[loadout.fieldSlot];
}

export function selectFieldWeapon(loadout, slot) {
  if (slot !== 'primary' && (slot !== 'shotgun' || !loadout.shotgun)) {
    return false;
  }
  loadout.fieldSlot = slot;
  loadout.bazookaEquipped = false;
  return true;
}

export function grantAlleyShotgun(loadout) {
  loadout.shotgun = weaponSlot('alleyShotgun');
  selectFieldWeapon(loadout, 'shotgun');
}

export function startWeaponReload(slot, now, duration = weaponRules(slot.weapon).reload) {
  if (slot.reloadAt || slot.ammo >= weaponRules(slot.weapon).capacity) {
    return false;
  }
  slot.reloadAt = now + duration;
  return true;
}

export function completeWeaponReload(slot, now) {
  if (slot?.reloadAt && now >= slot.reloadAt) {
    slot.ammo = weaponRules(slot.weapon).capacity;
    slot.reloadAt = 0;
  }
}

export function createAlleyPickupCheck(collider) {
  const ray = new Raycaster();
  ray.firstHitOnly = ray.roomProps = true;
  const heading = new Vector3();
  const hits = [];
  return (eye, forward) => {
    heading.subVectors(alleyPickupPosition, eye);
    const distance = heading.length();
    if (distance > alleyPickupReach || distance < .01 || heading.dot(forward) < distance * .65) {
      return false;
    }
    ray.set(eye, heading.divideScalar(distance));
    ray.near = .008;
    ray.far = distance - .005;
    hits.length = 0;
    ray.intersectObject(collider, false, hits);
    return hits.length === 0;
  };
}

export function createPelletPattern() {
  const up = new Vector3(0, 1, 0);
  const right = new Vector3();
  const vertical = new Vector3();
  const heading = new Vector3();
  return (forward, weapon, cast) => {
    right.crossVectors(forward, up).normalize();
    vertical.crossVectors(right, forward).normalize();
    const alley = weapon === alleyShotgun;
    const orientation = alley ? Math.random() * Math.PI * 2 : 0;
    for (let i = 0; i < weapon.pellets; i++) {
      heading.copy(forward);
      if (alley && i > 0) {
        const angle = orientation + (i - 1) * Math.PI * 2 / (weapon.pellets - 1);
        const radius = weapon.spread * (i % 2 ? 1 : .67);
        heading.addScaledVector(right, Math.cos(angle) * radius)
          .addScaledVector(vertical, Math.sin(angle) * radius).normalize();
      } else if (!alley && weapon.spread) {
        heading.addScaledVector(right, (Math.random() * 2 - 1) * weapon.spread)
          .addScaledVector(vertical, (Math.random() * 2 - 1) * weapon.spread).normalize();
      }
      cast(heading, i);
    }
  };
}
