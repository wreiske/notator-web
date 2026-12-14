import { MIDI_BYTE_MS } from "@/lib/midi/bulk-transfer";
import type { MidiOutput } from "@/lib/midi/web-midi";
import { atariTickRate, stDoubleStep } from "./tempo-clock";

// Intervals between F0 and F7 in long, uninterrupted 3.21 transfers.
// The model reserves a little more time than the ideal DIN byte time.
export const ST_DUMP_BYTE_MS = 0.32064;
const ST_QUEUE_BYTES = 511; // N:11ba2..11bc4 leaves one slot free.
const ST_LAG_TICKS = 0x600; // N:15be0
// The effective head start of the scan at F7 is about 116.5 ms.
// Part of the 511-byte tail is spent servicing transmit interrupts.
const ST_TX_WORK_MS = ST_QUEUE_BYTES * ST_DUMP_BYTE_MS - 116.5;

// While the last 511 bytes drain, N:15e14 can already be walking the
// overdue ticks. At high PPQN this walk sometimes outlasts the actual
// wire backlog. Approximate the work from the isolated setup321 traces
// (milliseconds per file tick, track event and F8, including interrupts).
function scanCosts(bpm: number, fileScale: number) {
  const ticksPerMs = (atariTickRate(bpm, fileScale) * fileScale) / 1000;
  const carries = ticksPerMs / (stDoubleStep(bpm, fileScale) ? 2 : 1);
  return {
    ticksPerMs,
    perMs: ticksPerMs * (0.085 + 0.006 * carries),
    event: 1.06 + 0.14 * carries,
    clock: 0.11 + 0.14 * carries,
  };
}

export type AtariStartup = {
  /** Number of file ticks advanced between N:174a8 and N:175c6. */
  readonly advanced: number;
  /** Elapsed CPU time from that first read to N:15e14. */
  readonly scanMs: number;
  readonly opening?: {
    readonly earliest: (dueMs: number) => number;
    readonly waitingTicks: number;
  };
};

/** Milliseconds from Start to the first dispatch and the subsequent
 * clock's origin. 3.21 continues to take interrupts during START. At
 * N:175c6 the running tick is restored, then N:15e14 drains overdue
 * events. Use a mean preparation time measured on the monochrome ST.
 * These estimates affect the optional MIDI output only. */
export function stStartTiming(
  header: number,
  opening: number,
  fileScale: number,
  startup?: AtariStartup,
) {
  const rate = atariTickRate(header, fileScale);
  const double = fileScale === 2 && !stDoubleStep(header, fileScale);
  const interrupt = 1000 / (rate * (double ? 2 : 1));
  const stride = stDoubleStep(header, fileScale) ? 2 : 1;
  const carries = startup ? startup.advanced / stride : Math.floor(10.35 / interrupt);
  const reset = carries * interrupt - 0.2;
  // N:174a8 precedes the first transport byte. N:15e14 precedes the
  // first dispatch. Their net lead averages 1.05 ms on the mono STE.
  const release = startup ? startup.scanMs - 1.05 : 13.6 + 0.19 * carries;
  // A tempo event at the start takes effect while draining this first
  // batch. The pending ticks accumulated at the tempo in the header.
  const dataDelay = 2.95;
  const change = release + dataDelay;
  const phase =
    change - ((change - reset) * rate) / atariTickRate(opening, fileScale);
  // Never backdate a packet. A large tempo drop may already have used
  // some of the first beat. Keep the initial hold within the live window.
  return {
    hold: Math.min(85, release - Math.min(0, phase)),
    offset: Math.max(0, phase),
    dataDelay,
    dumpByteMs: ST_DUMP_BYTE_MS,
    scan: scanCosts(opening, fileScale),
  };
}

export type PendingAttack = {
  out: MidiOutput;
  timestamp: number;
  slot: number;
  channel: number;
  note: number;
};
export type OutputFraming = "click" | "release" | "explicit";
type Packet = {
  at: number;
  size: number;
  status?: number;
  service?: number;
  framing?: "start" | "end" | "release" | "explicit";
  send: (at: number) => boolean | void;
  slot?: number;
  dump?: boolean;
  keepRelease?: boolean;
};
type Cable = {
  ready: number;
  running?: AtariRunningStatus;
  scan?: { origin: number; queued: number };
  bytes: number;
  packets: Packet[];
  unsorted: boolean;
};
type Launch = {
  hold: number;
  offset: number;
  dataDelay?: number;
  dumpByteMs?: number;
  scan?: ReturnType<typeof scanCosts>;
  runningStatus?: boolean;
  counter?: AtariServiceCounter;
  observe?: (bytes: number, reserved: number, queueMs: number) => void;
};

