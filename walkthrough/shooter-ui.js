import { grenadeRechargeSeconds, grenadeStock } from './grenade-motion.js';
import { bazookaUnlock } from './bazooka-rules.js';
import { birdBuffs } from './bird-buffs.js';
import { alleyShotgun } from './weapon-rules.js';

const buffFoods = {
  fleetFeet: {
    food: 'Apple',
    silhouette: 'M12 7c-2-2-8-3-9 3-1 4 2 11 5.5 11 1.5 0 2.5-1 3.5-1s2 1 3.5 1C19 21 22 14 21 10c-1-6-7-5-9-3Zm.5-1C12 2 15 1.5 18 1c-.3 3.3-2.3 5-5.5 5Z',
  },
  bottomlessMagazine: {
    food: 'Sandwich',
    silhouette: 'M2.5 11 11 3a1.5 1.5 0 0 1 2 0l8.5 8a1 1 0 0 1-.7 1.7H3.2a1 1 0 0 1-.7-1.7ZM2 14h20v2H2Zm0 3.5h20v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z',
  },
  birdwatcher: {
    food: 'Doughnut',
    silhouette: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 6.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7ZM6 7l.9-.9 1.7 1.7-.9.9Zm10.3-.3 1.8-.8.5 1.2-1.8.8ZM6.8 15l1.4 1.5-.9.9-1.4-1.5Zm10 2.3 1.6-1.2.8 1-1.7 1.2Z',
  },
};

function buffIcon(silhouette) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'shooter-buff-icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', silhouette);
  path.setAttribute('fill-rule', 'evenodd');
  svg.append(path);
  return svg;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function setText(node, text) {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}

