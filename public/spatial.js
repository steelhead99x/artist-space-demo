// Keep the original channels separate, even when a file contains wide stereo.
// Duplicate a mono instrument before applying independent ear gains.
export function spatialLayer(context, input, master) {
  input.channelCount = 2;
  input.channelCountMode = "explicit";
  const split = input.connect(context.createChannelSplitter(2));
  const pair = context.createChannelMerger(2);
  pair.connect(master);
  const ears = [-1, 1].map((side, index) => {
    const volume = context.createGain();
    const tone = context.createBiquadFilter();
    tone.type = "highshelf";
    tone.frequency.value = 2700;
    const delay = context.createDelay(0.001);
    split.connect(volume, index);
    volume.connect(tone).connect(delay).connect(pair, 0, index);
    return {
      side,
      level: volume.gain,
      shade: tone.gain,
      delay: delay.delayTime,
    };
  });
  const last = new Map();
  function smooth(param, value) {
    if (last.get(param) === value) return;
    if (last.has(param))
      param.setTargetAtTime(value, context.currentTime, 0.026);
    else param.value = value;
    last.set(param, value);
  }
  return (dx, dy, depth, level) => {
    const strength = { off: 0, low: 0.5, medium: 0.84, high: 1.18 }[depth];
    const distance = Math.hypot(dx, dy);
    const direction = dx / Math.hypot(dx, 0.54 * dy, 0.108);
    const pan = direction * Math.min(0.986, strength);
    // Preserve a distance and rear cue when the device sums both channels.
    const recession = strength * Math.min(1.1, distance);
    smooth(input.gain, level * 10 ** ((-9 * recession) / 20));
    for (const ear of ears) {
      const far = Math.max(0, -direction * ear.side);
      smooth(ear.level, Math.sqrt(1 + ear.side * pan));
      smooth(
        ear.shade,
        -Math.min(
          15,
          7 * recession + strength * (far * 4 + Math.max(0, dy) * 6),
        ),
      );
      smooth(ear.delay, 1 / context.sampleRate + far * strength * 0.00036);
    }
  };
}
