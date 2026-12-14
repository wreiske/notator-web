import type { AtariDumpStep, BulkDumpStep } from "@/lib/son-parser/types";

/** The editor stores individual packets. The transmitter can read several
 * packets at the same tick and can leave a message open. In particular,
 * hasEox describes the extension marker, not the byte sent at N:148a4. */
export function transferRows(steps: BulkDumpStep[], plan: AtariDumpStep[]) {
  return steps.map((step, index) => {
    const saved = step.step === "packet" ? step.message.tick : step.tick;
    const entry = plan[index];
    const synced = entry && step.eventIndex === entry.eventIndex;
    const action = synced ? entry.action : undefined;
    const tick = synced ? entry.tick : saved;
    const continued = action?.kind === "payload" && !action.start;
    let framing: string | undefined;
    let warning: string | undefined;
    if (action?.kind === "payload") {
      const start = action.start ? "F0" : "Continue";
      if (action.short) {
        framing = start + " · no F7";
        warning = "Two bytes leave the message open";
      } else framing = start + (action.end ? " · F7" : " · pause");
    } else if (action?.kind === "bytes") {
      if (action.readsEnd) warning = "Reads the track end as data";
      else if (action.trailingEox)
        warning = action.restart ? "Sends an extra F7" : "Missing continuation";
    } else if (action?.kind === "skipped") warning = "Wait skipped";
    else if (action?.kind === "eox" && !action.budget)
      warning = "No time to wait for F7";
    return { step, tick, saved, framing, continued, warning };
  });
}
