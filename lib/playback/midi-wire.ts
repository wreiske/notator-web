import { MIDI_BYTE_MS } from "@/lib/midi/bulk-transfer";
import type { MidiOutput } from "@/lib/midi/web-midi";
import { atariTickRate, stDoubleStep } from "./tempo-clock";

/** Milliseconds from Start to the first dispatch and the subsequent
 * clock's origin. 3.21 continues to take interrupts during START. At
 * N:175c6 the running tick is restored, then N:15e14 drains overdue
 * events. Use a mean preparation time measured on the monochrome ST.
 * These estimates affect the optional MIDI output only. */
export function stStartTiming(
  header: number,
  opening: number,
  fileScale: number,
) {
  const rate = atariTickRate(header, fileScale);
  const double = fileScale === 2 && !stDoubleStep(header, fileScale);
  const interrupt = 1000 / (rate * (double ? 2 : 1));
  const carries = Math.floor(10.35 / interrupt);
  const reset = carries * interrupt - 0.2;
  const release = 13.6 + 0.19 * carries;
  // A tempo event at the start takes effect while draining this first
  // batch. The pending ticks accumulated at the tempo in the header.
  const change = release + 3;
  const phase =
    change - ((change - reset) * rate) / atariTickRate(opening, fileScale);
  // Never backdate a packet. A large tempo drop may already have used
  // some of the first beat. Keep the initial hold within the live window.
  return {
    hold: Math.min(85, release - Math.min(0, phase)),
    offset: Math.max(0, phase),
  };
}

export type PendingAttack = {
  out: MidiOutput;
  timestamp: number;
  slot: number;
  channel: number;
  note: number;
};
type Packet = {
  at: number;
  size: number;
  send: (at: number) => boolean | void;
  slot?: number;
  dump?: boolean;
  keepRelease?: boolean;
};
type Cable = {
  ready: number;
  bytes: number;
  packets: Packet[];
  unsorted: boolean;
};
type Launch = { hold: number; offset: number };

// Web MIDI needs complete packets including every status byte. Pace
// by the physical destination's id even if multiple logical ports share
// it. The scheduler can visit a click after or before a note of another
// timestamp. Sort each batch, retaining insertion order on equal ticks.
export class MidiWire {
  private readonly cables = new Map<string, Cable>();
  private closed = false;
  private fault?: string;
  constructor(
    private readonly start: number,
    private readonly timing: Launch,
    private readonly attack: (note: PendingAttack) => void,
  ) {}

  cancel() {
    this.closed = true;
    this.cables.clear();
  }

  private remove(match: (packet: Packet) => boolean) {
    for (const cable of this.cables.values())
      cable.packets = cable.packets.filter((p) => {
        if (!match(p)) return true;
        cable.bytes -= p.size;
        return false;
      });
  }

  cancelDumps() {
    this.remove((p) => !!p.dump);
  }

  mute(audible: (slot: number) => boolean) {
    this.remove(
      (p) => p.slot !== undefined && !p.keepRelease && !audible(p.slot),
    );
  }

  private queue(id: string, packet: Packet) {
    if (this.closed || this.fault) return false;
    let cable = this.cables.get(id);
    if (!cable) {
      cable = {
        ready: this.start + this.timing.hold,
        bytes: 0,
        packets: [],
        unsorted: false,
      };
      this.cables.set(id, cable);
    }
    // Retain the backlog in the player so Stop, disconnect and Panic
    // can cancel it. Bound overload even on a repeating, very dense song.
    if (
      cable.packets.length >= 16384 ||
      cable.bytes + packet.size > 2 * 1024 * 1024
    ) {
      this.fault =
        "MIDI output queue full. Check the port assignments or use Direct timing.";
      return false;
    }
    if ((cable.packets.at(-1)?.at ?? -Infinity) > packet.at)
      cable.unsorted = true;
    cable.bytes += packet.size;
    cable.packets.push(packet);
    return true;
  }

  transport(id: string, at: number, size: number, send: Packet["send"]) {
    this.queue(id, { at, size, send });
  }

  output(out: MidiOutput, slot?: number): MidiOutput {
    const write = (data: number[], at?: number, source = slot) => {
      if (this.closed) return false;
      if (at === undefined) return out.send(data);
      if (data[0] === 0xf0 && out.sysexEnabled === false) return false;
      const kind = data[0] >> 4;
      return this.queue(out.id, {
        at,
        slot: source,
        size: data.length,
        dump: data[0] === 0xf0,
        keepRelease: kind === 8 || (kind === 9 && data[2] === 0),
        send: (timestamp) => {
          if (out.send(data, timestamp) === false) return false;
          if (source !== undefined && kind === 9 && data[2] > 0)
            this.attack({
              out,
              slot: source,
              timestamp,
              channel: data[0] & 15,
              note: data[1],
            });
        },
      });
    };
    return {
      id: out.id,
      name: out.name,
      sysexEnabled: out.sysexEnabled,
      send: write,
      sendDump: write,
      afterSend: (at, arm) => {
        this.queue(out.id, { at, size: 0, send: arm, dump: true });
      },
    };
  }

  /** Send at most the next normal hardware lookahead to the driver.
   * Leave delayed notes in local memory during long setup dumps. */
  flush(now: number) {
    if (this.closed) return;
    for (const cable of this.cables.values()) {
      if (cable.unsorted) {
        cable.packets.sort((a, b) => a.at - b.at);
        cable.unsorted = false;
      }
      let count = 0;
      for (const p of cable.packets) {
        const at = Math.max(now, cable.ready, p.at + this.timing.offset);
        if (at > now + 150 || this.closed || this.fault) break;
        try {
          if (p.send(at) === false) {
            this.fault =
              "The MIDI output is unavailable. Check the port and SysEx permission.";
            break;
          }
        } catch {
          this.fault =
            "Could not send a scheduled MIDI packet. Check the output.";
          break;
        }
        count++;
        cable.bytes -= p.size;
        cable.ready = at + p.size * MIDI_BYTE_MS;
      }
      if (count) cable.packets.splice(0, count);
    }
    return this.fault;
  }

  busy(now: number) {
    for (const cable of this.cables.values())
      if (cable.packets.length || cable.ready > now) return true;
    return false;
  }
}
