// Loaded only for a localhost benchmark. The runner drives the menu once per page.
export function createCapture({ renderer, gpuTimer, scenario, route, body, aim, blast, destroyed }) {
  const warmup = 120;
  const length = 300;
  const frames = [];
  const checkpoints = [];
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  const readyMs = performance.now();
  let index = -warmup;
  let lastSample;
  let initialPosition;
  let pending;
  let invalid;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) invalid = 'Page was backgrounded';
  });
  renderer.domElement.addEventListener('webglcontextlost', () => { invalid = 'WebGL context lost'; });
  renderer.info.autoReset = false;

  return {
    fixed: scenario !== 'adaptive',
    begin(sample) {
      renderer.info.reset();
      initialPosition ??= body.feet.clone();
      if (scenario !== 'stairs' && body.feet.distanceTo(initialPosition) > 0.1) invalid = 'Player left fixed view';
      pending = { start: performance.now(), gpuMs: null };
      if (sample && sample !== lastSample) pending.gpuMs = sample.seconds * 1000;
      lastSample = sample;
      if (scenario === 'stairs' && index >= 0) {
        const segment = index * (route.length - 1) / (length - 1);
        const a = route[Math.floor(segment)];
        const b = route[Math.min(route.length - 1, Math.floor(segment) + 1)];
        const point = a.clone().lerp(b, segment % 1);
        body.place(point.x, point.y, point.z);
        if (a !== b) aim(a, b);
        if ([0, 150, length - 1].includes(index)) {
          checkpoints.push({ frame: index, feet: body.feet.toArray(), expected: point.toArray() });
          if (body.feet.distanceTo(point) > 0.65) invalid = 'Missed stair checkpoint';
        }
      }
      if (scenario === 'destruction' && index === 60) blast();
    },
    simulationDone() { pending.hudStart = performance.now(); },
    renderingStart() { pending.renderStart = performance.now(); },
    end(interval, scale) {
      const end = performance.now();
      const { width, height } = renderer.domElement;
      if (scenario !== 'adaptive' && (width !== 1920 || height !== 1080 || scale !== 1)) {
        invalid = 'Fixed rendering dimensions or effect scale changed';
      }
      if (index >= 0) {
        frames.push({ intervalMs: interval * 1000, simulationMs: pending.hudStart - pending.start,
          hudMs: pending.renderStart - pending.hudStart, submissionMs: end - pending.renderStart,
          gpuMs: pending.gpuMs, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
          width, height, effectsScale: scale });
      }
      if (++index === length) {
        if (scenario === 'destruction' && !destroyed()) invalid = 'Target survived explosion';
        window.officePerformance = { version: 1, scenario, frames, checkpoints, readyMs, gpu, invalid,
          gpuTimerAvailable: Boolean(gpuTimer), disjointEvents: gpuTimer?.disjointCount ?? 0,
          destroyed: scenario === 'destruction' ? destroyed() : undefined };
        return true;
      }
    },
  };
}
