// An eight-bar dub groove in E minor. All four parts share one sample clock.
export const bpm = 108;

export function makeLoops(context) {
  // Bound the size of the kit and loop buffers even on studio interfaces.
  const rate = Math.min(48000, context.sampleRate);
  const step = 60 / bpm / 4;
  const length = Math.round(128 * step * rate);
  const buffers = Array.from({ length: 4 }, () =>
    context.createBuffer(1, length, rate),
  );
  const [drums, bass, keys, echo] = buffers.map((b) => b.getChannelData(0));
  const tau = 2 * Math.PI;
  const { sin, exp } = Math;
  const pitch = (note) => tau * 440 * 2 ** ((note - 69) / 12);

  // Render each instrument once per pitch, with a short attack and release.
  function voice(seconds, attack, sample) {
    const pcm = new Float32Array(Math.round(seconds * rate));
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate;
      const gain = Math.min(
        1,
        t / attack,
        (pcm.length - 1 - i) / (rate * 0.014),
      );
      pcm[i] = sample(t) * gain;
    }
    return pcm;
  }

  // Place events on a sixteenth-note grid. Tails spill into the first bar,
  // so delay repeats and sustaining notes survive every trip around the loop.
  function place(track, at, sound, gain) {
    let index = Math.round(at * step * rate) % length;
    for (let i = 0; i < sound.length; i++) {
      track[index++] += sound[i] * gain;
      if (index === length) index = 0;
    }
  }

  // Seeded noise through two one-pole filters gives every kit piece a band.
  let seed = 108;
  function noise(low, high) {
    let a = 0,
      b = 0;
    const slow = 1 - exp((-tau * low) / rate);
    const fast = 1 - exp((-tau * high) / rate);
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = seed / 2147483648 - 1;
      a += slow * (n - a);
      b += fast * (n - b);
      return b - a;
    };
  }
  const click = noise(900, 6000);
  const kick = voice(0.52, 0.001, (t) => {
    const p =
      tau * (46 * t + 2.1 * (1 - exp(-44 * t)) + 0.35 * (1 - exp(-370 * t)));
    return (
      (sin(p) + 0.18 * sin(2 * p)) * exp(-9 * t) +
      0.32 * click() * exp(-200 * t)
    );
  });
  const snap = noise(850, 7000);
  const clap = voice(0.27, 0.0008, (t) => {
    const bursts = t < 0.03 ? exp(-180 * (t % 0.01)) : exp(-24 * (t - 0.03));
    return 0.72 * snap() * bursts + 0.24 * sin(tau * 196 * t) * exp(-32 * t);
  });
  const air = noise(4800, 13800);
  const hat = voice(0.19, 0.001, (t) => air() * exp(-23 * t));
  const tick = voice(0.07, 0.002, (t) => air() * exp(-58 * t));

  const patches = new Map();
  function note(preset, midi) {
    const id = preset + midi;
    if (patches.has(id)) return patches.get(id);
    const w = pitch(midi);
    let sound;
    if (preset === "bass") {
      sound = voice(0.4, 0.009, (t) => {
        const p = w * t;
        const bite = exp(-14 * t);
        return (
          exp(-5 * t) *
          (sin(p) +
            (0.32 + 0.24 * bite) * sin(2 * p) +
            0.21 * bite * sin(3 * p))
        );
      });
    } else if (preset === "keys") {
      sound = voice(0.8, 0.006, (t) => {
        const p = w * t;
        const tine = 1.1 * exp(-17 * t) * sin(2.01 * p);
        return exp(-6 * t) * (sin(p + tine) + 0.48 * sin(1.004 * p));
      });
    } else {
      sound = voice(0.64, 0.004, (t) => {
        const p = w * t + 0.13 * sin(tau * 5 * t);
        return exp(-8 * t) * (sin(p) + 0.46 * exp(-12 * t) * sin(3.01 * p));
      });
    }
    patches.set(id, sound);
    return sound;
  }

  // Root, upper voicing and answering phrase for each pair of bars.
  const changes = [
    [28, [55, 59, 62, 66], [71, 69, 67]],
    [36, [55, 59, 62, 64], [64, 67, 71]],
    [33, [55, 59, 60, 64], [72, 71, 67]],
    [35, [54, 57, 62, 64], [66, 62, 59]],
  ];
  for (let bar = 0; bar < 8; bar++) {
    const start = bar * 16;
    const [root, chord, phrase] = changes[Math.floor(bar / 2)];
    const answer = bar % 2 === 1;
    for (let beat = 0; beat < 4; beat++) {
      const at = start + 4 * beat;
      if (bar !== 7 || beat !== 3) place(drums, at, kick, beat ? 0.91 : 1);
      if (beat % 2) place(drums, at + 0.07, clap, 0.85);
      place(drums, at + 2, hat, beat % 2 ? 0.4 : 0.33);
      place(drums, at + 3.14, tick, beat === 2 ? 0.26 : 0.16);
    }
    if (answer) place(drums, start + 15.14, clap, 0.24);

    place(bass, start + 0.65, note("bass", root), 1);
    place(bass, start + 3.15, note("bass", root + 12), 0.52);
    place(bass, start + 6, note("bass", root), 0.9);
    place(bass, start + 9.14, note("bass", root + (answer ? 7 : 0)), 0.8);
    place(bass, start + 13.14, note("bass", root), 0.92);
    if (answer) place(bass, start + 15.14, note("bass", root + 7), 0.5);

    for (const midi of chord) {
      const stab = note("keys", midi);
      place(keys, start + (answer ? 1.14 : 2), stab, 1);
      place(keys, start + 7.14, stab, 0.56);
      if (!answer) place(keys, start + 11.14, stab, 0.79);
      place(keys, start + 14, stab, 0.4);
    }
    if (answer) {
      for (const [i, at] of [3.14, 8, 10].entries()) {
        const pluck = note("echo", phrase[i]);
        for (let tap = 0; tap <= 5; tap++) {
          place(
            echo,
            start + at + tap * 3,
            pluck,
            (i === 1 ? 0.66 : 1) * 0.5 ** tap,
          );
        }
      }
    }
  }

  // Leave room for the listener to bring parts together at the same spot.
  const levels = [0.54, 0.34, 0.24, 0.18];
  for (const [i, track] of [drums, bass, keys, echo].entries()) {
    let peak = 0;
    for (let j = 0; j < length; j++) peak = Math.max(peak, Math.abs(track[j]));
    const gain = levels[i] / peak;
    for (let j = 0; j < length; j++) track[j] *= gain;
  }
  return buffers;
}
