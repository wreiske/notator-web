import type { TempoChange } from "@/lib/son-parser/types";

type Point = { tick: number; seconds: number; rate: number };

interface TempoTail {
  /** End of the finite tempo map, in absolute view ticks. */
  start: number;
  length: number;
  /** Read changes with ticks relative to the requested window. */
  read: (start: number, length: number) => TempoChange[];
}

function locate(points: Point[], key: "tick" | "seconds", value: number) {
  let lo = 0;
  let hi = points.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][key] <= value) lo = mid;
    else hi = mid;
  }
  return points[lo];
}

function advance(point: Point, tick: number): Point {
  return {
    tick,
    seconds: point.seconds + (tick - point.tick) / point.rate,
    rate: point.rate,
  };
}

/** Integrate once per tempo change, in both directions. For an open
 * arrangement, retain one anchor per window and only the recent changes.
 * A backward seek can reconstruct any discarded window from the source. */
export class TempoClock {
  private readonly points: Point[];
  private readonly anchors: Point[] = [];
  private readonly recent = new Map<number, Point[]>();

  constructor(
    changes: TempoChange[],
    bpm: number,
    private readonly ticksPerBeat: number,
    private readonly tail?: TempoTail,
  ) {
    const zero = { tick: 0, seconds: 0, rate: (bpm * ticksPerBeat) / 60 };
    this.points = this.integrate(zero, changes);
    if (tail && tail.length > 0 && tail.start >= 0) {
      this.anchors.push(
        advance(locate(this.points, "tick", tail.start), tail.start),
      );
    }
  }

  private integrate(first: Point, changes: TempoChange[]) {
    const points = [{ ...first }];
    for (const change of changes) {
      const prev = points[points.length - 1];
      const tick = first.tick + change.tick;
      if (tick < prev.tick || !(change.bpm > 0)) continue;
      const rate = (change.bpm * this.ticksPerBeat) / 60;
      if (tick === prev.tick) prev.rate = rate;
      else if (rate !== prev.rate)
        points.push({ ...advance(prev, tick), rate });
    }
    return points;
  }

  private window(first: Point) {
    const cached = this.recent.get(first.tick);
    if (cached) return cached;
    const tail = this.tail!;
    const points = this.integrate(first, tail.read(first.tick, tail.length));
    this.recent.set(first.tick, points);
    if (this.recent.size > 3)
      this.recent.delete(this.recent.keys().next().value!);
    return points;
  }

  private at(key: "tick" | "seconds", value: number) {
    if (
      !this.tail ||
      !this.anchors.length ||
      !Number.isFinite(value) ||
      value < this.anchors[0][key]
    )
      return locate(this.points, key, value);
    // Keep old spans valid while the scheduler looks ahead across the edge.
    let anchor = this.anchors[this.anchors.length - 1];
    while (value >= anchor[key]) {
      const points = this.window(anchor);
      const next = advance(
        points[points.length - 1],
        anchor.tick + this.tail.length,
      );
      this.anchors.push(next);
      if (value < next[key]) return locate(points, key, value);
      anchor = next;
    }
    return locate(this.window(locate(this.anchors, key, value)), key, value);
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
