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
    return (level = volume, pan) => {
      if (context.state !== 'running') {
        return;
      }
      try {
        const source = context.createBufferSource();
        const gain = context.createGain();
        const stereo = pan === undefined ? null : context.createStereoPanner?.();
        source.buffer = buffer;
        gain.gain.value = level;
        source.connect(gain);
        if (stereo) {
          stereo.pan.value = pan;
          gain.connect(stereo).connect(context.destination);
        } else {
          gain.connect(context.destination);
        }
        source.onended = () => {
          source.disconnect();
          gain.disconnect();
          stereo?.disconnect();
        };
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

const bootSurfaces = {
  hard: { pitch: 108, soleCutoff: 1850, strike: .31, decay: 41, level: 1 },
  carpet: { pitch: 83, soleCutoff: 500, strike: .018, decay: 55, level: .76 },
};
const bootVariants = [
  { pitch: .92, toeDelay: .032, weight: 1 },
  { pitch: 1.09, toeDelay: .021, weight: .91 },
  { pitch: 1, toeDelay: .039, weight: .95 },
  { pitch: .86, toeDelay: .026, weight: 1.05 },
  { pitch: 1.04, toeDelay: .034, weight: .88 },
];

function createBootSound(surface, variant, seed) {
  return createGameSound(.15, (samples, rate) => {
    const pitch = surface.pitch * variant.pitch;
    const filter = 1 - Math.exp(-2 * Math.PI * surface.soleCutoff / rate);
    let sole = 0;
    for (let i = 0; i < samples.length; i++) {
      const time = i / rate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 0x80000000 - 1;
      sole += (noise - sole) * filter;

      const heel = Math.min(1, time / .0025) * Math.exp(-surface.decay * time);
      const toeTime = Math.max(0, time - variant.toeDelay);
      const toe = Math.min(1, toeTime / .003) * Math.exp(-65 * toeTime);
      const body = Math.sin(2 * Math.PI * (pitch - 125 * time) * time);
      const strike = (noise - sole) * surface.strike * Math.exp(-95 * time);
      samples[i] = variant.weight * ((.54 * body + .72 * sole + strike) * heel + .55 * sole * toe);
    }
  });
}

export function createFootstepSound() {
  const banks = new Map(Object.entries(bootSurfaces).map(([name, surface], bank) => {
    const variants = bootVariants.map((variant, index) =>
      createBootSound(surface, variant, bank * bootVariants.length + index + 27));
    return [name, { variants, level: surface.level, previous: -1 }];
  }));
  return (foot, sprint, surface) => {
    const bank = banks.get(surface) ?? banks.get('hard');
    const { variants, level, previous } = bank;
    const choices = previous < 0 ? variants.length : variants.length - 1;
    let index = Math.floor(Math.random() * choices);
    if (previous >= 0 && index >= previous) {
      index++;
    }
    bank.previous = index;
    variants[index](level * (sprint ? .52 : .36) * (foot === 0 ? 1 : .95));
  };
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

export function createPigeonCooSound() {
  const play = createGameSound(.47, (samples, rate) => {
    let phase = 0;
    for (let i = 0; i < samples.length; i++) {
      const time = i / rate;
      const note = time < .14 ? time / .12 : (time - .14) / .33;
      const pitch = (time < .14 ? 355 : 305) + 60 * Math.sin(Math.PI * note) - 55 * note;
      const envelope = Math.sin(Math.PI * Math.min(1, note)) ** 1.5;
      phase += 2 * Math.PI * pitch / rate;
      samples[i] = envelope * (.76 * Math.sin(phase) + .17 * Math.sin(phase * 2) + .07 * Math.sin(phase * 3));
    }
  });
  return (distance, pan) => play(.48 / (1 + (distance / 5) ** 2), pan);
}

export function createPigeonCallSound() {
  const coo = createGameSound(.58, (samples, rate) => {
    for (const [start, pitch, duration] of [[0, 232, .24], [.29, 195, .28]]) {
      const offset = Math.round(start * rate);
      for (let i = 0; i < duration * rate && offset + i < samples.length; i++) {
        const t = i / rate;
        const phase = 2 * Math.PI * (pitch - 55 * t) * t;
        const envelope = Math.sin(Math.PI * t / duration) ** 1.5;
        samples[offset + i] = envelope * (.74 * Math.sin(phase) + .26 * Math.sin(phase * 2));
      }
    }
  });
  const alarm = createGameSound(.27, (samples, rate) => {
    for (let i = 0; i < samples.length; i++) {
      const t = i / rate;
      const phase = 2 * Math.PI * (490 + 440 * t) * t;
      const envelope = Math.sin(Math.PI * i / samples.length) ** 2;
      samples[i] = envelope * (.65 + .35 * Math.sin(t * 250))
        * (.67 * Math.sin(phase) + .33 * Math.sin(phase * 2));
    }
  });

  return (kind, distance, muffled, pan) => {
    const range = kind === 'coo' ? 6.5 : 10;
    if (distance < range) {
      const level = (1 - distance / range) ** 2 * (muffled ? .35 : 1);
      (kind === 'coo' ? coo : alarm)(level * (kind === 'coo' ? .36 : .48), pan);
    }
  };
}
