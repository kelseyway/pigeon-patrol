import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { comparePairs, summarize } from './metrics.js';

const { values } = parseArgs({ options: {
  compare: { type: 'boolean' }, base: { type: 'string' }, head: { type: 'string', default: 'HEAD' },
  'gate-ms': { type: 'string' }, 'gate-percent': { type: 'string' },
  repetitions: { type: 'string' }, scenario: { type: 'string' }, out: { type: 'string' },
} });
const repetitions = Number(values.repetitions ?? (values.compare ? 3 : 1));
if (!Number.isInteger(repetitions) || repetitions < 1) throw Error('Use a positive repetition count');
const thresholds = values['gate-ms'] === undefined && values['gate-percent'] === undefined ? null
  : { ms: Number(values['gate-ms']), percent: Number(values['gate-percent']) };
if (thresholds && (!values.compare || repetitions < 3 || Object.values(thresholds).some(n => !Number.isFinite(n) || n <= 0))) {
  throw Error('Gating requires a comparison, at least three pairs, and positive --gate-ms and --gate-percent');
}
const suites = [['office', 'high'], ['office', 'balanced'], ['stairs', 'high'],
  ['destruction', 'high'], ['adaptive', 'high']].filter(([name]) => !values.scenario || values.scenario === name);
if (!suites.length) throw Error('Unknown scenario');
const git = (...args) => execFileSync('git', args, { maxBuffer: 32 * 1024 * 1024 });
const root = git('rev-parse', '--show-toplevel').toString().trim();
process.chdir(root);
const output = resolve(values.out ?? join('perf-results', new Date().toISOString().replaceAll(':', '-')));
mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(os.tmpdir(), 'pigeon-perf-'));
const worktrees = [];
const servers = [];
const runs = [];
const report = { schema: 1, os: os.platform(), release: os.release(), cpu: os.cpus()[0].model,
  memoryBytes: os.totalmem(), repetitions, thresholds, revisions: {}, runs };
if (os.platform() === 'darwin') {
  const info = cmd => execFileSync(cmd[0], cmd.slice(1), { encoding: 'utf8' });
  report.macOS = info(['sw_vers', '-productVersion']).trim();
  report.display = info(['system_profiler', 'SPDisplaysDataType']).split('\n')
    .map(line => line.trim()).filter(line => /^(Chipset Model|Resolution|UI Looks like|Main Display):/.test(line));
  report.powerSource = info(['pmset', '-g', 'batt']).split('\n')[0];
  report.powerMode = info(['pmset', '-g']).split('\n').filter(line => /powermode/.test(line)).map(line => line.trim());
}
let browser;

function prepare(label, ref) {
  const sha = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').toString().trim();
  report.revisions[label] = { sha };
  if (!values.compare) {
    const hash = createHash('sha256').update(git('diff', '--binary', 'HEAD'));
    for (const path of git('ls-files', '--others', '--exclude-standard', '-z').toString().split('\0').filter(Boolean)) {
      hash.update(path).update('\0').update(readFileSync(path));
    }
    report.revisions[label].worktreeDigest = hash.digest('hex');
    return root;
  }
  const dir = join(temp, label);
  git('worktree', 'add', '--detach', dir, sha);
  worktrees.push(dir);
  if (!existsSync(join(dir, 'walkthrough/performance-capture.js'))) {
    throw Error('Baseline and candidate must include the performance harness: ' + sha);
  }
  execFileSync('npm', ['ci', '--ignore-scripts'], { cwd: dir, stdio: 'inherit' });
  return dir;
}

async function serve(dir) {
  const child = spawn(process.execPath, ['multiplayer/server.js', '--local', '--port', '0', '--no-open'],
    { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(child);
  const lines = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill(), 15000);
  try {
    for await (const line of lines) {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+\/walkthrough\//)?.[0];
      if (url) return url;
    }
    throw Error('Server exited before publishing a URL');
  } finally { clearTimeout(timeout); lines.close(); }
}

async function capture(url, scenario, quality) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  try {
    await page.addInitScript(q => {
      localStorage.setItem('office-graphics', q);
      let state = 12345;
      Math.random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
    }, quality);
    await page.goto(url + '?benchmark=' + scenario);
    await page.waitForFunction(() => window.officePerformanceReady || !document.querySelector('#error').hidden,
      null, { timeout: 180000 });
    if (!await page.evaluate(() => window.officePerformanceReady)) throw Error(await page.locator('#error').innerText());
    if (await page.locator('#quality').inputValue() !== quality) throw Error('Requested graphics mode unavailable');
    const dest = { office: 'team', adaptive: 'team', stairs: 'stairs', destruction: 'boardroom' }[scenario];
    await page.locator('#jump-' + dest).click();
    const result = await page.waitForFunction(() => window.officePerformance, null, { timeout: 120000 });
    const data = await result.jsonValue();
    if (!data.gpu || /swiftshader|llvmpipe|software rasterizer/i.test(data.gpu)) data.invalid = 'Unverified hardware GPU';
    if (errors.length) data.invalid = errors.join('\n');
    return { ...data, summary: summarize(data.frames) };
  } finally { await context.close(); }
}

