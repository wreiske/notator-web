// Measure arrival timestamps from one selected Web MIDI input. A long
// cable gap can also be a deliberate change of tempo. Never repair it.
export class ClockCheck {
  private intervals: number[] = [];
  private previous?: number;
  private pulses = 0;
  private transport: "Start" | "Continue" | "Stop" | undefined;

  receive(status: number, ms: number) {
    if (status === 0xfa || status === 0xfb || status === 0xfc) {
      this.transport =
        status === 0xfa ? "Start" : status === 0xfb ? "Continue" : "Stop";
      this.previous = undefined;
      if (status !== 0xfc) {
        this.intervals = [];
        this.pulses = 0;
      }
      return;
    }
    if (status !== 0xf8 || !Number.isFinite(ms) || ms < 0) return;
    if (this.previous !== undefined) {
      if (ms < this.previous) return;
      // Keep zero intervals. Some interfaces deliver a group all at once.
      if (this.intervals.length === 96) this.intervals.shift();
      this.intervals.push(ms - this.previous);
    }
    this.previous = ms;
    this.pulses++;
  }

  read() {
    const a = this.intervals;
    const n = a.length;
    const beat = n < 24 ? 0 : a.slice(-24).reduce((t, x) => t + x, 0);
    const sorted = [...a].sort((x, y) => x - y);
    const median = n
      ? (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2
      : 0;
    const jitter =
      median > 0 && n >= 24
        ? sorted.map((v) => Math.abs(v - median)).sort((x, y) => x - y)[
            Math.ceil(n * 0.95) - 1
          ]
        : undefined;
    return {
      pulses: this.pulses,
      intervals: n,
      transport: this.transport,
      bpm: beat > 0 ? 60000 / beat : undefined,
      jitter,
      longest: sorted[n - 1] as number | undefined,
      gaps:
        jitter === undefined
          ? undefined
          : a.filter((v) => v > 1.5 * median).length,
      grouped: a.filter((v) => v === 0).length,
    };
  }
}
