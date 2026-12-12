import type { TimecodeWindow } from "@/lib/son-parser/types";

/** MIDI Clock sends 24 pulses per quarter, independent of song resolution. */
export const PULSE_TICKS = 8;
export type ClockState = "internal" | "ready" | "locked" | "waiting" | "local";

/** Estimate spacing only for interpolation within a pulse. Position always
 * comes from the incoming pulse count. A dropped packet is never invented. */
export class MidiPulseClock {
  private previous?: number;
  private intervals: number[] = [];
  private estimate = 0;

  clear(): void {
    this.previous = undefined;
    this.intervals = [];
    this.estimate = 0;
  }

  observe(timestampMs: number): void {
    if (!Number.isFinite(timestampMs)) return;
    const previous = this.previous;
    this.previous = timestampMs;
    if (previous === undefined) return;
    const delta = timestampMs - previous;
    if (delta > 200 || delta < 0) {
      this.intervals = [];
      return;
    }
    if (delta < 5 || delta > 150) return;
    this.intervals.push(delta);
    if (this.intervals.length > 6) this.intervals.shift();
    const values = this.intervals;
    const last = values.at(-2);
    // A genuine tempo change persists for more than one interval.
    // Ignore individual noisy callbacks when estimating the next pulse.
    if (
      last &&
      this.estimate &&
      Math.abs(delta - last) < last * 0.08 &&
      Math.abs(delta - this.estimate) > this.estimate * 0.2
    ) {
      this.intervals = [last, delta];
    }
    this.estimate =
      this.intervals.reduce((sum, v) => sum + v, 0) / this.intervals.length;
  }

  periodMs(songBpm: number): number {
    return Math.min(100, Math.max(10, this.estimate || 2500 / songBpm));
  }

  bpm(songBpm: number): number {
    return 2500 / this.periodMs(songBpm);
  }
}

export interface TimecodeRun {
  step: 1 | 2;
  frame: number;
  fpsCode: number;
  window: TimecodeWindow;
  timestamp: number;
}

export interface ExternalRun {
  timecode?: TimecodeRun;
  pending: number;
  /** The request may be superseded while Web Audio is opening. */
  ready: boolean;
  lastInputMs: number;
  waiting: boolean;
  resumeAfterTick: boolean;
}

/** Only this interval may be queued. Stored tempo events do not affect it. */
export interface PulseWindow {
  from: number;
  through: number;
  secondsPerTick: number;
}
