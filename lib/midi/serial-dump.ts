import {
  BulkTransfer,
  MIDI_BYTE_MS,
  prepareDump,
  type DumpCommand,
  type ReplyIssue,
  type ReplyReview,
} from "./bulk-transfer";
import type { AtariDumpStep, BulkDumpStep } from "@/lib/son-parser/types";

/** This option changes reply handling only. If the Atari would skip a
 * wait, send malformed framing or read past the song, keep the original
 * behavior in the offline inspector. Never send bytes from the trace. */
export function canReviewReplies(steps: BulkDumpStep[], plan: AtariDumpStep[]) {
  if (steps.length !== plan.length) return false;
  let packet = false,
    waits = false;
  for (const [index, { action: a, eventIndex }] of plan.entries()) {
    const step = steps[index];
    if (eventIndex !== step.eventIndex) return false;
    if (step.step === "packet") {
      if (a.kind !== "payload" || a.short || step.message.storage?.invalid) return false;
      packet = true;
      continue;
    }
    const h = step.handshake;
    if (h.kind === "waitEox") {
      if (a.kind !== "eox" || (h.timeoutUnits & 128) !== a.budget) return false;
      waits = true;
    } else if (h.kind === "ignoreBytes") {
      if (a.kind !== "ignore" || h.count !== a.count) return false;
    } else {
      if (
        a.kind !== "bytes" ||
        a.count !== h.count ||
        a.trailingEox ||
        a.readsEnd ||
        a.restart !== (h.kind === "waitBytesRestart")
      )
        return false;
      if (a.count) waits = true;
    }
  }
  return packet && waits;
}

/** Optional raw duplex link for a MIDI adapter that exposes a serial port.
 * Ordinary USB MIDI devices belong on the Web MIDI path. */
interface DuplexPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}
interface SerialAccess {
  requestPort(): Promise<DuplexPort>;
}

function serialAccess() {
  if (typeof navigator === "undefined") return;
  return (navigator as Navigator & { serial?: SerialAccess }).serial;
}

export function serialAvailable(): boolean {
  return !!serialAccess()?.requestPort;
}

/** One explicit local send only. Never reuse this choice for playback,
 * Web MIDI or a second transfer. Report exceptions even when proceeding. */
export type SerialReplyHandling =
  | ReplyReview
  | {
      mode: "continue";
      report(issue: ReplyIssue): void;
    };

/** Called only by the local document editor's explicit serial-send action. */
export async function sendSerialDump(
  commands: DumpCommand[],
  progress: (text: string) => void,
  signal: AbortSignal,
  access = serialAccess(),
  handling?: SerialReplyHandling,
): Promise<void> {
  if (!access) throw new Error("Web Serial is unavailable in this browser.");
  signal.throwIfAborted();
  prepareDump(commands, true);
  const port = await access.requestPort();
  signal.throwIfAborted();
  await port.open({ baudRate: 31250 });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let transfer: BulkTransfer | undefined;
  let reading = false;
  let partial = false;
  let onAbort: (() => void) | undefined;
  const review: ReplyReview | undefined =
    handling && typeof handling !== "function"
      ? (issue, resume) => {
          if (handling.mode !== "continue" || signal.aborted) return;
          handling.report(issue);
          if (!signal.aborted) resume();
        }
      : handling;
  try {
    signal.throwIfAborted();
    if (!port.readable || !port.writable)
      throw new Error("A duplex serial MIDI adapter is required.");
    const input = (reader = port.readable.getReader());
    const output = (writer = port.writable.getWriter());
    await new Promise<void>((resolve, reject) => {
      onAbort = () => {
        reading = false;
        reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      // Serialize writes under backpressure. A device can answer as soon
      // as the *last* write before the wait is submitted. Do not accept
      // data buffered while an earlier packet is still being written.
      let lastWrite = Promise.resolve();
      let submitted = 0,
        queued = 0,
        drainBy = 0;
      let opening = false;
      let early: number[] = [];
      transfer = new BulkTransfer({
        raw: true,
        progress,
        review,
        error: (text) => reject(new Error(text)),
        send(bytes) {
          const ordinal = ++queued;
          lastWrite = lastWrite.then(async () => {
            if (!reading) return;
            submitted = ordinal;
            partial = bytes.at(-1) !== 0xf7;
            drainBy =
              Math.max(performance.now(), drainBy) +
              bytes.length * MIDI_BYTE_MS;
            await output.write(Uint8Array.from(bytes));
          });
          lastWrite.catch(reject);
        },
        afterSend(_from, ready) {
          const ordinal = queued;
          const wait = active.waiting;
          if (wait) {
            opening = true;
            // An immediate EOX exception can resume synchronously in
            // ready(). A reply from this write must not satisfy the next.
            early = [];
          }
          lastWrite
            .then(() => {
              if (!reading) return;
              const incoming = early;
              ready(performance.now(), drainBy);
              if (!wait || ordinal !== queued || !active.waiting) return;
              if (incoming !== early) return;
              opening = false;
              if (incoming.length) active.receive(incoming.splice(0));
            })
            .catch(reject);
        },
      });
      const active = transfer;
      reading = true;
      async function listen() {
        while (reading) {
          const { value, done } = await input.read();
          if (!reading) return;
          if (done) throw new Error("MIDI adapter disconnected.");
          if (submitted !== queued) continue;
          if (opening && active.waiting) {
            // An adapter may report input before its write promise settles.
            // A long prefix can include F1–F6 or a late F0 that matters to
            // the status parser even after the 127th received byte.
            for (const b of value) {
              if (b >= 0xf8) continue;
              if (early.length >= 65_536)
                throw new Error("Device reply buffer full. Transfer stopped.");
              early.push(b);
            }
          } else active.receive(value);
        }
      }
      listen().catch(reject);
      active.enqueue(commands, undefined, undefined, () =>
        lastWrite.then(resolve, reject),
      );
    });
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    reading = false;
    transfer?.cancel();
    // Terminate an interrupted packet before releasing the dedicated link.
    if (partial && writer)
      await writer.write(Uint8Array.of(0xf7)).catch(() => {});
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (writer) {
      await writer.close().catch(() => {});
      writer.releaseLock();
    }
    await port.close().catch(() => {});
  }
}
