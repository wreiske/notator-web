// The only audio output is the test sweep. The input is analysed on the
// rendering thread and never monitored or posted to the main thread.
class StudioReturn extends AudioWorkletProcessor {
  constructor() {
    super();
    this.stride = Math.max(1, Math.round(sampleRate / 12000));
    const width = Math.round((0.024 * sampleRate) / this.stride);
    this.sweep = new Float32Array(width * this.stride);
    this.ref = new Float32Array(width);
    this.history = new Float32Array(width);
    this.norm = 0;
    for (let i = 0; i < this.sweep.length; i++) {
      const t = i / sampleRate;
      const x = i / this.sweep.length;
      // Quiet Hann-windowed sweep from 550 to 2600 Hz.
      const s =
        Math.sin(Math.PI * x) ** 2 *
        Math.sin(2 * Math.PI * t * (550 + 1025 * x));
      this.sweep[i] = s * 0.03;
      this.ref[Math.floor(i / this.stride)] += s / this.stride;
    }
    for (const s of this.ref) this.norm += s * s;
    this.period = Math.round((0.8 * sampleRate) / this.stride) * this.stride;
    // Stagger the origins. A very long return that slips into the next
    // window must not masquerade as three identical, much shorter delays.
    this.rests = [0.08, 0, 0.14].map((s) => Math.round(s * sampleRate));
    this.start = -1;
    this.at = 0;
    this.origin = 0;
    this.dc = 0;
    this.highpass = 480 / sampleRate;
    this.readings = [];
  }

  // Compare each possible arrival with the reference. Using a box average
  // every ~80 microseconds bounds work across 16–192 kHz audio devices.
  compare(sample, offset) {
    const a = this.history;
    const n = a.length;
    this.energy += sample * sample - a[this.head] ** 2;
    a[this.head++] = sample;
    if (this.head === n) this.head = 0;
    const delay = offset + 1 - this.sweep.length;
    if (delay < 0 || this.energy < n * 1e-10) return;
    let dot = 0;
    for (let i = 0, j = this.head; i < n; i++) {
      dot += this.ref[i] * a[j++];
      if (j === n) j = 0;
    }
    const match = Math.abs(dot) / Math.sqrt(this.norm * this.energy);
    if (match > this.best) {
      this.best = match;
      this.delay = (1000 * delay) / sampleRate;
    }
  }

  process(inputs, outputs) {
    const output = outputs[0][0];
    const input = inputs[0]?.[0];
    if (this.start === -1)
      this.start = currentFrame + Math.round(0.3 * sampleRate);
    for (let i = 0; i < output.length; i++) {
      const k = currentFrame + i - this.start;
      if (k < 0) continue;
      if (k !== this.at++) {
        this.port.postMessage(null);
        return false;
      }
      const offset = k - this.origin;
      if (offset < 0) continue;
      if (offset === 0) {
        this.energy = this.head = this.sum = this.best = 0;
        this.history.fill(0);
      }
      if (offset < this.sweep.length) output[i] = this.sweep[offset];
      const s = input?.[i] || 0;
      this.dc += this.highpass * (s - this.dc);
      this.sum += s - this.dc;
      if ((offset + 1) % this.stride === 0) {
        this.compare(this.sum / this.stride, offset);
        this.sum = 0;
      }
      if (offset + 1 === this.period) {
        this.readings.push(this.best >= 0.4 ? this.delay : null);
        if (this.readings.length === 4) {
          this.port.postMessage(this.readings);
          return false;
        }
        this.origin += this.period + this.rests[this.readings.length - 1];
      }
    }
    return true;
  }
}
registerProcessor("studio-return", StudioReturn);
