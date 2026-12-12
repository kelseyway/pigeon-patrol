let context;
let warmup;

export function createGameSound(seconds, renderSamples, volume = 1) {
  const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioContext) {
    return () => {};
  }
  try {
    if (!context) {
      context = new AudioContext({ latencyHint: 'interactive' });
      warmup = context.createBuffer(1, 128, context.sampleRate);
    }
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate);
    renderSamples(buffer.getChannelData(0), context.sampleRate);
    return (level = volume) => {
      if (context.state !== 'running') {
        return;
      }
      try {
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = buffer;
        gain.gain.value = level;
        source.connect(gain).connect(context.destination);
        source.onended = () => { source.disconnect(); gain.disconnect(); };
        source.start();
      } catch {
        // A suspended or unavailable audio device must not interrupt the game.
      }
    };
  } catch {
    return () => {};
  }
}

export function prepareGameAudio() {
  if (!context || context.state === 'closed') {
    return;
  }
  try {
    if (context.state !== 'running') {
      context.resume().catch(() => {});
    }
    const source = context.createBufferSource();
    source.buffer = warmup;
    source.connect(context.destination);
    source.onended = () => source.disconnect();
    source.start();
  } catch {
    // The browser may deny audio in an embedded view; visual feedback remains available.
  }
}

export function createPigeonHitSound() {
  const play = createGameSound(.37, (samples, rate) => {
    const calls = [
      { start: 0, duration: .13, pitch: 430 },
      { start: .14, duration: .22, pitch: 365 },
    ];
    for (const { start, duration, pitch } of calls) {
      const offset = Math.round(start * rate);
      const length = Math.round(duration * rate);
      let phase = 0;
      for (let i = 0; i < length && offset + i < samples.length; i++) {
        const time = i / rate;
        const progress = time / duration;
        const attack = Math.min(1, time / .008);
        const throat = .78 + .22 * Math.sin(2 * Math.PI * 32 * time);
        const frequency = pitch + 145 * Math.sin(Math.PI * progress) - 120 * progress;
        phase += 2 * Math.PI * frequency / rate;
        samples[offset + i] = attack * (1 - progress) ** 1.4 * throat
          * (.57 * Math.sin(phase) + .27 * Math.sin(phase * 2) + .16 * Math.sin(phase * 3));
      }
    }
  });
  return (distance = 0) => {
    if (distance < 38) {
      play(.7 / (1 + distance * .11));
    }
  };
}
