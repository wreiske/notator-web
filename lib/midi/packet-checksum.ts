import {
  openSonDocument,
  rolandChecksum,
  xorChecksum,
  type SonDocument,
} from "@/lib/son-parser/wasm-adapter";
import { validSysEx } from "./bulk-transfer";

export type ChecksumMode = "dt1" | "complement" | "xor";
export type ChecksumResult = {
  kind: "match" | "mismatch" | "raw" | "error";
  text: string;
  replacement?: number;
};

export function parsePacket(str: string): number[] {
  return str
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((t) => (/^(?:0x)?[0-9a-f]{1,2}$/i.test(t) ? parseInt(t, 16) : NaN));
}

export function framePacket(str: string): number[] {
  const bytes = parsePacket(str);
  if (bytes[0] !== 0xf0) bytes.unshift(0xf0);
  if (bytes.at(-1) !== 0xf7) bytes.push(0xf7);
  return bytes;
}

const hex = (v: number) => v.toString(16).toUpperCase().padStart(2, "0");
const incomplete =
  "No complete 3.21 message here. Check the packet boundaries and waits.";

// A draft can change the extension count or occupy the position after a
// wait. Use the same Rust insert/update and read-ahead as the real edit.
// Only a complete run of actual payload records qualifies for DT1.
async function draftMessage(
  doc: SonDocument,
  pattern: number,
  track: number,
  index: number | null,
  tick: number,
  bytes: number[],
) {
  if (
    bytes.length < 4 ||
    !Number.isSafeInteger(tick) ||
    tick < 0 ||
    tick > 0xffffffff
  )
    throw new Error("Enter a valid tick and at least two data bytes.");
  const draft = await openSonDocument(doc.toBytes().slice().buffer);
  try {
    if (index === null)
      index = draft.addSysexPacket(pattern, track, tick, bytes);
    else if (!draft.updateSysexPacket(pattern, track, index, bytes))
      throw new Error("Reopen the packet to check its current bytes.");
    if (index < 0) throw new Error("Could not place this packet.");
    const plan = draft.atariDumpPlan(pattern, track);
    const steps = draft.extractBulkDump(pattern, track);
    let start = plan.findIndex((p) => p.eventIndex === index);
    while (start >= 0) {
      const a = plan[start].action;
      if (a.kind !== "payload") throw new Error(incomplete);
      if (a.start) break;
      start -= 2;
    }
    const payload: number[] = [];
    for (let i = start; i >= 0 && i < plan.length; i += 2) {
      const { action, eventIndex } = plan[i];
      const step = steps[i];
      if (
        action.kind !== "payload" ||
        action.start !== (i === start) ||
        action.short ||
        step?.step !== "packet" ||
        step.eventIndex !== eventIndex
      )
        break;
      for (const v of step.message.data) payload.push(v);
      if (action.end)
        return {
          payload,
          parts: 1 + (i - start) / 2,
          final: eventIndex,
          editable: index === eventIndex,
        };
      const pause = plan[i + 1]?.action;
      if (
        pause?.kind !== "bytes" ||
        pause.restart ||
        pause.trailingEox ||
        pause.readsEnd
      )
        break;
    }
    throw new Error(incomplete);
  } finally {
    draft.close();
  }
}

export async function packetChecksum(
  mode: ChecksumMode,
  doc: SonDocument,
  pattern: number,
  track: number,
  index: number | null,
  tick: number,
  text: string,
): Promise<ChecksumResult> {
  const bytes = framePacket(text);
  if (!validSysEx(bytes))
    throw new Error(
      "Enter 7-bit hex bytes (00–7F). F0 and F7 are optional at the edges.",
    );
  if (mode !== "dt1") {
    const data = bytes.slice(1, -1);
    const value = await (mode === "xor"
      ? xorChecksum(data)
      : rolandChecksum(data));
    return {
      kind: "raw",
      text: `${mode === "xor" ? "XOR" : "7-bit complement"} of all ${data.length} entered data ${data.length === 1 ? "byte" : "bytes"} (excluding F0 and F7) = ${hex(value)} hex (${value}).`,
    };
  }
  const { payload, parts, final, editable } = await draftMessage(
    doc,
    pattern,
    track,
    index,
    tick,
    bytes,
  );
  const model =
    payload[2] === 0x2b
      ? "U-20/U-220"
      : payload[2] === 0x42
        ? "GS"
        : payload[2] === 0x16
          ? "MT-32"
          : undefined;
  if (!model || payload[0] !== 0x41 || payload[3] !== 0x12)
    throw new Error(
      "Expected a Roland DT1 message for GS, U-20/U-220 or MT-32. For other data, use a manual calculation.",
    );
  if (payload.length < 9 || payload.length > 136 || payload[1] > 31)
    throw new Error(
      "Check the DT1 device ID, three address bytes, 1–128 data bytes and final checksum.",
    );
  const body = payload.slice(4, -1);
  const value = await rolandChecksum(body);
  const saved = payload.at(-1)!;
  const start = `${model} DT1 · ${parts} ${parts === 1 ? "packet" : "packets"} · address ${body.slice(0, 3).map(hex).join(" ")} · ${body.length - 3} data ${body.length === 4 ? "byte" : "bytes"}.`;
  if (saved === value)
    return { kind: "match", text: `${start} Checksum ${hex(value)} matches.` };
  return {
    kind: "mismatch",
    text:
      `${start} Expected ${hex(value)}, found ${hex(saved)}.` +
      (editable
        ? ""
        : ` The checksum is in packet #${final}. Save any data changes first, then check that packet.`),
    replacement: editable ? value : undefined,
  };
}
