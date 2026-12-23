// One independent stereo packet. Predict from the previous two samples of
// the same channel, then pack 32 residuals per block. Incompressible audio
// falls back to a plain 3,840-byte PCM packet with no size penalty.
const size = 3840;
export function pack(buffer) {
  if (buffer?.byteLength !== size) throw RangeError("Expected a 3840-byte stereo packet");
  const pcm = new DataView(buffer);
  const out = new Uint8Array(size);
  const block = new Uint16Array(32);
  let n = 0;
  for (let offset = 0; offset < size; offset += 64) {
    let mask = 0;
    for (let i = 0; i < 32; i++) {
      const j = offset + i * 2;
      const prediction =
        (j >= 4 ? 2 * pcm.getInt16(j - 4, true) : 0) -
        (j >= 8 ? pcm.getInt16(j - 8, true) : 0);
      const delta = ((pcm.getInt16(j, true) - prediction) << 16) >> 16;
      mask |= block[i] = (delta << 1) ^ (delta >> 15);
    }
    const bits = 32 - Math.clz32(mask);
    if (n + 1 + 4 * bits >= size) return new Uint8Array(buffer);
    out[n++] = bits;
    let pool = 0,
      count = 0;
    for (let i = 0; i < 32; i++) {
      pool |= block[i] << count;
      count += bits;
      while (count >= 8) {
        out[n++] = pool & 255;
        pool >>>= 8;
        count -= 8;
      }
    }
  }
  return out.slice(0, n);
}
export function unpack(bytes) {
  if (bytes.length === size) return bytes.slice().buffer;
  if (bytes.length > size) throw Error("Oversized stereo packet");
  const pcm = new DataView(new ArrayBuffer(size));
  let n = 0;
  for (let offset = 0; offset < size; offset += 64) {
    const bits = bytes[n++];
    if (!(bits <= 16) || n + 4 * bits > bytes.length)
      throw Error("Invalid stereo block");
    let pool = 0,
      count = 0;
    for (let i = 0; i < 32; i++) {
      while (count < bits) {
        pool |= bytes[n++] << count;
        count += 8;
      }
      const z = pool & ((1 << bits) - 1);
      pool >>>= bits;
      count -= bits;
      const j = offset + i * 2;
      const prediction =
        (j >= 4 ? 2 * pcm.getInt16(j - 4, true) : 0) -
        (j >= 8 ? pcm.getInt16(j - 8, true) : 0);
      pcm.setInt16(j, prediction + ((z >>> 1) ^ -(z & 1)), true);
    }
  }
  if (n !== bytes.length) throw Error("Extra stereo data");
  return pcm.buffer;
}
