import type {
  AtariDumpStep,
  BulkDumpStep,
  SysExStream,
} from "@/lib/son-parser/types";
import { dumpCommands, prepareDump } from "./bulk-transfer";
import type { transferCheck } from "./transfer-check";

// Reference bytes are for inspection only. They may contain unmatched F7
// or track-end data. They never become DumpCommand or playback events.
type Report = ReturnType<typeof transferCheck>;
export type TraceRow = {
  start: number;
  end: number;
  eventIndex: number;
  tick: number;
};

export function transferBytes(
  steps: BulkDumpStep[],
  streams: SysExStream[],
  plan: AtariDumpStep[],
  result: Report,
) {
  const original = new Uint8Array(result.original.bytes);
  const rows: TraceRow[] = [];
  let cursor = 0;
  const mismatch = "The transfer has changed. Reopen the editor.";
  for (const [i, { action, eventIndex, tick, endData }] of plan.entries()) {
    const start = cursor;
    const step = steps[i];
    if (!step || step.eventIndex !== eventIndex) throw new Error(mismatch);
    if (action.kind === "payload") {
      if (step.step !== "packet") throw new Error(mismatch);
      if (action.start) original[cursor++] = 0xf0;
      original.set(step.message.data, cursor);
      cursor += step.message.data.length;
      if (action.end) original[cursor++] = 0xf7;
    } else if (action.kind === "bytes") {
      if (action.trailingEox) original[cursor++] = 0xf7;
      if (action.readsEnd) {
        if (!endData)
          throw new Error(
            "This version cannot read the track end. Reload the player.",
          );
        if (action.restart) original[cursor++] = 0xf0;
        original.set(endData, cursor);
        cursor += 2;
      }
    }
    if (cursor !== start) rows.push({ start, end: cursor, eventIndex, tick });
  }
  if (cursor !== original.length) throw new Error(mismatch);

  // Use the same validation, split points and timeout cutoff as the check.
  // No endpoint, adapter or MIDI output is opened.
  let browser: Uint8Array | undefined;
  if (result.web) {
    const { bytes, close } = result.web;
    const limit = bytes - Number(close);
    browser = new Uint8Array(bytes);
    let at = 0;
    for (const op of prepareDump(dumpCommands(steps, streams), result.serial)) {
      if (at >= limit) break;
      if (op.kind !== "write") continue;
      if (at + op.bytes.length > limit) throw new Error(mismatch);
      browser.set(op.bytes, at);
      at += op.bytes.length;
    }
    if (at !== limit) throw new Error(mismatch);
    if (close) browser[at] = 0xf7;
  }
  return { original, browser, rows };
}

export const MAX_CAPTURE = 4 * 1024 * 1024;

/** Read raw SysEx or a Hatari MIDI log. Keep every F7, including extras.
 * Clocks and other realtime bytes can interrupt a packet at any point.
 * A timestamped log can also include Thru, note and transport data. */
export function readTransferCapture(
  data: Uint8Array,
  log = false,
  requireComplete = false,
) {
  if (data.byteLength > MAX_CAPTURE)
    throw new Error("Choose a capture up to 4 MiB.");
  const result = new Uint8Array(data.byteLength);
  let n = 0,
    inside = false;
  function append(byte: number) {
    if (byte >= 0xf8) return;
    // Trace comparison can display incomplete transfers. Length recovery
    // must never hide an interruption by dropping channel data from a log.
    if (requireComplete && inside && byte >= 0x80 && byte !== 0xf7)
      throw new Error("A MIDI message interrupts this SysEx recording.");
    if (byte >= 0x80) inside = byte === 0xf0;
    if (inside || byte === 0xf7) result[n++] = byte;
    else if (!log)
      throw new Error(
        "Choose raw SysEx bytes or a timestamped Hatari MIDI log.",
      );
  }
  if (log) {
    const text = new TextDecoder().decode(data);
    for (const row of text.matchAll(/[^\r\n]+/g)) {
      const line = row[0].trim();
      if (!line) continue;
      const m = /^\d+(?:\.\d+)?\s+([\da-f]{2})$/i.exec(line);
      if (!m)
        throw new Error("Each Hatari line needs a time and one hex byte.");
      append(parseInt(m[1], 16));
    }
  } else for (const byte of data) append(byte);
  if (!n) throw new Error("No SysEx bytes found in this capture.");
  return result.slice(0, n);
}

export function firstDifference(a: Uint8Array, b: Uint8Array) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

export async function openTransferCapture(file: File, requireComplete = false) {
  if (file.size > MAX_CAPTURE) throw new Error("Choose a capture up to 4 MiB.");
  return readTransferCapture(
    new Uint8Array(await file.arrayBuffer()),
    /\.txt$/i.test(file.name),
    requireComplete,
  );
}
