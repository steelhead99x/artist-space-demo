// Trim PCM before decoding. Never allocate a whole song for one loop.
async function wave(file, seconds) {
  const view = new DataView(await file.slice(0, 65536).arrayBuffer());
  if (
    view.byteLength < 12 ||
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57415645
  )
    return;
  let rate, stride;
  for (let i = 12; i + 8 <= view.byteLength;) {
    const name = view.getUint32(i),
      size = view.getUint32(i + 4, true),
      start = i + 8;
    if (start + size > file.size) throw Error();
    if (name === 0x666d7420) {
      if (size < 16) throw Error();
      const channels = view.getUint16(start + 2, true);
      if (channels < 1 || channels > 2) throw RangeError();
      const type = view.getUint16(start, true);
      if (![1, 3, 65534].includes(type)) return;
      rate = view.getUint32(start + 4, true);
      stride = view.getUint16(start + 12, true);
      if (
        !rate ||
        !stride ||
        stride !== channels * Math.ceil(view.getUint16(start + 14, true) / 8)
      )
        throw Error();
    }
    if (name === 0x64617461 && stride) {
      const bytes = Math.min(size, Math.ceil(seconds * rate) * stride);
      const data = await file.slice(0, start + bytes).arrayBuffer();
      const output = new DataView(data);
      output.setUint32(4, data.byteLength - 8, true);
      output.setUint32(i + 4, bytes, true);
      return data;
    }
    i = start + size + (size % 2);
  }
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
let moduleReady;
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
  moduleReady ??= ctx.audioWorklet
    .addModule(new URL("./clip.js", import.meta.url))
    .catch((e) => {
      moduleReady = null;
      throw e;
    });
  await moduleReady;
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
        data ? resolve(data) : reject(RangeError());
      player.onplaying = () => {
        player.onplaying = null;
        source.connect(tap).connect(ctx.destination);
      };
      player.play().catch(reject);
    });
    const result = ctx.createBuffer(2, length, ctx.sampleRate);
    planes.forEach((data, i) => result.copyToChannel(data, i));
    return result;
  } finally {
    clearTimeout(timer);
    if (cancel) signal.removeEventListener("abort", cancel);
    player.onerror = player.ontimeupdate = null;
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
