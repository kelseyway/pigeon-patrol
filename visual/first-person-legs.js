import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  out: { type: 'string', default: 'visual-results/legs' },
  quality: { type: 'string', default: 'high' },
  headless: { type: 'boolean', default: true },
} });
if (!['high', 'balanced'].includes(values.quality)) throw Error('Use --quality high or --quality balanced.');
const output = resolve(values.out);
const viewport = { width: 1280, height: 800 };
const failures = [];
const errors = [];
const report = { viewport, quality: values.quality, poses: {}, failures, errors };
const headings = [
  { suffix: '', dragX: 0 },
  { suffix: '-left', dragX: -223 },
  { suffix: '-right', dragX: 223 },
];

await mkdir(output, { recursive: true });
const child = spawn(process.execPath, ['multiplayer/server.js', '--local', '--port', '0', '--no-open'],
  { stdio: ['ignore', 'pipe', 'inherit'] });

async function serverUrl() {
  const lines = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill(), 15_000);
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

function check(name, pose, motion) {
  const forward = motion === 'forward';
  expect(pose.playing && pose.grounded && pose.rootVisible, name + ' must render the live grounded player.');
  expect(forward ? Math.abs(pose.pitch) < .1 : Math.abs(pose.pitch + 1.47) < 1e-6,
    name + ' has an unexpected pitch.');
  for (const [part, data] of Object.entries(pose.parts)) {
    const label = name + ' / ' + part;
    expect(data.vertices > 0, label + ' has no visible mesh.');
    if (forward) {
      expect(data.changedPixels <= 8, label + ' intrudes into the forward view.');
      continue;
    }
    expect(data.changedPixels >= (part.endsWith('boot') ? 70 : 350), label + ' has too few pixels in the gameplay image.');
    if (!data.bounds) continue;
    const { left, right, top, bottom, near } = data.bounds;
    expect(near > pose.cameraNear + .01, label + ' intersects the camera near plane.');
    if (part.endsWith('boot')) {
      expect(Math.max(-left, right, top, -bottom) < .985, label + ' is cut off by the viewport.');
      expect(data.clearance !== null && data.clearance >= -.012, label + ' penetrates the floor or has no ground sample.');
    }
  }

  if (!forward) {
    const boots = [pose.parts['Left boot'], pose.parts['Right boot']];
    const [left, right] = boots.map(boot => boot.bounds);
    if (left && right) expect(left.right < right.left, name + ' boot silhouettes overlap.');
    const clearances = boots.map(boot => boot.clearance);
    expect(Math.min(...clearances) < .025, name + ' has no planted boot.');
    if (motion === 'idle') expect(Math.max(...clearances) < .025, name + ' has a raised boot.');
    if (motion === 'walk') expect(Math.max(...clearances) > .04, name + ' has no visible swing foot lift.');
  }
}

let browser;
try {
  const url = await serverUrl();
  browser = await chromium.launch({ channel: 'chromium', headless: values.headless });
  report.browserMode = 'headless';
  report.browser = browser.version();
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(quality => {
    localStorage.setItem('office-graphics', quality);
    // Exercise the game's drag-to-look controls without requiring pointer-lock permission.
    HTMLCanvasElement.prototype.requestPointerLock = undefined;
    let state = 12345;
    Math.random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  }, values.quality);
  await page.goto(url + '?visual=legs', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.officeLegsVisual || !document.querySelector('#error').hidden,
    null, { timeout: 180_000 });
  if (!await page.evaluate(() => Boolean(window.officeLegsVisual))) {
    throw Error(await page.locator('#error').innerText());
  }
  if (await page.locator('#quality').inputValue() !== values.quality) throw Error('Requested graphics mode is unavailable.');
  await page.locator('#start').click();

  async function capture(motion, frames, suffix = '') {
    const name = motion + suffix;
    const pose = await page.evaluate(frames => {
      window.officeLegsVisual.step(frames);
      return window.officeLegsVisual.inspect();
    }, frames);
    await page.screenshot({ path: join(output, name + '.png'), timeout: 60_000 });
    report.poses[name] = pose;
    check(name, pose, motion);
    console.log(name + ' · ' + join(output, name + '.png'));
    return pose;
  }

  const forward = await capture('forward', 3);
  for (const { suffix, dragX } of headings) {
    if (suffix) {
      await page.keyboard.press('Tab');
      await page.locator('#restart-round').click();
    }
    await page.mouse.move(viewport.width / 2, 70);
    await page.mouse.down();
    await page.mouse.move(viewport.width / 2 + dragX, 735);
    await page.mouse.up();
    const idle = await capture('idle', 2, suffix);
    await page.keyboard.down('w');
    const walk = await capture('walk', 18, suffix);
    await page.keyboard.up('w');

    const expectedTurn = -Math.sign(dragX) * Math.PI / 6;
    expect(Math.abs(idle.yaw - forward.yaw - expectedTurn) < .01, 'idle' + suffix + ' has an unexpected heading.');
    expect(Math.abs(walk.yaw - idle.yaw) < .01, 'walk' + suffix + ' changed heading while walking.');
    const distanceAhead = (walk.feet[0] - idle.feet[0]) * -Math.sin(idle.yaw)
      + (walk.feet[2] - idle.feet[2]) * -Math.cos(idle.yaw);
    expect(distanceAhead > .25 && Math.abs(walk.walkingPhase - idle.walkingPhase) > .25,
      'walk' + suffix + ' did not move the player forward and advance the gait.');
  }
} catch (error) {
  failures.push(error.message);
} finally {
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  child.kill();
  await browser?.close();
}

if (failures.length || errors.length) {
  console.error([...failures, ...errors].join('\n'));
  process.exitCode = 1;
} else {
  console.log('Legs visual checks passed.');
}