const STATUS_PERIOD = 254;

/** Timing input for a captured run of 3.21. The timer keeps ticking while
 * stopped. A song has neither the counter at Start nor the interruptions
 * that prevented the scan from reaching its final service. No MIDI bytes
 * or channel decisions are inputs to this calculation. */
export class AtariServiceCounter {
  private readonly phase: number;
  private readonly skipped: number[];
  get word() { return this.phase * 4 + 8; }
  get missed() { return this.skipped.length; }

  constructor(
    startWord: number,
    skipped: readonly number[] = [],
    readonly origin = 0,
    // File tick before the low-bit test at N:174d4, on a bar-one Start.
    readonly launchTick?: number,
    readonly startup?: AtariStartup,
  ) {
    if (!Number.isInteger(startWord) || startWord < 8 || startWord >= 0x400 || startWord % 4)
      throw new RangeError("Invalid ST service counter at Start.");
    if (!Number.isSafeInteger(origin) || origin < 0)
      throw new RangeError("Invalid ST counter origin.");
    if (launchTick !== undefined && (origin !== 0 || !Number.isSafeInteger(launchTick) ||
        launchTick < 0 || launchTick >= 96))
      throw new RangeError("Invalid ST timer reading before Start.");
    this.phase = (startWord - 8) / 4;
    this.skipped = [...skipped];
    for (const [i, tick] of this.skipped.entries()) {
      if (!Number.isSafeInteger(tick) || tick <= (this.skipped[i - 1] ?? 0))
        throw new RangeError("Interrupt service numbers must be positive and increasing.");
    }
  }

  wrapsAt(service: number) {
    service -= this.origin;
    let lo = 0, hi = this.skipped.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.skipped[mid] <= service) lo = mid + 1;
      else hi = mid;
    }
    return Math.floor((this.phase + service - lo) / STATUS_PERIOD);
  }
}

/** N:14784..14798 omits an unchanged channel status. 3.21 forgets
 * it at a clock write (N:17d1e) and after a click pair (N:1736c).
 * Only the reservation on a compressing DIN link changes. The host API
 * always receives complete messages, even for a repeated status. */
export class AtariRunningStatus {
  private last = 0;
  private service?: number;

  constructor(private counter?: AtariServiceCounter) {}

  forgetCounter() {
    this.counter = undefined;
    this.reset();
  }

  reset() {
    this.last = 0;
    this.service = undefined;
  }

  size(
    status: number | undefined,
    bytes: number,
    framing?: Packet["framing"],
    service?: number,
  ) {
    if (!bytes) return 0; // A reply gate puts no bytes on the link.
    // N:16438 calls N:157aa, which advances by four and clears status
    // at 0x400, restarting at eight. One wrap takes 254 services.
    // With an unknown starting phase, reserve a full byte if at least
    // half the possible phases would wrap during this quiet interval.
    if (
      this.service !== undefined &&
      service !== undefined &&
      (service < this.service || (this.counter
        ? this.counter.wrapsAt(service) !== this.counter.wrapsAt(this.service)
        : service - this.service >= STATUS_PERIOD / 2))
    )
      this.reset();
    this.service = service;
    // RMG and Locate write the literal status (N:141a6, 11602, 19264).
    if (framing === "explicit") {
      this.reset();
      return bytes;
    }
    const channel = status && status >= 0x80 && status < 0xf0 ? status : 0;
    // N:14d98 writes all three bytes without updating the saved status.
    // Only reuse it later if the actual channel on the cable still agrees.
    if (framing === "release") {
      if (channel !== this.last) this.reset();
      return bytes;
    }
    const repeat = channel !== 0 && this.last === channel && framing !== "start";
    this.last = framing === "end" ? 0 : channel;
    return repeat ? bytes - 1 : bytes;
  }
}

// Web MIDI needs complete packets including every status byte. Pace
// by the physical destination's id even if multiple logical ports share
// it. The scheduler can visit a click after or before a note of another
// timestamp. Sort each batch, retaining insertion order on equal ticks.
export class MidiWire {
  private readonly cables = new Map<string, Cable>();
  private closed = false;
  private fault?: string;
  private counter?: AtariServiceCounter;
  constructor(
    private readonly start: number,
    private readonly timing: Launch,
    private readonly attack: (note: PendingAttack) => void,
  ) { this.counter = timing.counter; }

