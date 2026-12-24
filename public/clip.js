// A muted tap. Allocate once and stop after eight bars, regardless of file length.
class LoopTap extends AudioWorkletProcessor {
  constructor({ processorOptions: { length } }) {
    super();
    this.planes = [new Float32Array(length), new Float32Array(length)];
    this.at = 0;
    this.port.onmessage = ({ data }) => {
      if (data === "finish" && !this.closed) {
        const planes = this.at ? this.planes.map((p) => p.subarray(0, this.at)) : [];
        this.port.postMessage(planes, planes.map((p) => p.buffer));
      }
      this.closed = true;
    };
  }
  process([channels]) {
    if (this.closed) return false;
    if (!channels.length) return true;
    if (channels.length > 2) {
      this.closed = true;
      this.port.postMessage(null);
      return false;
    }
    const remaining = this.planes[0].length - this.at;
    const count = Math.min(channels[0].length, remaining);
    for (let i = 0; i < 2; i++)
      this.planes[i].set(
        (channels[i] || channels[0]).subarray(0, count),
        this.at,
      );
    this.at += count;
    if (count === remaining) {
      this.closed = true;
      this.port.postMessage(
        this.planes,
        this.planes.map((p) => p.buffer),
      );
      return false;
    }
    return true;
  }
}
registerProcessor("loop-tap", LoopTap);
