import type {
  BulkDumpStep,
  SysExHandshake,
  SysExStream,
} from "@/lib/son-parser/types";

/** The Rust decoder groups adjacent fragments. Offsets include the first F0. */
export type DumpCommand =
  | SysExHandshake
  | {
      kind: "packet";
      bytes: number[];
      waits?: [number, number][];
    };

export function dumpCommands(
  steps: BulkDumpStep[],
  streams: SysExStream[],
): DumpCommand[] {
  if (steps.some(s => s.step === "packet" && s.message.storage?.invalid))
    throw new Error("Check the packet with an invalid extension length before sending.");
  const byStart = new Map(streams.map((s) => [s.eventIndex, s]));
  const commands: DumpCommand[] = [];
  let last = -1;
  for (const step of steps) {
    if (step.eventIndex <= last) continue;
    if (step.step === "handshake") {
      commands.push(step.handshake);
    } else {
      const packet = byStart.get(step.eventIndex);
      if (!packet) throw new Error("Cannot find the complete SysEx message.");
      last = packet.lastEventIndex;
      commands.push({
        kind: "packet",
        bytes: packet.bytes,
        waits: packet.waits,
      });
    }
  }
  return commands;
}

export function validSysEx(bytes: number[]): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xf0 &&
    bytes.at(-1) === 0xf7 &&
    bytes.every(
      (v, i) =>
        !i ||
        i === bytes.length - 1 ||
        (Number.isInteger(v) && v >= 0 && v < 128),
    )
  );
}

/** The Atari can carry on even when a device has not acknowledged a
 * write. Only an explicitly requested local serial transfer can follow
 * that branch. Web MIDI, playback and normal sends stop on timeouts. */
export type ReplyIssue = { wait: number } & (
  | { reason: "interrupted"; remaining: "F7"; status: number }
  | { reason: "immediate" | "timeout"; remaining: number | "F7" }
);
export type ReplyReview = (issue: ReplyIssue, resume: () => void) => void;

type Sink = {
  /** Web MIDI accepts only complete messages. A raw duplex link can pause inside one. */
  raw?: boolean;
  send(bytes: number[], timestamp?: number, slot?: number): void | boolean;
  afterSend?(at: number, ready: (at: number, drainBy?: number) => void): void;
  error(reason: string): void;
  progress?(status: string): void;
  review?: ReplyReview;
};

type Pending = {
  command: { kind: "write"; bytes: number[] } | SysExHandshake;
  due?: number;
  slot?: number;
};

interface Wait {
  slot?: number;
  from: number;
  until: number;
  remaining: number;
  eox: boolean;
  reviewing?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

// At N:148c4 the measured per-byte wait varied from 688 to 1197 ms
// with input traffic. Use a margin over the busy run. N:14488 clears
// the low EOX bits, so all high values have the same budget (up to
// 1711 ms measured). Keep short web waits usable for older songs.
// At the ST MIDI port a byte takes ten bit times including framing.
export const MIDI_BYTE_MS = (10 * 1000) / 31_250;
export const BYTE_TIMEOUT_MS = 1250;
// ST In 1 decrements both counters for data (N:181c8) and statuses
// through F0 (N:1837c..1838a). F1..FF go around both decrements.
// In particular F7 can satisfy an EOX wait, never a byte wait.
export function stReplyByte(byte: number) {
  return Number.isInteger(byte) && byte >= 0 && byte <= 0xf0;
}

/** N:18390 clears the EOX wait on a channel status or F0 when the
 * previous status was F0. N:18b60 clears the wait on F7 but leaves
 * that previous status in place. The input buffer is separate from
 * the gate and survives a second wait on the same port. */
export class AtariReplyState {
  private exclusive = false;
  private restore = false;
  private position = 0;

