export class ChannelError extends Error {}

// Skip metadata without buffering it. Produce a bounded WAV containing
// only the format descriptor and complete PCM frames from the loop.
async function wave(file, seconds) {
  const read = async (start, size) =>
    new DataView(await file.slice(start, start + size).arrayBuffer());
  const view = await read(0, 12);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x52494646 ||
      view.getUint32(8) !== 0x57415645) return;
  const end = view.getUint32(4, true) + 8;
  if (end > file.size) throw Error("Truncated WAV");
  let fmt, rate, stride;
  for (let i = 12, chunks = 0; i + 8 <= end; chunks++) {
    if (chunks >= 1024) throw Error("Too many WAV chunks");
    const header = await read(i, 8);
    const name = header.getUint32(0), size = header.getUint32(4, true), start = i + 8;
    if (start + size > end) throw Error("Truncated WAV chunk");
    if (name === 0x666d7420) {
      if (size < 16 || fmt) throw Error("Invalid WAV format");
      fmt = await read(start, Math.min(size, 40));
      const channels = fmt.getUint16(2, true);
      if (channels < 1 || channels > 2) throw new ChannelError();
      let type = fmt.getUint16(0, true);
      if (type === 65534) {
        if (size < 40 || fmt.getUint16(16, true) < 22 ||
            fmt.getUint16(16, true) + 18 > size ||
            fmt.getUint32(28) !== 0x00001000 ||
            fmt.getUint32(32) !== 0x800000aa ||
            fmt.getUint32(36) !== 0x00389b71)
          throw Error("Invalid WAV subformat");
        type = fmt.getUint32(24, true);
        if (type !== 1 && type !== 3) throw Error("Unsupported WAV subformat");
        fmt.setUint16(16, 22, true);
      } else {
        if (type !== 1 && type !== 3) return;
        fmt = new DataView(fmt.buffer, 0, 16);
      }
      rate = fmt.getUint32(4, true);
      stride = fmt.getUint16(12, true);
      const bits = fmt.getUint16(14, true);
      if (!rate || rate > 384000 || ![8, 16, 24, 32, 64].includes(bits) ||
          stride !== channels * bits / 8) throw Error("Invalid WAV format");
    }
    if (name === 0x64617461 && fmt) {
      const bytes = Math.min(size - size % stride, Math.ceil(seconds * rate) * stride);
      if (!bytes) throw Error("Empty WAV");
      const prefix = new DataView(new ArrayBuffer(28 + fmt.byteLength));
      prefix.setUint32(0, 0x52494646);
      prefix.setUint32(4, prefix.byteLength + bytes - 8, true);
      prefix.setUint32(8, 0x57415645);
      prefix.setUint32(12, 0x666d7420);
      prefix.setUint32(16, fmt.byteLength, true);
      new Uint8Array(prefix.buffer, 20).set(new Uint8Array(fmt.buffer, 0, fmt.byteLength));
      prefix.setUint32(20 + fmt.byteLength, 0x64617461);
      prefix.setUint32(24 + fmt.byteLength, bytes, true);
      return new Blob([prefix, file.slice(start, start + bytes)]).arrayBuffer();
    }
    i = start + size + (size % 2);
  }
  throw Error("Missing WAV data");
}
// MPEG Layer III frames carry their own bitrate, including in VBR files.
// Stop on a complete frame, allowing for decoder priming and encoder delay.
async function mp3(file, seconds) {
  const header = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  let start = 0;
  if (header[0] === 73 && header[1] === 68 && header[2] === 51) {
    start = 10 + header.slice(6, 10).reduce((n, b) => 128 * n + (b & 127), 0);
  }
  const bytes = new Uint8Array(
    await file
      .slice(start, start + Math.ceil((seconds + 1) * 40000))
      .arrayBuffer(),
  );
  let at = 0,
    duration = 0;
  while (at + 4 <= bytes.length) {
    const version = (bytes[at + 1] >> 3) & 3;
    if (bytes[at] !== 255 || (bytes[at + 1] & 230) !== 226 || version === 1)
      return;
    const mpeg1 = version === 3;
    const format = bytes[at + 2];
    const rate =
      [44100, 48000, 32000][(format >> 2) & 3] /
      (mpeg1 ? 1 : version === 2 ? 2 : 4);
    const bitrate = (
      mpeg1
        ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
        : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
    )[format >> 4];
    if (!rate || !bitrate) return;
    const samples = mpeg1 ? 1152 : 576;
    at += Math.floor((samples * 125 * bitrate) / rate) + ((format >> 1) & 1);
    duration += samples / rate;
    if (duration > seconds + 0.25 && at <= bytes.length)
      return bytes.buffer.slice(0, at);
  }
}
const modules = new WeakMap();
export async function readLoop(ctx, file, seconds, duration, signal, progress) {
  const wav = await wave(file, seconds);
  signal.throwIfAborted();
  if (wav || duration <= seconds)
    return ctx.decodeAudioData(wav || (await file.arrayBuffer()));
  if (file.type === "audio/mpeg" || /\.mp3$/i.test(file.name)) {
    const part = await mp3(file, seconds);
    signal.throwIfAborted();
    if (part) {
      try {
        const decoded = await ctx.decodeAudioData(part);
        if (decoded.duration >= seconds) return decoded;
      } catch {
        /* Try the native streaming decoder below. */
      }
    }
  }
  // Let the browser demux longer compressed files incrementally.
  if (!modules.has(ctx)) {
    modules.set(ctx, ctx.audioWorklet.addModule(new URL("./clip.js", import.meta.url))
      .catch((error) => {
        modules.delete(ctx);
        throw error;
      }));
  }
  await modules.get(ctx);
  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  const player = new Audio();
  const length = Math.round(ctx.sampleRate * seconds);
  let tap, source, timer, cancel;
  try {
    player.src = url;
    source = ctx.createMediaElementSource(player);
    tap = new AudioWorkletNode(ctx, "loop-tap", {
      processorOptions: { length },
    });
    const planes = await new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => reject(Error()), 35000);
      player.onerror = tap.onprocessorerror = () => reject(Error());
      player.ontimeupdate = () =>
        progress(Math.ceil(Math.max(0, seconds - player.currentTime)));
      tap.port.onmessage = ({ data }) =>
        data?.length ? resolve(data) : reject(data === null ? new ChannelError() : Error());
      player.onended = () => tap.port.postMessage("finish");
      source.connect(tap).connect(ctx.destination);
      player.play().catch(reject);
    });
    const result = ctx.createBuffer(2, planes[0].length, ctx.sampleRate);
    planes.forEach((data, i) => result.copyToChannel(data, i));
    return result;
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener("abort", cancel);
    player.onerror = player.onended = player.ontimeupdate = null;
    player.pause();
    tap?.port.postMessage(null);
    tap?.port.close();
    tap?.disconnect();
    source?.disconnect();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
  }
}
