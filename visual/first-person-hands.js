import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { out: { type: 'string', default: 'visual-results/hands' } } });
const output = resolve(values.out);
const viewport = { width: 1280, height: 800 };
const failures = [];
const errors = [];
const report = { viewport, quality: 'balanced', poses: {}, failures, errors };

await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ['multiplayer/server.js', '--local', '--port', '0', '--no-open'],
  { stdio: ['ignore', 'pipe', 'inherit'] });

async function serverUrl() {
  const lines = createInterface({ input: server.stdout });
  const timeout = setTimeout(() => server.kill(), 15_000);
  try {
    for await (const line of lines) {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+\/walkthrough\//)?.[0];
      if (url) return url;
    }
    throw Error('The local game server exited before reporting a URL.');
  } finally {
    clearTimeout(timeout);
    lines.close();
  }
}

function expect(condition, message) {
  if (!condition) failures.push(message);
}

let browser;
try {
  const url = await serverUrl();
  browser = await chromium.launch({ channel: 'chromium', headless: true });
  report.browser = browser.version();
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('office-graphics', 'balanced');
    HTMLCanvasElement.prototype.requestPointerLock = undefined;
    let state = 12345;
    Math.random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  });
  await page.goto(url + '?visual=hands', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.officeHandsVisual || !document.querySelector('#error').hidden,
    null, { timeout: 180_000 });
  if (!await page.evaluate(() => Boolean(window.officeHandsVisual))) throw Error(await page.locator('#error').innerText());
  await page.locator('#start').click();
  await page.mouse.move(640, 325);
  await page.mouse.down();
  await page.mouse.move(578, 357);
  await page.mouse.up();

  async function capture(name, weapon, frames) {
    const pose = await page.evaluate(frames => {
      window.officeHandsVisual.step(frames);
      return window.officeHandsVisual.inspect();
    }, frames);
    await page.screenshot({ path: join(output, name + '.png'), timeout: 60_000 });
    report.poses[name] = pose;
    expect(pose.weapon === weapon, name + ' equipped the wrong weapon.');
    for (const [side, hand] of [['left', pose.left], ['right', pose.right]]) {
      const label = name + ' / ' + side;
      expect(hand?.changedPixels > 100, label + ' glove has too few visible pixels.');
      if (!hand) continue;
      expect(hand.near > pose.nearPlane + .02, label + ' glove intersects the camera near plane.');
      expect(hand.meshes === 2 && hand.triangles < 3000, label + ' glove exceeds the mesh budget.');
    }
    console.log(name + ' · ' + join(output, name + '.png'));
    return pose;
  }

  await capture('carbine', 'carbine', 30);
  await page.evaluate(() => window.officeHandsVisual.giveWeapons());
  await page.keyboard.press('2');
  const idle = await capture('alley-ready', 'alleyShotgun', 2);
  await page.mouse.click(640, 325);
  const pump = await capture('alley-pump', 'alleyShotgun', 15);
  expect(pump.ammo === idle.ammo - 1, 'Alley shotgun did not fire.');
  expect(idle.pumpZ === 0 && pump.pumpZ > .12, 'Alley pump did not travel rearward.');
  if (idle.left && pump.left) {
    expect(idle.left.parent === 'Alley shotgun pump' && pump.left.parent === idle.left.parent
      && pump.left.local.every((value, index) => value === idle.left.local[index]),
    'Left glove detached from the pump during the stroke.');
  }
  await page.evaluate(() => window.officeHandsVisual.step(14));
  await page.keyboard.press('r');
  const reload = await capture('alley-reload', 'alleyShotgun', 47);
  expect(reload.reloading && reload.shell, 'Alley reload did not show the insertion phase.');
  if (reload.left && reload.shell) {
    expect(Math.hypot(...reload.left.world.map((value, index) => value - reload.shell[index])) < .005,
      'The support glove did not follow the reloading shell.');
  }
  await page.keyboard.press('q');
  await capture('bazooka', 'bazooka', 4);
  await page.mouse.click(640, 325);
  const launch = await capture('bazooka-recoil', 'bazooka', 4);
  expect(launch.ammo === report.poses.bazooka.ammo - 1 && launch.rockets === 1, 'Bazooka did not launch a rocket.');
} catch (error) {
  failures.push(error.message);
} finally {
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  server.kill();
  await browser?.close();
}

if (failures.length || errors.length) {
  console.error([...failures, ...errors].join('\n'));
  process.exitCode = 1;
} else {
  console.log('Hands visual checks passed.');
}
