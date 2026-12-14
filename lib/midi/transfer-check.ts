import type {
  AtariDumpStep,
  BulkDumpStep,
  SysExStream,
} from "@/lib/son-parser/types";
import { dumpCommands, prepareDump } from "./bulk-transfer";

export type ReplyChoice = "all" | "first" | "none";
const replies = (choice: ReplyChoice, ordinal: number) =>
  choice === "all" || (choice === "first" && ordinal === 1);

export type TransferLine = {
  eventIndex: number;
  tick: number;
  saved: number;
  text: string;
  timeout: boolean;
};

/** No MIDI or serial access. Show the historical transmitter separately
 * from the actual sequence preflight. Assume each supplied reply arrives
 * in time, so this never guesses a device's physical response latency. */
export function transferCheck(
  steps: BulkDumpStep[],
  streams: SysExStream[],
  plan: AtariDumpStep[],
  choice: ReplyChoice,
) {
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
  for (const { action, eventIndex, tick } of plan) {
    const event = events.get(eventIndex);
    if (!event) throw new Error("The transfer has changed. Reopen the editor.");
    const saved = event.step === "packet" ? event.message.tick : event.tick;
    let text: string,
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
        if (action.count) timeout = !replies(choice, ++waits);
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
        }
        break;
      }
      case "ignore":
        text = "Discard " + action.count + " input bytes";
        break;
      case "eox":
        if (action.budget) {
          text = "Wait for F7";
          timeout = !replies(choice, ++waits);
        } else {
          text = "No time to wait for F7";
          immediate++;
          timeout = true;
        }
        break;
      case "skipped":
        text = "Wait skipped · no adjacent extended packet";
        skipped++;
        break;
    }
    if (timeout) timeouts++;
    lines.push({ tick, saved, text, timeout, eventIndex });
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
        if (!replies(choice, ++webWaits) || timeout) {
          return {
            original,
            serial,
            web: {
              bytes: bytes + Number(partial),
              stopped: webWaits,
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
