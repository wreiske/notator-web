import type { ScoreFormatEdit, ScoreLine } from "@/lib/son-parser/types";
import type { ScorePage, ScoreSystem } from "./pages";

export type FormatAction =
  "fix" | "grow" | "shrink" | "release" | "releasePage" | "undo";

/** Page Preview edits operate on the printed systems. The next line can
 * start in another meter or after a partially printed pickup, so borrow an
 * actual measure instead of multiplying by the current meter. */
export function formatEdit(
  page: ScorePage,
  line: number,
  action: FormatAction,
  local: boolean,
  fullScore: boolean,
  scale: number,
): ScoreFormatEdit {
  if (action === "undo") return { kind: "undo" };
  const system = page.systems[line];
  if (!system) throw Error("Select a line on the page.");
  const tick = (n: number) => Math.round(n * scale);
  const row = (s: ScoreSystem): ScoreLine => ({
    fileTick: tick(s.firstTick),
    bars: s.scores[0].measures.length,
  });
  const current = row(system);
  const set = { kind: "set" as const, fullScore };
  switch (action) {
    case "fix":
      // A continuation without a closing barline is not a complete
      // line in Format Part/Score. Preserve its automatic flow.
      return {
        ...set,
        lines: page.systems
          .filter((s) => !s.scores[0].measures.at(-1)?.openEnd)
          .map(row),
      };
    case "release":
      return { ...set, lines: [], remove: [current.fileTick] };
    case "releasePage":
      return {
        ...set,
        lines: [],
        remove: page.systems.map((s) => row(s).fileTick),
      };
  }
  if (system.scores[0].measures.at(-1)?.openEnd)
    throw Error("This bar continues on the next line.");
  const delta = action === "grow" ? 1 : -1;
  const changed = { ...current, bars: current.bars + delta };
  if (changed.bars < 1 || changed.bars > 127)
    throw Error("Use between 1 and 127 bars on a line.");
  if (!local) {
    return { ...set, lines: [changed], reflowFrom: current.fileTick + 1 };
  }
  const next = page.systems[line + 1];
  if (!next || next.scores[0].measures.at(-1)?.openEnd)
    return { ...set, lines: [changed] };
  const here = system.scores[0].measures;
  const following = next.scores[0].measures;
  const size = following.length - delta;
  if (size < 1) throw Error("The following line needs at least one bar.");
  if (size > 127) throw Error("The next line already holds 127 bars.");
  const start = delta > 0 ? following[1] : here.at(-1)!;
  return {
    ...set,
    lines: [changed, { fileTick: tick(start.startTick), bars: size }],
    remove: [tick(next.firstTick)],
  };
}
