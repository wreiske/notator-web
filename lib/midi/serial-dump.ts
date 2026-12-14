import {
  BulkTransfer,
  MIDI_BYTE_MS,
  prepareDump,
  type DumpCommand,
} from "./bulk-transfer";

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

/** Called only by the local document editor's explicit serial-send action. */
export async function sendSerialDump(
  commands: DumpCommand[],
  progress: (text: string) => void,
  signal: AbortSignal,
  access = serialAccess(),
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
      const early: number[] = [];
      transfer = new BulkTransfer({
        raw: true,
        progress,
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
          if (wait) opening = true;
          lastWrite
            .then(() => {
              if (!reading) return;
              ready(performance.now(), drainBy);
              if (!wait || ordinal !== queued || !active.waiting) return;
              opening = false;
              if (early.length) active.receive(early.splice(0));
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
            // Only the current reply matters, up to 127 data bytes or F7.
            for (const b of value) {
              if (b >= 0xf8) continue;
              if (early.length < 127 || (b === 0xf7 && early.length === 127))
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
