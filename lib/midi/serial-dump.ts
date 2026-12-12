import { BulkTransfer, type DumpCommand } from "./bulk-transfer";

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
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      let lastWrite = Promise.resolve();
      transfer = new BulkTransfer({
        raw: true,
        progress,
        error: (text) => reject(new Error(text)),
        send(bytes) {
          partial = bytes.at(-1) !== 0xf7;
          lastWrite = output.write(Uint8Array.from(bytes));
          lastWrite.catch(reject);
        },
      });
      const active = transfer;
      reading = true;
      async function listen() {
        while (reading) {
          const { value, done } = await input.read();
          if (!reading) return;
          if (done) throw new Error("MIDI adapter disconnected.");
          active.receive(value);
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