export function createShooterUI() {
  const hud = element('aside', 'shooter-ui');
  hud.id = 'shooter-hud';
  hud.hidden = true;
  hud.setAttribute('aria-label', 'Pigeon hunt');

  const reticle = element('div', 'shooter-reticle');
  reticle.setAttribute('aria-hidden', 'true');

  const objective = element('section', 'shooter-objective');
  const count = element('p', 'shooter-count');
  count.setAttribute('role', 'status');
  const tally = element('p', 'shooter-tally');
  const score = element('p', 'shooter-score');
  const nextTarget = element('p', 'shooter-next');
  nextTarget.hidden = true;
  objective.append(element('p', 'shooter-label', 'Pigeon hunt'), count, tally, score, nextTarget);
  const healthHeading = element('p', 'shooter-health-heading');
  const healthValue = element('span', 'shooter-health-value');
  healthHeading.append(element('span', 'shooter-label', 'Health'), healthValue);
  const healthBar = element('div', 'shooter-health-bar');
  healthBar.setAttribute('role', 'progressbar');
  healthBar.setAttribute('aria-label', 'Health');
  healthBar.setAttribute('aria-valuemin', '0');
  healthBar.setAttribute('aria-valuemax', '100');
  const healthFill = element('span', 'shooter-health-fill');
  healthBar.append(healthFill);
  objective.append(healthHeading, healthBar);
  const buffs = element('ul', 'shooter-buffs');
  buffs.hidden = true;
  buffs.setAttribute('aria-label', 'Active buffs');
  const buffRows = Object.entries(birdBuffs).map(([key, { name }]) => {
    const row = element('li', 'shooter-buff');
    row.setAttribute('data-buff', key);
    row.hidden = true;
    const { food, silhouette } = buffFoods[key];
    const label = element('span', 'shooter-buff-label');
    label.append(element('strong', '', name), element('span', 'shooter-buff-food', food));
    const time = element('span', 'shooter-buff-time');
    row.append(buffIcon(silhouette), label, time);
    buffs.append(row);
    return { key, row, time };
  });
  objective.append(buffs);

  const weapon = element('section', 'shooter-weapon');
  const ammunition = element('p', 'shooter-ammunition');
  const magazine = element('span', 'shooter-magazine');
  const separator = element('span', 'shooter-separator', '/');
  separator.setAttribute('aria-hidden', 'true');
  const reserve = element('span', 'shooter-reserve', '∞');
  reserve.setAttribute('aria-hidden', 'true');
  const reserveLabel = element('span', 'shooter-reserve-label', ' loaded, unlimited reserve');
  ammunition.append(magazine, separator, reserve, reserveLabel);
  const weaponStatus = element('p', 'shooter-weapon-status');
  weaponStatus.setAttribute('role', 'status');
  const controls = element('p', 'shooter-controls');
  const reloadKey = element('kbd', 'shooter-key', 'R');
  controls.append(document.createTextNode('Click to fire · '), reloadKey, document.createTextNode(' Reload'));
  const weaponLabel = element('p', 'shooter-label', 'Ammo');
  weapon.append(weaponLabel, ammunition, weaponStatus, controls);
  const grenadeStatus = element('p', 'shooter-grenades');
  const grenadeCount = element('span', 'shooter-grenade-count');
  grenadeStatus.append(element('kbd', 'shooter-key', 'G'), document.createTextNode(' Grenades '), grenadeCount);
  const rechargeStatus = element('p', 'shooter-grenade-recharge');
  const bazookaStatus = element('p', 'shooter-bazooka');
  bazookaStatus.setAttribute('role', 'status');
  const fieldControls = element('p', 'shooter-field-controls');
  weapon.append(grenadeStatus, rechargeStatus, bazookaStatus, fieldControls);

  const pickup = element('p', 'shooter-shotgun-prompt');
  pickup.hidden = true;
  pickup.append(element('kbd', 'shooter-key', 'F'), document.createTextNode(` Pick up ${alleyShotgun.name.toLowerCase()}`));
  const collected = element('p', 'shooter-shotgun-collected');
  collected.setAttribute('role', 'status');
  collected.hidden = true;

  const damage = element('div', 'shooter-damage');
  damage.setAttribute('aria-hidden', 'true');
  const death = element('div', 'shooter-death');
  death.hidden = true;
  death.setAttribute('role', 'status');
  const deathTitle = element('strong', '', 'Caught in the blast');
  const deathDetail = element('span', '', 'Respawning in the lobby…');
  death.append(deathTitle, deathDetail);

  const jackpot = element('p', 'shooter-jackpot');
  jackpot.setAttribute('role', 'status');
  jackpot.hidden = true;
  hud.append(damage, reticle, objective, weapon, pickup, collected, death, jackpot);
  document.body.append(hud);

  let resetHit;
  let resetJackpot;
  let resetShotgunCollected;
  let shownBonus = 0;
  let damageAnimation;
  let lastHealth;

  function clearJackpot() {
    clearTimeout(resetJackpot);
    shownBonus = 0;
    jackpot.hidden = true;
    reticle.classList.remove('shooter-jackpot-hit');
  }

  function clearShotgunCollected() {
    clearTimeout(resetShotgunCollected);
    collected.hidden = true;
  }

  return {
    update({ ammo, reloading, kills, alive, next, health, grenades, grenadeRecharge,
      online, eliminations, weaponName, primaryName, hasAlleyShotgun, shotgunEquipped,
      bazookaEquipped, bottomless, bazookaKills = kills, huntScore = kills }) {
      setText(count, `${alive} live pigeon${alive === 1 ? '' : 's'}`);
      setText(tally, online ? `${eliminations} eliminations · ${kills} pigeons`
        : `${kills} pigeon${kills === 1 ? '' : 's'} down`);
      setText(score, `Hunt score · ${huntScore}`);
      setText(weaponLabel, weaponName || 'Ammo');
      setText(bazookaStatus, bazookaKills < bazookaUnlock
        ? `Bazooka unlock · ${bazookaKills} / ${bazookaUnlock} pigeons`
        : bazookaEquipped ? `Q · Return to ${hasAlleyShotgun ? 'last weapon' : 'primary'}` : 'Q · Equip bazooka');
      fieldControls.hidden = !hasAlleyShotgun;
      if (hasAlleyShotgun) setText(fieldControls, `1 · ${primaryName}   2 · ${alleyShotgun.name}`);
      reticle.classList.toggle('shooter-shotgun-reticle', Boolean(shotgunEquipped));
      setText(deathTitle, online ? 'Eliminated' : 'Caught in the blast');
      setText(deathDetail, online ? 'Back in the next round' : 'Respawning in the lobby…');
      const showTarget = Boolean(next);
      if (showTarget) {
        setText(nextTarget, `Nearest · ${next}`);
      }
      if (nextTarget.hidden === showTarget) {
        nextTarget.hidden = !showTarget;
      }
      setText(magazine, bottomless ? '∞' : String(ammo).padStart(2, '0'));
      const status = bottomless ? '' : reloading ? 'Reloading…' : ammo === 0 ? 'Reload' : '';
      setText(weaponStatus, status);
      weapon.classList.toggle('shooter-low-ammo', !bottomless && ammo <= 2);
      if (health !== lastHealth) {
        lastHealth = health;
        setText(healthValue, String(health));
        healthBar.setAttribute('aria-valuenow', String(health));
        healthFill.style.transform = `scaleX(${health / 100})`;
        healthBar.classList.toggle('shooter-low-health', health <= 30);
        death.hidden = health > 0;
      }
      grenadeStatus.hidden = rechargeStatus.hidden = grenades === undefined;
      if (grenades !== undefined) {
        setText(grenadeCount, `${grenades} / ${grenadeStock}`);
        setText(rechargeStatus, grenadeRecharge > 0 ? `Next grenade in ${Math.ceil(grenadeRecharge)}s`
          : `Auto-refills every ${grenadeRechargeSeconds}s`);
      }
    },
    updateBuffs(remaining) {
      let active = false;
      for (const { key, row, time } of buffRows) {
        const seconds = Math.ceil(remaining(key));
        const visible = seconds > 0;
        if (row.hidden === visible) {
          row.hidden = !visible;
        }
        if (visible) {
          active = true;
          setText(time, `${seconds}s`);
        }
      }
      if (buffs.hidden === active) {
        buffs.hidden = !active;
      }
    },
    show(visible) {
      hud.hidden = !visible;
    },
    showShotgunPrompt(visible) {
      if (pickup.hidden === visible) pickup.hidden = !visible;
    },
    clearShotgunCollected,
    shotgunCollected() {
      clearShotgunCollected();
      setText(collected, `${alleyShotgun.name} collected`);
      collected.hidden = false;
      resetShotgunCollected = setTimeout(clearShotgunCollected, 1900);
    },
    clearJackpot,
    jackpot(bonus) {
      shownBonus += bonus;
      jackpot.hidden = false;
      setText(jackpot, `Medlo Pigeon jackpot! +${shownBonus} bonus points`);
      reticle.classList.add('shooter-jackpot-hit');
      clearTimeout(resetJackpot);
      resetJackpot = setTimeout(clearJackpot, 2300);
    },
    hit() {
      reticle.classList.add('shooter-hit');
      clearTimeout(resetHit);
      resetHit = setTimeout(() => reticle.classList.remove('shooter-hit'), 160);
    },
    hurt() {
      damageAnimation?.cancel();
      damageAnimation = damage.animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 620, easing: 'ease-out' });
    },
  };
}
