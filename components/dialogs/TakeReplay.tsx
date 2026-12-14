import {
  grooveNames,
  quantizeModes,
  quantizeNames,
} from "@/lib/notator/timing";
import type { SavedTakeComparison, TakeTrials } from "@/lib/son-parser/types";

function results({ matches, tried }: TakeTrials) {
  const rows: string[] = [];
  const grids = matches.filter((cmd) => cmd.kind === "quantize");
  if (grids.length) {
    const grid = quantizeNames[grids[0].index] ?? "Off";
    rows.push(
      `Quantize ${grid} · ${grids.map((cmd) => quantizeModes[cmd.mode]).join(", ")}`,
    );
  }
  for (const cmd of matches) {
    switch (cmd.kind) {
      case "adaptive":
        rows.push(
          "Adaptive Groove " +
            (cmd.index - 10) +
            (cmd.interrupted ? " · stopped at irregular slots" : ""),
        );
        break;
      case "groove":
        rows.push(
          cmd.index < 0
            ? "Groove " + grooveNames[-cmd.index - 1]
            : cmd.index
              ? "User Groove " + cmd.index
              : "Groove Off · Musical II",
        );
        break;
      case "dynamic":
        rows.push("Dynamic · User Groove " + cmd.index);
        break;
      case "fix":
        rows.push("Fix · clear timing offsets");
    }
  }
  return (
    <>
      <p className="text-notator-text-muted">
        {matches.length} of {tried} matched
      </p>
      {rows.map((row) => (
        <p key={row} className="text-notator-cyan">
          {row}
        </p>
      ))}
    </>
  );
}

export function TakeReplay({
  replay: { toCurrent, toSaved },
  other,
}: {
  replay: NonNullable<SavedTakeComparison["replay"]>;
  other: string;
}) {
  const forward = toCurrent.matches.length > 0,
    reverse = toSaved.matches.length > 0;
  const title =
    forward && reverse
      ? "A command fits in both directions"
      : forward
        ? other + " → Current"
        : reverse
          ? "Current → " + other
          : "No single command matched";
  return (
    <details
      aria-label="Timing command check"
      className="rounded-lg border border-notator-border bg-notator-surface text-xs leading-relaxed"
    >
      <summary className="cursor-pointer px-3 py-2.5 font-semibold text-notator-accent">
        Timing command check · {title}
      </summary>
      <div className="space-y-2 px-3 pb-3">
        <p>
          Starting from each take, the player tries the other take’s grid, the
          six Quantize modes where applicable, Dynamic for a user groove and
          Fix. Each test uses the starting song’s settings.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded border border-notator-border bg-notator-bg p-2">
            <strong>{other} → Current</strong>
            {results(toCurrent)}
          </div>
          <div className="rounded border border-notator-border bg-notator-bg p-2">
            <strong>Current → {other}</strong>
            {results(toSaved)}
          </div>
        </div>
        <p className="text-notator-text-muted">
          A match requires the same events in order, including releases,
          velocities, offsets and both grid settings. It cannot tell you which
          take came first. Multiple edits and random Humanize changes can leave
          no match.
        </p>
      </div>
    </details>
  );
}
