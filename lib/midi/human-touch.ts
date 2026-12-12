import type { TouchWrite } from "@/lib/son-parser/types";
import type { MidiOutput } from "./web-midi";

export interface TouchRoute {
  id: string;
  port: number;
  channel: number;
  firstNote: number;
}

export function maskLabel(value: number) {
  return [1, 2, 3].filter((n) => value & (1 << (n - 1))).join(" + ") || "None";
}

export function touchLabel(command: number, value: number) {
  if (command === 25) return value ? "Run & clock on" : "Run & clock off";
  if (command === 24)
    return "Strobe " + maskLabel(value >> 3) + " → " + maskLabel(value);
  return ["Click", "Raise", "Lower"][command - 21] + " · " + maskLabel(value);
}

/** Three independent gate lines. N:15e8c drives the clock before track
 * commands. N:15fee releases the union of pulsed lines once on that tick.
 * MIDI is an optional bridge representation for a dedicated converter.
 */
export class TouchOutputs {
  private gates = 0;
  private pending = 0;
  private at = 0;
  private strobed = false;
  private sync = false;
  private changes: { when: number; enabled: boolean }[] = [];

  constructor(
    public readonly route: TouchRoute,
    private out: MidiOutput,
  ) {}

  start(enabled: boolean, when: number) {
    this.sync = enabled;
    this.changes = [];
    if (enabled) this.write({ op: "raise", mask: 4 }, when);
  }
  private level(mask: number, high: boolean, when?: number) {
    for (let line = 0; line < 3; line++) {
      const bit = 1 << line;
      if (mask & bit && !!(this.gates & bit) !== high) {
        this.out.send(
          [
            (high ? 0x90 : 0x80) | this.route.channel,
            this.route.firstNote + line,
            high ? 127 : 0,
          ],
          when,
        );
        this.gates ^= bit;
      }
    }
  }
  clock(when: number) {
    if (this.sync) this.write({ op: "pulse", mask: 2 }, when);
  }
  write(w: TouchWrite, when: number) {
    if (this.pending && Math.abs(this.at - when) > 0.0001) this.flush();
    switch (w.op) {
      case "sync":
        this.sync = w.enabled;
        this.changes.push({ when, enabled: w.enabled });
        break;
      case "pulse":
        this.level(w.mask, true, when);
        this.pending |= w.mask;
        this.at = when;
        break;
      case "raise":
      case "lower":
        this.level(w.mask, w.op === "raise", when);
        break;
      case "strobe":
        // Only bits 7,6,5,2 are driven. The lossless shifted value fits
        // a single 7-bit CC for each of the four phases.
        for (const bus of w.sequence)
          this.out.send([0xb0 | this.route.channel, 16, bus >> 2], when);
        this.strobed = true;
        break;
    }
  }
  flush() {
    if (this.pending) {
      this.level(this.pending, false, this.at);
      this.pending = 0;
    }
    const now = performance.now();
    while (this.changes.length > 1 && this.changes[1].when <= now)
      this.changes.shift();
  }
  enabledAt(when: number, initial: boolean) {
    for (let i = this.changes.length - 1; i >= 0; i--)
      if (this.changes[i].when <= when) return this.changes[i].enabled;
    return initial;
  }
  stop() {
    this.pending = 0;
    this.sync = false;
    // Port panic clears the queue. A queued release may never have left
    // the computer. Send explicit offs for the entire reserved range.
    for (let n = 0; n < 3; n++)
      this.out.send([0x80 | this.route.channel, this.route.firstNote + n, 0]);
    if (this.strobed) this.out.send([0xb0 | this.route.channel, 16, 0]);
    this.strobed = false;
    this.gates = 0;
  }
}
