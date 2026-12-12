import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from './metrics.js';

test('tail latency exposes a stall even with missing GPU samples', () => {
  const frames = Array.from({ length: 60 }, () => ({ intervalMs: 16, gpuMs: null }));
  frames[42] = { intervalMs: 108, gpuMs: 12 };
  const result = summarize(frames);
  assert.equal(result.p99Ms, 108);
  assert.equal(result.medianMs, 16);
  assert.equal(result.over50, 1);
  assert.equal(result.gpuSamples, 1);
  assert.equal(summarize(frames.slice(0, 10)).gpuMedianMs, null);
});

test('paired gate requires repeatable changes beyond both thresholds', async () => {
  const { comparePairs } = await import('./metrics.js');
  const compare = values => comparePairs(values.map(head => ({ base: 10, head })), { ms: 1, percent: 15 });
  assert.equal(compare([12, 12, 10]).regressed, true);
  assert.equal(compare([20, 10, 10]).regressed, false);
  assert.equal(compare([20, 10, 10]).split, true);
  assert.equal(compare([12, 12, 12]).split, false);
  assert.equal(compare([11.2, 11.2, 11.2]).regressed, false);
});
