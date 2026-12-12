const tau = 2 * Math.PI;

function whirBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = 27;
  let air = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / samples.length;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    air += (seed / 0x80000000 - 1 - air) * .16;
    const blade = tau * 184 * t + 1.2 * Math.sin(tau * 7 * t);
    const swell = .84 + .16 * Math.cos(tau * 14 * t);
    const airFade = Math.min(1, t * 100, (1 - t) * 100);
    samples[i] = swell * (.38 * Math.sin(blade) + .16 * Math.sin(blade * 2) + .08 * Math.sin(blade * 3))
      + .52 * air * airFade;
  }
  return buffer;
}

export function createRocketAudio() {
  let context;
  let buffer;

  return {
    prepare() {
      const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AudioContext) {
        return;
      }
      try {
        context ??= new AudioContext({ latencyHint: 'interactive' });
        buffer ??= whirBuffer(context);
        if (context.state === 'suspended') {
          context.resume().catch(() => {});
        }
      } catch {
        // Flight remains visible when audio is unavailable.
      }
    },
    play() {
      if (context?.state !== 'running' || !buffer) {
        return;
      }
      try {
        const source = context.createBufferSource();
        const gain = context.createGain();
        const stereo = context.createStereoPanner();
        source.buffer = buffer;
        source.loop = true;
        gain.gain.value = 0;
        source.connect(gain).connect(stereo).connect(context.destination);
        source.onended = () => {
          source.disconnect();
          gain.disconnect();
          stereo.disconnect();
        };
        source.start();
        return {
          position(distance, pan) {
            const now = context.currentTime;
            gain.gain.setTargetAtTime(.24 / (1 + (distance / 5.5) ** 2), now, .016);
            stereo.pan.setTargetAtTime(pan, now, .016);
          },
          stop() {
            const now = context.currentTime;
            gain.gain.setTargetAtTime(0, now, .008);
            source.stop(now + .03);
          },
        };
      } catch {
        buffer = undefined;
      }
    },
  };
}