  /** Return true if this byte took the N:18b72 path. */
  push(byte: number, discard = false): boolean {
    if (byte === 0xf7) {
      this.position = 0;
      return true;
    }
    if (byte === 0xf2) {
      // N:18406 saves the status for the two-byte Song Position Pointer.
      this.restore = this.exclusive;
      this.exclusive = false;
      this.position = 2;
    } else if (stReplyByte(byte)) {
      if (byte >= 0x80) {
        const wasExclusive = this.exclusive;
        this.position = 0;
        this.exclusive = byte === 0xf0;
        return wasExclusive;
      }
      // N:181d6 bypasses assembly when discarding a data byte.
      if (!discard && this.position > 0) {
        this.position--;
        if (!this.position) this.exclusive = this.restore;
      }
    }
    return false;
  }
}

export function eoxTimeoutMs(value: number) {
  return value >= 128 ? 1800 : value * 7;
}
const MAX_QUEUE = 4096;

/** Expand and validate the complete batch before a device is selected.
 * A serial transfer and the read-only preview use the same split points. */
export function prepareDump(
  commands: DumpCommand[],
  raw: boolean,
): Pending["command"][] {
  const operations: Pending["command"][] = [];
  const push = (op: Pending["command"]) => {
    if (operations.length >= MAX_QUEUE)
      throw new Error("Too many packets waiting for a device reply.");
    operations.push(op);
  };
  const check = (value: number, max: number) => {
    if (!Number.isInteger(value) || value < 0 || value > max)
      throw new Error("Invalid MIDI handshake count.");
  };
  for (const command of commands) {
    if (command.kind === "waitBytesContinue")
      throw new Error(
        "The split SysEx is missing an adjacent packet. Check the dump sequence.",
      );
    if (command.kind !== "packet") {
      if (command.kind === "waitEox") check(command.timeoutUnits, 255);
      else check(command.count, command.kind === "ignoreBytes" ? 255 : 127);
      push(command);
      continue;
    }
    const { bytes, waits } = command;
    if (!validSysEx(bytes))
      throw new Error("Invalid SysEx bytes. Transfer stopped.");
    let start = 0,
      previous = 0;
    for (const [offset, count] of waits ?? []) {
      check(count, 127);
      if (
        !Number.isInteger(offset) ||
        offset <= previous ||
        offset >= bytes.length - 1
      )
        throw new Error("Invalid SysEx split position.");
      previous = offset;
      if (!count) continue;
      if (!raw)
        throw new Error(
          "This dump waits for a reply inside a packet. Use a raw serial MIDI adapter in the SysEx editor.",
        );
      push({ kind: "write", bytes: bytes.slice(start, offset) });
      push({ kind: "waitBytesContinue", count });
      start = offset;
    }
    push({ kind: "write", bytes: start ? bytes.slice(start) : bytes });
  }
  return operations;
}

/** One ordered transfer per physical output. Waits gate later device
 * packets, leaving clock, notes and unrelated devices free to play. */
export class BulkTransfer {
  private queue: Pending[] = [];
  private wait: Wait | null = null;
  private ignore: { from: number; remaining: number; slot?: number } | null =
    null;
  private failed = false;
  private transmittingUntil = 0;
  private finished?: () => void;
  private waitNumber = 0;
  private atariInput?: AtariReplyState;

  constructor(private readonly sink: Sink) {
    if (sink.raw && sink.review) this.atariInput = new AtariReplyState();
  }

  get waiting() {
    return !!this.wait;
  }
  get aborted() {
    return this.failed;
  }

  cancel() {
    clearTimeout(this.wait?.timer);
    this.wait = this.ignore = null;
    this.finished = undefined;
    this.queue.length = 0;
    this.transmittingUntil = 0;
    this.failed = false;
    this.waitNumber = 0;
    if (this.atariInput) this.atariInput = new AtariReplyState();
  }

  cancelMuted(audible: (slot: number) => boolean) {
    const muted = (slot?: number) => slot !== undefined && !audible(slot);
    if (
      muted(this.wait?.slot) ||
      muted(this.ignore?.slot) ||
      this.queue.some((p) => muted(p.slot))
    )
      this.cancel();
  }

  private abort(message: string) {
    this.cancel();
    this.failed = true;
    this.sink.error(message);
  }

  /** Preflight all packets in a manual send before sending the first byte. */
  enqueue(
    commands: DumpCommand[],
    due?: number,
    slot?: number,
    finished?: () => void,
  ) {
    if (this.failed) return;
    try {
      const operations = prepareDump(commands, !!this.sink.raw);
      if (this.queue.length + operations.length > MAX_QUEUE)
        return this.abort("Too many packets waiting for a device reply.");
      for (const command of operations) this.queue.push({ command, due, slot });
    } catch (err) {
      return this.abort(
        err instanceof Error ? err.message : "Invalid transfer sequence.",
      );
    }
    if (finished) this.finished = finished;
    this.pump();
  }