function save() {
  const lines = ['# Pigeon Patrol performance', '', ...Object.entries(report.revisions).map(([k,v]) => k + ' ' + v.sha),
    '', '| Revision | Run | Scenario | Quality | p95 ms | p99 ms | >50 ms | GPU median ms | Calls | Triangles | Status |',
    '|---|---:|---|---|---:|---:|---:|---:|---:|---:|---|'];
  for (const r of runs) {
    const s = r.summary ?? {};
    lines.push('| ' + [r.label, r.rep, r.scenario, r.quality, s.p95Ms?.toFixed(2), s.p99Ms?.toFixed(2), s.over50,
      s.gpuMedianMs?.toFixed(2) ?? 'unavailable', s.calls, s.triangles, r.invalid ? 'Invalid' : 'Valid'].join(' | ') + ' |');

  }
  lines.push('', '## Frame costs and workload', '',
    '| Revision | Run | Scenario | Quality | Simulation p95 ms | HUD p95 ms | Submission p95 ms | GPU samples | Ready s | Minimum buffer | Minimum effect scale |',
    '|---|---:|---|---|---:|---:|---:|---:|---:|---|---:|');
  for (const r of runs.filter(run => run.frames?.length)) {
    const smallest = r.frames.reduce((a, b) => a.width * a.height < b.width * b.height ? a : b);
    lines.push('| ' + [r.label, r.rep, r.scenario, r.quality, r.summary.simulationP95Ms.toFixed(2),
      r.summary.hudP95Ms.toFixed(2), r.summary.submissionP95Ms.toFixed(2), r.summary.gpuSamples,
      (r.readyMs / 1000).toFixed(2), smallest.width + ' × ' + smallest.height,
      Math.min(...r.frames.map(frame => frame.effectsScale)).toFixed(2)].join(' | ') + ' |');
  }
  if (values.compare) {
    lines.push('', '## Candidate minus base', '', 'Median paired p95 frame interval differences in milliseconds.', '');
    report.comparisons = [];
    for (const [name, quality] of suites) {
      const pairs = [];
      const confirming = runs.some(r => r.rep > repetitions && r.scenario === name && r.quality === quality);
      const expected = repetitions + Number(confirming);
      for (let rep = 1; rep <= expected; rep++) {
        const pair = runs.filter(r => !r.invalid && r.rep === rep && r.scenario === name && r.quality === quality);
        if (pair.length === 2 && pair[0].version === pair[1].version && pair[0].gpu === pair[1].gpu) pairs.push({
          head: pair.find(r => r.label === 'head').summary.p95Ms, base: pair.find(r => r.label === 'base').summary.p95Ms });
      }
      const complete = pairs.length === expected;
      const result = comparePairs(pairs, thresholds);
      report.comparisons.push({ scenario: name, quality, complete, ...result });
      lines.push('- ' + name + ' ' + quality + ' — ' + (complete ? result.delta.toFixed(2) + ' ms' : 'incomplete')
        + (complete && result.regressed ? ' (regression)' : ''));
    }
  }
  writeFileSync(join(output, 'report.json'), JSON.stringify(report));
  writeFileSync(join(output, 'summary.md'), lines.join('\n') + '\n');
}

try {
  const labels = values.compare ? ['base', 'head'] : ['working'];
  const urls = {};
  for (const label of labels) {
    const ref = label === 'base' ? values.base : values.compare ? values.head : 'HEAD';
    if (!ref) throw Error('Comparison requires --base');
    urls[label] = await serve(prepare(label, ref));
  }
  browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--no-first-run'] });
  report.browserMode = 'headless';
  report.browser = browser.version();
  async function measurePair(rep, scenario, quality) {
    for (const label of rep % 2 ? labels : [...labels].reverse()) {
      console.log({ label, rep, scenario, quality });
      const record = { label, rep, scenario, quality };
      try { Object.assign(record, await capture(urls[label], scenario, quality)); }
      catch (error) { record.invalid = error.message; }
      const equivalent = runs.find(r => r.rep === rep && r.scenario === scenario && r.quality === quality);
      if (equivalent && (record.version !== equivalent.version || record.gpu !== equivalent.gpu)) {
        record.invalid ??= 'GPU renderer or scenario version differs across revisions';
      }
      runs.push(record);
      save();
      if (record.invalid) throw Error(record.invalid);
    }
  }
  for (let rep = 1; rep <= repetitions; rep++) {
    for (const [scenario, quality] of suites) await measurePair(rep, scenario, quality);
  }
  for (const row of report.comparisons?.filter(row => row.split) ?? []) {
    await measurePair(repetitions + 1, row.scenario, row.quality);
  }
  if (report.comparisons?.some(r => r.regressed)) process.exitCode = 2;
} finally {
  await browser?.close();
  for (const child of servers) {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
  for (const dir of worktrees) git('worktree', 'remove', '--force', dir);
  rmSync(temp, { recursive: true, force: true });
  console.log(output);
}
