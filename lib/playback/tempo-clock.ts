import type { TempoChange } from "@/lib/son-parser/types";

/** Cumulative, unscaled seconds at each tempo change. Both directions use
 * the same segment table so a row boundary always lands on the same sample. */
export class TempoClock {
  private readonly points: { tick: number; seconds: number; rate: number }[];

  constructor(changes: TempoChange[], bpm: number, ticksPerBeat: number) {
    const points = [{ tick: 0, seconds: 0, rate: (bpm * ticksPerBeat) / 60 }];
    for (const change of changes) {
      const prev = points[points.length - 1];
      if (change.tick < prev.tick || !(change.bpm > 0)) continue;
      const rate = (change.bpm * ticksPerBeat) / 60;
      if (change.tick === prev.tick) prev.rate = rate;
      else
        points.push({
          tick: change.tick,
          seconds: prev.seconds + (change.tick - prev.tick) / prev.rate,
          rate,
        });
    }
    this.points = points;
  }

  private at(key: "tick" | "seconds", value: number) {
    let lo = 0;
    let hi = this.points.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.points[mid][key] <= value) lo = mid;
      else hi = mid;
    }
    return this.points[lo];
  }

  seconds(tick: number): number {
    const p = this.at("tick", tick);
    return p.seconds + (tick - p.tick) / p.rate;
  }

  tick(seconds: number): number {
    const p = this.at("seconds", seconds);
    return p.tick + (seconds - p.seconds) * p.rate;
  }

  bpm(tick: number, ticksPerBeat: number): number {
    return (60 * this.at("tick", tick).rate) / ticksPerBeat;
  }
}