  private pump() {
    while (!this.wait && this.queue.length) {
      const { command, due, slot } = this.queue.shift()!;
      const now = performance.now();
      const from = Math.max(now, due ?? now);
      if (command.kind === "write") {
        try {
          if (
            this.sink.send(
              command.bytes,
              due === undefined ? undefined : from,
              slot,
            ) === false
          )
            return this.abort(
              "The MIDI output is unavailable. Check the selected port and SysEx permission.",
            );
          // Raw serial accepts a buffer before the adapter has clocked it
          // out. A packet (including a fragment) can take several seconds.
          if (this.sink.raw) {
            this.transmittingUntil =
              Math.max(from, this.transmittingUntil) +
              command.bytes.length * MIDI_BYTE_MS;
          }
        } catch {
          return this.abort(
            "Could not send the SysEx packet. Check the device connection.",
          );
        }
      } else if (command.kind === "ignoreBytes") {
        this.ignore = command.count
          ? { from, remaining: command.count, slot }
          : null;
        const ignore = this.ignore;
        if (ignore && this.sink.afterSend) {
          ignore.from = Infinity;
          this.sink.afterSend(from, (at) => {
            ignore.from = at;
          });
        }
      } else {
        const eox = command.kind === "waitEox";
        const remaining = eox ? 1 : command.count;
        if (!remaining) continue;
        const timeout = eox
          ? eoxTimeoutMs(command.timeoutUnits)
          : BYTE_TIMEOUT_MS;
        // Still accept early replies on a duplex adapter. Allow the full
        // response interval after the last queued byte leaves the wire.
        const until = Math.max(from, this.transmittingUntil) + timeout;
        const wait = (this.wait = { from, until, slot, eox, remaining });
        this.waitNumber++;
        const begin = () => {
          // N:14488 clears the low seven bits before setting the budget.
          if (this.atariInput && eox && command.timeoutUnits < 128)
            this.exception(wait, "immediate");
          else this.armTimeout(wait);
        };
        this.sink.progress?.(
          eox
            ? "Waiting for end of SysEx…"
            : `Waiting for ${remaining} MIDI input bytes…`,
        );
        if (this.sink.afterSend) {
          // Earlier data may occupy the link for several pump cycles.
          // The barrier has the same ordering as outgoing MIDI packets.
          wait.from = Infinity;
          this.sink.afterSend(from, (at, drainBy) => {
            if (this.wait !== wait) return;
            wait.from = at;
            wait.until = Math.max(at, drainBy ?? at) + timeout;
            begin();
          });
        } else begin();
      }
    }
    if (!this.wait && !this.failed && this.finished) {
      const done = this.finished;
      this.finished = undefined;
      done();
    }
  }

  private exception(wait: Wait, reason: "timeout" | "immediate" | number) {
    if (this.wait !== wait || wait.reviewing) return;
    if (!this.atariInput || !this.sink.review)
      return this.abort(
        "The MIDI device did not reply in time. Transfer stopped.",
      );
    clearTimeout(wait.timer);
    wait.reviewing = true;
    const issue: ReplyIssue =
      typeof reason === "number"
        ? {
            wait: this.waitNumber,
            reason: "interrupted",
            status: reason,
            remaining: "F7",
          }
        : {
            wait: this.waitNumber,
            reason,
            remaining: wait.eox ? "F7" : wait.remaining,
          };
    try {
      this.sink.review(issue, () => {
        // Cancel, disconnect or a later wait invalidates an old decision.
        if (this.wait !== wait || !wait.reviewing) return;
        this.wait = null;
        this.transmittingUntil = 0;
        this.pump();
      });
    } catch {
      this.abort("Could not review the device reply. Transfer stopped.");
    }
  }

  private armTimeout(wait: Wait) {
    clearTimeout(wait.timer);
    wait.timer = setTimeout(
      () => this.exception(wait, "timeout"),
      Math.max(0, wait.until - performance.now()),
    );
  }

  /** Return true for a reply that must not be echoed or recorded. Input
   * messages are atomic in Web MIDI. Realtime stays independent of SysEx. */
  receive(
    bytes: number[] | Uint8Array,
    port = 0,
    timestamp = performance.now(),
  ): boolean {
    if (this.failed || (!this.wait && !this.ignore)) return false;
    let consumed = false;
    for (const byte of bytes) {
      const counted = port === 0 && stReplyByte(byte);
      const ignore = this.ignore;
      const discard = counted && ignore && timestamp >= ignore.from;
      const w = this.wait;
      const end =
        this.atariInput &&
        port === 0 &&
        w &&
        timestamp >= w.from &&
        this.atariInput.push(byte, !!discard);
      if (!counted && byte !== 0xf7) continue;
      if (discard) {
        consumed = true;
        if (!--ignore.remaining) this.ignore = null;
      }
      if (!w || w.reviewing || timestamp < w.from) continue;
      if (timestamp > w.until) {
        this.exception(w, "timeout");
        return consumed;
      }
      if (w.eox && end && byte !== 0xf7) {
        this.exception(w, byte);
        consumed = true;
        continue;
      }
      if (w.eox ? byte !== 0xf7 : !counted) continue;
      consumed = true;
      this.transmittingUntil = 0;
      if (--w.remaining > 0) {
        w.until = timestamp + BYTE_TIMEOUT_MS;
        this.armTimeout(w);
      } else {
        clearTimeout(w.timer);
        this.wait = null;
        this.pump();
      }
    }
    return consumed;
  }
}
