export function percentile(values, fraction) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.ceil(fraction * ordered.length) - 1];
}

export function summarize(frames) {
  const values = key => frames.map(frame => frame[key]).filter(Number.isFinite);
  const intervals = values('intervalMs');
  return {
    medianMs: percentile(intervals, .50), p95Ms: percentile(intervals, .95),
    p99Ms: percentile(intervals, .99), over25: intervals.filter(ms => ms > 25).length,
    over50: intervals.filter(ms => ms > 50).length, gpuSamples: values('gpuMs').length,
    gpuMedianMs: percentile(values('gpuMs'), .5), simulationP95Ms: percentile(values('simulationMs'), .95),
    submissionP95Ms: percentile(values('submissionMs'), .95), hudP95Ms: percentile(values('hudMs'), .95),
    calls: percentile(values('calls'), .5), triangles: percentile(values('triangles'), .5),
  };
}

// A calibrated gate requires both an absolute and a relative increase in
// the majority of matched repetitions. One slow run should remain visible.
export function comparePairs(pairs, thresholds) {
  const deltas = pairs.map(({ base, head }) => head - base);
  const regressions = pairs.filter(({ base, head }) =>
    thresholds && head - base > thresholds.ms && 100 * (head - base) / base > thresholds.percent);
  return { delta: percentile(deltas, .5), regressed: regressions.length > pairs.length / 2,
    split: regressions.length > 0 && regressions.length < pairs.length };
}
