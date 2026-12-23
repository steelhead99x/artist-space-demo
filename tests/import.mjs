import assert from "node:assert/strict";
import { readLoop, ChannelError } from "../public/import.js";
import { pack } from "../public/packet.js";

for (const size of [0, 3839, 3841]) assert.throws(() => pack(new ArrayBuffer(size)), RangeError);

function wav({ channels = 2, guid = 1, size = 40 } = {}) {
  const junk = 65500; // fmt starts inside the original 64 KiB window but ends outside it.
  const offset = 28 + junk;
  const data = Buffer.alloc(offset + size + 16);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEJUNK", 8);
  data.writeUInt32LE(junk, 16);
  data.write("fmt ", offset - 8);
  data.writeUInt32LE(size, offset - 4);
  data.writeUInt16LE(65534, offset);
  data.writeUInt16LE(channels, offset + 2);
  data.writeUInt32LE(48000, offset + 4);
  data.writeUInt32LE(192000, offset + 8);
  data.writeUInt16LE(4, offset + 12);
  data.writeUInt16LE(16, offset + 14);
  if (size >= 40) {
    data.writeUInt16LE(22, offset + 16);
    data.writeUInt16LE(16, offset + 18);
    data.writeUInt32LE(guid, offset + 24);
    data.write("00001000800000aa00389b71", offset + 28, "hex");
  }
  data.write("data", offset + size);
  data.writeUInt32LE(8, offset + size + 4);
  data.writeUInt16LE(1234, offset + size + 8);
  return new Blob([data]);
}
const load = (file) => readLoop({decodeAudioData: b => Buffer.from(b)}, file, 1, 10, new AbortController().signal);
const clip = await load(wav());
assert.equal(clip.length, 76);
assert.equal(clip.readUInt16LE(68), 1234);
await assert.rejects(load(wav({channels: 3})), ChannelError);
await assert.rejects(load(wav({guid: 7})), /subformat/);
await assert.rejects(load(wav({size: 16})), /subformat/);
await assert.rejects(load(wav().slice(0, 65536)), /Truncated/);

// Render a short final block, then deliver the media element's ended event.
// No timer or browser-specific decoder is needed for this test.
let LoopTap, tap, connected, loads = 0;
globalThis.AudioWorkletProcessor = class { port = {}; };
globalThis.registerProcessor = (name, processor) => { if (name === "loop-tap") LoopTap = processor; };
await import("../public/clip.js");
globalThis.AudioWorkletNode = class {
  constructor(ctx, name, options) {
    const processor = new LoopTap(options);
    this.port = {
      postMessage: data => processor.port.onmessage({ data }),
      close() {},
    };
    processor.port.postMessage = data => this.port.onmessage({ data });
    tap = processor;
  }
  connect() { connected = true; }
  disconnect() { connected = false; }
};
globalThis.Audio = class {
  async play() {
    assert.equal(connected, true);
    tap.process([[new Float32Array([0.5, -0.25])]]);
    this.onended();
  }
  pause() {}
  removeAttribute() {}
  load() {}
};
const context = () => ({
  sampleRate: 48000,
  audioWorklet: { async addModule() { loads++; } },
  createMediaElementSource: () => ({ connect(node) { return node; }, disconnect() {} }),
  createBuffer: (channels, length) => ({
    channels, length, copyToChannel(samples, channel) { this[channel] = [...samples]; },
  }),
});
const first = context();
for (const ctx of [first, first, context()]) {
  const result = await readLoop(ctx, new Blob(["compressed"]), 1, 2, new AbortController().signal);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], [0.5, -0.25]);
  assert.deepEqual(result[1], result[0]);
  assert.equal(connected, false);
}
assert.equal(loads, 2);
console.log("WAV bounds, packet length, partial imports and context isolation passed");
