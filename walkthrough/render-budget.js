const timerExtension = 'EXT_disjoint_timer_query_webgl2';

export function createGpuTimer(gl) {
  const extension = gl.getExtension(timerExtension);
  if (!extension || !gl.getQuery(extension.TIME_ELAPSED_EXT, extension.QUERY_COUNTER_BITS_EXT)) {
    return null;
  }
  const pending = [];
  const available = [];
  let frames = 0;
  let active;
  let latest;
  let frameNumber = 0;
  let disjointCount = 0;

  return {
    get disjointCount() { return disjointCount; },
    read() {
      frameNumber++;
      const oldest = pending[0];
      if (oldest && frameNumber - oldest.frame >= 3
          && gl.getQueryParameter(oldest.query, gl.QUERY_RESULT_AVAILABLE)) {
        if (gl.getParameter(extension.GPU_DISJOINT_EXT)) {
          disjointCount++;
          this.reset();
        } else {
          pending.shift();
          const seconds = gl.getQueryParameter(oldest.query, gl.QUERY_RESULT) * 1e-9;
          if (Number.isFinite(seconds) && seconds > 0) {
            latest = { seconds, frame: frameNumber };
          }
          available.push(oldest.query);
        }
      }
      return latest && frameNumber - latest.frame < 45 ? latest : undefined;
    },
    begin() {
      if (++frames % 5 || pending.length >= 3 || gl.isContextLost()) {
        return;
      }
      active = available.pop() ?? gl.createQuery();
      if (active) {
        gl.beginQuery(extension.TIME_ELAPSED_EXT, active);
      }
    },
    end() {
      if (active) {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
        pending.push({ query: active, frame: frameNumber });
        active = undefined;
      }
    },
    reset() {
      for (const { query } of pending) {
        available.push(query);
      }
      pending.length = 0;
      latest = undefined;
      frames = 0;
    },
  };
}

export function createRenderBudget() {
  let frameAverage = 0;
  let gpuAverage = 0;
  let previousSample;
  let nextCheck = 0;
  let smoothSince = 0;

  return {
    update(time, interval, sample, scale, effects, highQuality, ceiling) {
      if (interval <= 0) {
        return;
      }
      frameAverage += (Math.min(interval, 0.065) - frameAverage) * 0.14;
      if (sample && sample !== previousSample) {
        gpuAverage = gpuAverage ? gpuAverage + (sample.seconds - gpuAverage) * 0.27 : sample.seconds;
      } else if (!sample) {
        gpuAverage = 0;
      }
      previousSample = sample;
      if (time < nextCheck) {
        return;
      }
      nextCheck = time + 510;
      const gpuBound = sample ? gpuAverage > 0.0144 : frameAverage > 0.0205;
      const headroom = frameAverage < 0.0183 && (!sample || gpuAverage < 0.0108);
      const floor = Math.min(ceiling, 0.66);
      if (gpuBound) {
        smoothSince = 0;
        if (highQuality && effects > 0.68) {
          return { scale, effects: Math.max(0.68, effects - 0.16) };
        }
        if (scale > floor) {
          return { scale: Math.max(floor, scale - 0.085), effects };
        }
      } else if (headroom) {
        smoothSince ||= time;
        if (time - smoothSince > 2700) {
          smoothSince = time;
          if (scale < ceiling) {
            return { scale: Math.min(ceiling, scale + 0.06), effects };
          }
          if (highQuality && effects < 1) {
            return { scale, effects: Math.min(1, effects + 0.16) };
          }
        }
      } else {
        smoothSince = 0;
      }
    },
    reset() {
      frameAverage = 0;
      gpuAverage = 0;
      previousSample = undefined;
      nextCheck = 0;
      smoothSince = 0;
    },
  };
}
