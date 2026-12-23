// One 20 ms packet holds 960 stereo frames. The wire format is signed,
// interleaved, little-endian PCM16. The Web Audio graph uses float planes.
const frames = 960;
const packetBytes = frames * 4;

function pcm(x) {
  return Math.max(-32768, Math.min(32767, Math.round(x * 32768)));
}

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.running = true;
    // Twelve transferable packets in flight and one writable packet.
    this.pool = Array.from({ length: 13 }, () => new DataView(new ArrayBuffer(packetBytes)));
    this.packet = this.pool.pop();
    this.offset = 0;
    this.port.onmessage = ({ data }) => {
      if (data) {
        this.media = data;
        data.onmessage = ({ data: buffer }) => {
          if (buffer?.byteLength === packetBytes && this.pool.length < 12)
            this.pool.push(new DataView(buffer));
        };
        return;
      }
      this.media?.close();
      this.running = false;
    };
  }

  process([channels]) {
    if (!this.running) return false;
    if (!this.media || !channels.length) return true;
    const [left, right = left] = channels;
    for (let i = 0; i < left.length; i++) {
      this.packet.setInt16(this.offset, pcm(left[i]), true);
      this.packet.setInt16(this.offset + 2, pcm(right[i]), true);
      this.offset += 4;
      if (this.offset === packetBytes) {
        const { buffer } = this.packet;
        if (this.pool.length) {
          this.media.postMessage({ buffer, end: currentFrame + i + 1 }, [
            buffer,
          ]);
          this.packet = this.pool.pop();
        }
        this.offset = 0;
      }
    }
    // The output stays silent. The caller owns local monitoring.
    return true;
  }
}

class Playout extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.fade = 0;
    this.tail = new Float32Array(2 * 240);
    this.running = true;
    this.playing = false;
    this.offset = 0;
    this.port.onmessage = ({ data: media }) => {
      if (media) {
        this.media = media;
        media.onmessage = receive;
      } else {
        this.media?.close();
        receive({ data: null });
      }
    };
    const receive = ({ data }) => {
      if (data === null) {
        this.running = false;
        this.queue.length = 0;
        return;
      }
      if (data.byteLength !== packetBytes) return;
      // Drop stale audio after a stall instead of building unbounded delay.
      if (this.queue.length === 12) {
        // Blend 5 ms of the interrupted stream into the resumed audio.
        if (this.playing) {
          for (let i = 0; i < this.tail.length; i++) {
            const pos = this.offset + i * 2;
            this.tail[i] = this.queue[Math.floor(pos / packetBytes)]
              .getInt16(pos % packetBytes, true) / 32768;
          }
          this.fade = 240;
        }
        this.queue.splice(0, 6);
        this.offset = 0;
      }
      this.queue.push(new DataView(data));
    };
  }

  process(_, [[left, right]]) {
    if (!this.running) return false;
    if (!this.playing && this.queue.length < 6) return true;
    this.playing = true;
    for (let i = 0; i < left.length; i++) {
      const packet = this.queue[0];
      if (!packet) {
        this.playing = false;
        break;
      }
      left[i] = packet.getInt16(this.offset, true) / 32768;
      right[i] = packet.getInt16(this.offset + 2, true) / 32768;
      if (this.fade) {
        const j = (240 - this.fade) * 2;
        const weight = this.fade-- / 240;
        left[i] += (this.tail[j] - left[i]) * weight;
        right[i] += (this.tail[j + 1] - right[i]) * weight;
      }
      this.offset += 4;
      if (this.offset === packetBytes) {
        this.queue.shift();
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("artsp-capture", Capture);
registerProcessor("artsp-playout", Playout);
