// This worklet has no audio outputs. Only threshold crossings and level
// leave the audio rendering thread. currentFrame is the context sample clock.
class LtcEdges extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.input = processorOptions.channel;
    this.edges = new Uint32Array(Math.ceil(sampleRate / 100) + 512);
    this.next = 0;
    this.at = 0;
    this.peak = 0;
    this.dc = 0;
    this.high = false;
    this.threshold = 0.012;
    this.coeff = 120 / sampleRate;
  }
  process(inputs) {
    const channels = inputs[0];
    const data = channels[this.input];
    if (data) {
      for (let i = 0; i < data.length; ++i) {
        const sample = data[i] - this.dc;
        this.dc += sample * this.coeff;
        this.peak = Math.max(this.peak, Math.abs(sample));
        if (this.high ? sample < -this.threshold : sample > this.threshold) {
          this.high = !this.high;
          this.edges[this.next++] = currentFrame + i;
          if (this.next === this.edges.length) this.send(channels.length);
        }
      }
    }
    if (currentFrame >= this.at) this.send(channels.length);
    return true;
  }
  send(channels) {
    const edges = this.edges.slice(0, this.next);
    this.port.postMessage({ edges, channels, peak: this.peak }, [edges.buffer]);
    this.threshold = Math.max(0.012, this.peak * 0.14);
    this.peak = this.next = 0;
    this.at = currentFrame + sampleRate / 125;
  }
}

registerProcessor("ltc-edges", LtcEdges);