  forgetCounter() {
    if (!this.counter) return;
    this.counter = undefined;
    for (const cable of this.cables.values()) cable.running?.forgetCounter();
  }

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
        running: this.timing.runningStatus ? new AtariRunningStatus(this.counter) : undefined,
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

  /** Queue the ST's status reset with the events it separates. Older
   * packets may still be waiting to leave the same physical cable. */
  resetStatus(at: number, except?: string) {
    if (!this.timing.runningStatus) return;
    for (const [id, cable] of this.cables) {
      if (id !== except && cable.running) {
        const status = cable.running;
        this.queue(id, { at, size: 0, send: () => status.reset() });
      }
    }
  }

  transport(id: string, at: number, size: number, send: Packet["send"]) {
    // N:17d1e also clears the shared status when F8 goes to another port.
    this.resetStatus(at, id);
    this.queue(id, { at, size, send });
  }

  output(
    out: MidiOutput,
    slot?: number,
    framing?: OutputFraming,
    service?: number,
  ): MidiOutput {
    const write = (data: number[], at?: number, source = slot) => {
      if (this.closed) return false;
      if (at === undefined) {
        this.cables.get(out.id)?.running?.reset();
        return out.send(data);
      }
      if (data[0] === 0xf0 && out.sysexEnabled === false) return false;
      const kind = data[0] >> 4;
      return this.queue(out.id, {
        at,
        slot: source,
        size: data.length,
        status: data[0],
        service,
        framing: framing === "click" ? (data[2] ? "start" : "end") : framing,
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
    const firstData =
      this.start + this.timing.hold + (this.timing.dataDelay ?? 0);
    const opening = this.counter?.startup?.opening;
    for (const cable of this.cables.values()) {
      if (cable.unsorted) {
        cable.packets.sort((a, b) => a.at - b.at);
        cable.unsorted = false;
      }
      let count = 0;
      for (const p of cable.packets) {
        const costs = this.timing.scan;
        // Delay unread ticks without changing their musical timestamp,
        // port order or the service used for the running-status counter.
        const readAt = opening
          ? this.start + opening.earliest(p.at - this.start)
          : p.at;
        const target = readAt + this.timing.offset;
        let scan = 0;
        if (cable.scan && costs) {
          const queued =
            cable.scan.queued + (p.at - cable.scan.origin) * costs.perMs;
          const pending = queued + ST_TX_WORK_MS;
          // End the estimate once caught up, on another transfer or
          // when the original would relocate. Never seek or drop data.
          if (
            pending <= target ||
            (queued - target) * costs.ticksPerMs >= ST_LAG_TICKS ||
            (p.dump && p.size > 0)
          ) {
            cable.scan = undefined;
          } else {
            scan = pending;
          }
        }
        // N:15e6a sends the click, N:15e9c emits F8, then the track
        // walk begins. Only track data waits for the opening scan.
        const due = Math.max(
          now,
          target,
          scan,
          p.slot !== undefined || p.dump ? firstData : 0,
        );
        const at = Math.max(due, cable.ready);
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
        const byteMs = p.dump
          ? (this.timing.dumpByteMs ?? MIDI_BYTE_MS)
          : MIDI_BYTE_MS;
        const size =
          cable.running?.size(p.status, p.size, p.framing, p.service) ?? p.size;
        if (p.size && this.timing.observe) {
          // Exclude the initial transport hold and time already spent
          // waiting for the CPU scan or the browser scheduler.
          const queue = at - Math.max(due, this.start + this.timing.hold);
          this.timing.observe(p.size, size, Math.max(0, queue));
        }
        cable.ready = at + size * byteMs;
        if (
          costs &&
          p.dump &&
          p.size > ST_QUEUE_BYTES &&
          p.at <= this.start + this.timing.hold
        ) {
          // Only opening transfers have a known initial tempo and phase.
          cable.scan = {
            origin: p.at,
            queued: cable.ready - ST_QUEUE_BYTES * ST_DUMP_BYTE_MS,
          };
        } else if (cable.scan && costs && p.size) {
          cable.scan.queued += p.size === 1 ? costs.clock : costs.event;
        }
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
