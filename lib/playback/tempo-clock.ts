import type { TempoChange } from "@/lib/son-parser/types";

type Point = {
  tick: number;
  seconds: number;
  rate: number;
  bpm: number;
  services: number;
  perTick: number;
};

/** At high resolution N:172da switches from one to two file ticks
 * per carry above 144.00 BPM. The engine stores whole hundredths. */
export function stDoubleStep(bpm: number, fileScale: number) {
  return fileScale > 1 && Math.floor(bpm * 100 + 1e-8) > 14_400;
}

/** Internal ST Timer A. N:17276 sets /16, 110 and the fixed-point
 * coefficient 0x3aaa. N:172d2 runs a double increment at 384 PPQN
 * through 144 BPM, then advances two file ticks per carry. Use the
 * average rate, leaving individual Web Audio events sample-accurate. */
export function atariTickRate(bpm: number, fileScale: number) {
  const hundredths = Math.min(
    25_000,
    Math.max(2_500, Math.floor(bpm * 100 + 1e-8)),
  );
  const ticks = fileScale > 1 && !stDoubleStep(bpm, fileScale) ? 2 : 1;
  const increment = Math.floor((hundredths * ticks * 0x3aaa) / 10_000);
  return ((2_457_600 / (16 * 110)) * (increment / 65_536)) / ticks;
}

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
    bpm: point.bpm,
    services: point.services + (tick - point.tick) * point.perTick,
    perTick: point.perTick,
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
    private readonly atariScale = 0,
  ) {
    const zero = {
      tick: 0,
      seconds: 0,
      bpm,
      rate: this.rate(bpm),
      services: 0,
      perTick: this.perTick(bpm),
    };
    const first = Math.min(changes[0]?.tick ?? 0, 0);
    if (first < 0) {
      // Integrate pickups forwards and keep the public origin at bar 1.
      this.points = this.integrate({ ...zero, tick: first }, changes, 0);
      const atZero = advance(locate(this.points, "tick", 0), 0);
      for (const point of this.points) {
        point.seconds -= atZero.seconds;
        point.services -= atZero.services;
      }
    } else {
      this.points = this.integrate(zero, changes);
    }
    if (tail && tail.length > 0 && tail.start >= 0) {
      this.anchors.push(
        advance(locate(this.points, "tick", tail.start), tail.start),
      );
    }
  }

  rate(bpm: number) {
    return this.atariScale && this.ticksPerBeat === 192
      ? atariTickRate(bpm, this.atariScale)
      : (bpm * this.ticksPerBeat) / 60;
  }

  private perTick(bpm: number) {
    return this.atariScale === 2 && !stDoubleStep(bpm, this.atariScale) ? 2 : 1;
  }

  private integrate(first: Point, changes: TempoChange[], origin = first.tick) {
    const points = [{ ...first }];
    for (const change of changes) {
      const prev = points[points.length - 1];
      const tick = origin + change.tick;
      if (tick < prev.tick || !(change.bpm > 0)) continue;
      const rate = this.rate(change.bpm);
      const perTick = this.perTick(change.bpm);
      if (tick === prev.tick) {
        prev.rate = rate;
        prev.bpm = change.bpm;
        prev.perTick = perTick;
      } else if (change.bpm !== prev.bpm)
        points.push({ ...advance(prev, tick), rate, bpm: change.bpm, perTick });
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

  /** Timer services between song positions on an otherwise idle ST.
   * High resolution advances two file ticks per service above 144 BPM. */
  services(tick: number): number {
    const p = this.at("tick", tick);
    return p.services + (tick - p.tick) * p.perTick;
  }

  tick(seconds: number): number {
    const p = this.at("seconds", seconds);
    return p.tick + (seconds - p.seconds) * p.rate;
  }

  bpm(tick: number, ticksPerBeat: number): number {
    // The panel displays the requested tempo, including in ST mode.
    return this.at("tick", tick).bpm * (this.ticksPerBeat / ticksPerBeat);
  }
}
