import type {
  AtariDumpStep,
  BulkDumpStep,
  SysExStream,
} from "@/lib/son-parser/types";
import {
  AtariReplyState,
  dumpCommands,
  prepareDump,
  stReplyByte,
} from "./bulk-transfer";

export type ReplyChoice = "all" | "first" | "none";
export type Reply = ReturnType<typeof inspectReply>;

/** Count the first end condition in this reply. More bytes can change
 * the last status for a later reply, including after an explicit F7. */
export function inspectReply(
  bytes: ArrayLike<number>,
  state = new AtariReplyState(),
  discard = 0,
) {
  let counted = 0,
    interrupted = false,
    f7 = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (stReplyByte(b)) counted++;
    const end = state.push(b, counted <= discard);
    if (b === 0xf7) f7 = true;
    else if (end && !f7) interrupted = true;
  }
  return { bytes: bytes.length, counted, f7, interrupted };
}

/** Accept complete hex pairs only. Keep even truncated MIDI packets
 * intact, without inferring framing bytes or correcting the response. */
export function parseReplies(
  text: string,
  carryStatus = false,
  plan: AtariDumpStep[] = [],
): { rows: Reply[]; error?: string } {
  if (text.length > 262144)
    return { rows: [], error: "Check a smaller selection of reply bytes." };
  const rows: Reply[] = [];
  const state = carryStatus ? new AtariReplyState() : undefined;
  const discards = new Map<number, number>();
  let index = 0,
    discard = 0;
  for (const { action } of plan) {
    if (action.kind === "ignore") discards.set(index, action.count);
    else if (action.kind === "eox" || (action.kind === "bytes" && action.count))
      index++;
  }
  for (const [i, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (rows.length >= 4096)
      return { rows: [], error: "Check up to 4,096 replies at a time." };
    const bytes: number[] = [];
    if (line !== "-") {
      for (const token of line.split(/\s*,\s*|\s+/)) {
        const hex = token.replace(/^0x/i, "");
        if (!hex || hex.length % 2 || /[^a-f0-9]/i.test(hex))
          return {
            rows: [],
            error: `Line ${i + 1} needs whole hex bytes like F0 7D 01 F7 or a single dash.`,
          };
        for (let j = 0; j < hex.length; j += 2)
          bytes.push(parseInt(hex.slice(j, j + 2), 16));
      }
    }
    discard = discards.get(rows.length) ?? discard;
    const reply = inspectReply(bytes, state, discard);
    discard = Math.max(0, discard - reply.counted);
    rows.push(reply);
  }
  return { rows };
}

const silent = inspectReply([]);
function checkReply(
  choice: ReplyChoice | Reply[],
  ordinal: number,
  count: number | "eox",
  atari: boolean,
) {
  if (typeof choice === "string")
    return {
      arrived: choice === "all" || (choice === "first" && ordinal === 1),
    };
  const reply = choice[ordinal - 1] ?? silent;
  const arrived =
    count === "eox"
      ? reply.f7 || (atari && reply.interrupted)
      : reply.counted >= count;
  let detail = "No reply";
  if (count !== "eox") {
    detail = `${reply.counted} counted out of ${reply.bytes}`;
    if (!arrived) detail += ` · ${count - reply.counted} more needed`;
  } else if (reply.bytes) {
    detail =
      atari && reply.interrupted
        ? "New status interrupted SysEx"
        : reply.f7
          ? "Received F7"
          : "Missing F7";
  }
  return { arrived, detail: `Reply ${ordinal} · ${detail}` };
}

export type TransferLine = {
  eventIndex: number;
  tick: number;
  saved: number;
  text: string;
  timeout: boolean;
  reply?: string;
};

/** No MIDI or serial access. Show the historical transmitter separately
 * from the actual sequence preflight. Assume each supplied reply arrives
 * in time, so this never guesses a device's physical response latency. */
export function transferCheck(
  steps: BulkDumpStep[],
  streams: SysExStream[],
  plan: AtariDumpStep[],
  choice: ReplyChoice | Reply[],
) {
  if (steps.some(s => s.step === "packet" && s.message.storage?.invalid))
    throw new Error("The stored length cannot be reconstructed from this packet.");
  const events = new Map(steps.map((s) => [s.eventIndex, s]));
  const lines: TransferLine[] = [];
  let atariBytes = 0,
    waits = 0,
    timeouts = 0,
    short = 0,
    skipped = 0,
    immediate = 0,
    extraEox = 0,
    readsEnd = 0;
  for (const { action, eventIndex, tick, endData } of plan) {
    const event = events.get(eventIndex);
    if (!event) throw new Error("The transfer has changed. Reopen the editor.");
    const saved = event.step === "packet" ? event.message.tick : event.tick;
    let text: string,
      reply: string | undefined,
      timeout = false;
    switch (action.kind) {
      case "payload": {
        if (event.step !== "packet") throw new Error("Missing packet.");
        const count = event.message.data.length;
        atariBytes += count + Number(action.start) + Number(action.end);
        if (action.short) short++;
        text = [
          action.start ? "F0" : "Continue",
          count + " data bytes",
          action.end ? "F7" : action.short ? "no F7" : "pause",
        ].join(" · ");
        break;
      }
      case "bytes": {
        if (action.count) {
          const result = checkReply(choice, ++waits, action.count, true);
          timeout = !result.arrived;
          reply = result.detail;
        }
        const verb = action.restart ? "Restart" : "Continue";
        text = action.count
          ? verb +
            " after " +
            action.count +
            " input " +
            (action.count === 1 ? "byte" : "bytes")
          : verb + " immediately";
        if (action.trailingEox) {
          atariBytes++;
          if (action.restart) extraEox++;
          text += action.restart ? " · extra F7" : " · trailing F7";
        } else if (action.readsEnd) {
          readsEnd++;
          atariBytes += 2 + Number(action.restart);
          text += " · reads the track end as data";
          if (endData) {
            const hex = endData.map((b) =>
              b.toString(16).padStart(2, "0").toUpperCase(),
            );
            text += " · " + hex.join(" ");
          }
        }
        break;
      }
      case "ignore":
        text = "Discard " + action.count + " input bytes";
        break;
      case "eox":
        if (action.budget) {
          text = "Wait for F7";
          const result = checkReply(choice, ++waits, "eox", true);
          timeout = !result.arrived;
          reply = result.detail;
        } else {
          text = "No time to wait for F7";
          immediate++;
          if (Array.isArray(choice)) reply = `Reply ${++waits} · Skipped`;
          timeout = true;
        }
        break;
      case "skipped":
        text = "Wait skipped · no adjacent extended packet";
        skipped++;
        break;
    }
    if (timeout) timeouts++;
    lines.push({ tick, saved, text, timeout, eventIndex, reply });
  }
  const original = {
    bytes: atariBytes,
    waits,
    timeouts,
    short,
    skipped,
    immediate,
    extraEox,
    readsEnd,
    lines,
  };
  const serial = streams.some((s) => s.waits.some(([, count]) => count > 0));
  let bytes = 0,
    webWaits = 0,
    partial = false;
  try {
    for (const step of prepareDump(dumpCommands(steps, streams), serial)) {
      if (step.kind === "write") {
        bytes += step.bytes.length;
        partial = step.bytes.at(-1) !== 247;
      } else if (
        step.kind !== "ignoreBytes" &&
        (step.kind === "waitEox" || step.count > 0)
      ) {
        const timeout = step.kind === "waitEox" && step.timeoutUnits === 0;
        const result = checkReply(
          choice,
          ++webWaits,
          step.kind === "waitEox" ? "eox" : step.count,
          false,
        );
        if (!result.arrived || timeout) {
          return {
            original,
            serial,
            web: {
              bytes: bytes + Number(partial),
              stopped: webWaits,
              detail: timeout ? "No time to wait for F7" : result.detail,
              close: partial,
            },
          };
        }
      }
    }
    return { original, serial, web: { bytes, stopped: 0, close: false } };
  } catch (e) {
    return {
      original,
      serial,
      error: e instanceof Error ? e.message : "Invalid dump sequence.",
    };
  }
}
