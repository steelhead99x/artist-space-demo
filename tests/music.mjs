// Run with Node.js 22 or later. This small AudioBuffer stand-in keeps the
// synthesis checks independent of real hardware and the browser test suite.
import assert from "node:assert/strict";
import { pack, unpack } from "../public/packet.js";
import { bpm, makeLoops } from "../public/music.js";

function render(sampleRate) {
  const loops = makeLoops({
    sampleRate,
    createBuffer(channels, length, rate) {
      assert.equal(channels, 1);
      assert.equal(rate, Math.min(48000, sampleRate));
      assert.equal(length, Math.round((rate * 32 * 60) / bpm));
      const data = new Float32Array(length);
      return {
        getChannelData(channel) {
          assert.equal(channel, 0);
          return data;
        },
      };
    },
  });
  assert.equal(loops.length, 4);
  return loops.map((buffer) => buffer.getChannelData(0));
}

function measure(data) {
  let peak = 0,
    power = 0,
    sum = 0;
  for (const value of data) {
    peak = Math.max(peak, Math.abs(value));
    sum += value;
    power += value * value;
  }
  assert.ok(Math.abs(sum / data.length) < 0.001, "DC offset");
  assert.ok(Math.abs(data[0] - data.at(-1)) < 0.005, "loop seam");
  assert.ok(peak < 0.8, "leave headroom at unity gain");
  const rms = Math.sqrt(power / data.length);
  assert.ok(rms > 0.015, "silent or unusually quiet part");
  return { peak, rms };
}

function roundTrip(data) {
  const bytes = pack(data.buffer);
  assert.deepEqual(new Int16Array(unpack(bytes)), data);
  return bytes.length;
}
assert.equal(roundTrip(new Int16Array(1920)), 60);
let seed = 123;
const noise = Int16Array.from(
  { length: 1920 },
  () => (seed = Math.imul(1664525, seed) + 1013904223) >>> 16,
);
noise.set([-32768, 32767]);
assert.equal(roundTrip(noise), 3840);
for (const bad of [
  new Uint8Array(59),
  new Uint8Array(61),
  new Uint8Array(3841),
  Uint8Array.of(17),
])
  assert.throws(() => unpack(bad));
assert.equal(bpm, 108);
for (const rate of [44100, 48000, 96000, 192000]) {
  const parts = render(rate);
  const sum = new Float32Array(parts[0].length);
  for (const track of parts) {
    measure(track);
    for (let i = 0; i < track.length; i++) sum[i] += track[i];
  }
  if (rate === 48000) {
    let size = 0,
      n = 0;
    for (let i = 0; i + 960 <= sum.length; i += 960) {
      size += roundTrip(
        Int16Array.from({ length: 1920 }, (_, j) =>
          Math.round(sum[i + (j >> 1)] * 32767),
        ),
      );
      n++;
    }
    assert(size < n * 3840);
    console.log(
      "Unity mono mix duplicated to stereo, MB/hour",
      ((size / n) * 50 * 3600) / 1e6,
    );
  }
  const { peak, rms } = measure(sum);
  console.log(rate, "Hz device, unity mix", { peak, rms });
}
assert.deepEqual(render(48000), render(48000), "repeatable synthesis");
