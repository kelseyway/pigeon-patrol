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
