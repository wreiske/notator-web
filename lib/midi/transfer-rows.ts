import type {
  AtariDumpStep,
  BulkDumpStep,
  SysExMessage,
} from "@/lib/son-parser/types";

function describeStorage(message: SysExMessage) {
  const layout = message.storage;
  if (!layout) return;
  const { records, earlyMarkers, shortBlocks, masked, padding, invalid } =
    layout;
  const count = (n: number, unit: string) =>
    n + " " + unit + (n === 1 ? "" : "s");
  return [
    count(records, "extension"),
    !message.hasEox && "No final marker stored",
    earlyMarkers > 0 && count(earlyMarkers, "early marker"),
    shortBlocks > 0 && count(shortBlocks, "short block") + " before the end",
    masked > 0 && count(masked, "high bit") + " masked",
    padding > 0 && count(padding, "nonzero padding byte") + " ignored",
    invalid && "Length unknown",
  ]
    .filter(Boolean)
    .join(" · ");
}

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
    if (step.step === "handshake" && step.storedValue != null && action?.kind === "bytes") {
      const detail = `Stored ${step.storedValue} · 3.21 counts ${action.count}`;
      warning = warning ? warning + " · " + detail : detail;
    }
    const message = step.step === "packet" ? step.message : undefined;
    const invalid = message?.storage?.invalid;
    if (invalid) {
      warning = `Extension ${invalid[0]} has count ${invalid[1]}. Expected 1–6 bytes.`;
      framing = "Incomplete";
    }
    const storage = message && describeStorage(message);
    return { step, tick, saved, framing, continued, warning, storage, invalid };
  });
}
