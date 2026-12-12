"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Lock, Minus, Plus, Undo2, Unlock } from "lucide-react";
import type {
  ScoreFormatEdit,
  TrackScoreMetadata,
} from "@/lib/son-parser/types";
import { formatEdit, type FormatAction } from "@/lib/score/line-format";
import type { ScorePage } from "@/lib/score/pages";

export type EditFormat = (
  slot: number,
  revision: string,
  change: ScoreFormatEdit,
) => void;

interface Props {
  pages: ScorePage[];
  scale: number;
  full: boolean;
  selectedTick: number | null;
  select: (tick: number, reveal: boolean) => void;
  meta?: TrackScoreMetadata;
  onFormat: EditFormat;
}

const button =
  "inline-flex shrink-0 items-center gap-1 rounded border border-notator-border bg-notator-bg px-2 py-1 font-semibold hover:enabled:border-notator-accent disabled:cursor-default disabled:opacity-45";

export function ScoreLineControls({
  pages,
  scale,
  full,
  selectedTick,
  select,
  meta,
  onFormat,
}: Props) {
  const [local, setLocal] = useState(true);
  const [error, setError] = useState("");
  const lines = useMemo(
    () =>
      pages.flatMap((page) =>
        page.systems.map((system, i) => ({ page, system, i })),
      ),
    [pages],
  );
  const current =
    lines.find(
      ({ system: s }) =>
        selectedTick != null &&
        s.firstTick <= selectedTick &&
        selectedTick < s.endTick,
    ) ?? lines[0];
  const canFix = current?.page.systems.some(
    (s) => !s.scores[0].measures.at(-1)?.openEnd,
  );
  const apply = (action: FormatAction) => {
    if (action === "fix" && !canFix) return;
    if (!current || !meta?.revision) return;
    const { page, i, system } = current;
    try {
      const command = formatEdit(page, i, action, local, full, scale);
      onFormat(system.scores[0].trackSlot, meta.revision, command);
      setError("");
      select(system.firstTick, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const fixPage = useEffectEvent(() => apply("fix"));
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector("dialog[open]") ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      if (e.code === "KeyF") {
        e.preventDefault();
        fixPage();
      }
      if (e.code === "KeyL") {
        e.preventDefault();
        setLocal((v) => !v);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!current || !meta?.revision) return null;
  const { page, system, i } = current;
  const count = system.scores[0].measures.length;
  const fixed = system.scores[0].lineLengths?.has(system.firstTick);
  const neighbor = page.systems[i + 1];
  const partial = system.scores[0].measures.at(-1)?.openEnd;
  const canGrow =
    !partial &&
    !system.final &&
    count < 127 &&
    (!local || !neighbor || neighbor.scores[0].measures.length > 1);
  return (
    <div className="shrink-0 border-b border-notator-border bg-notator-surface px-2 py-1.5 text-[10px]">
      <div
        className="flex flex-nowrap items-center gap-1.5 overflow-x-auto whitespace-nowrap"
        role="group"
        aria-label="Page formatting"
      >
        <select
          className="h-7 shrink-0 rounded border border-notator-border bg-notator-bg px-1.5"
          aria-label="Score line"
          value={system.index}
          onChange={(e) => {
            const target = lines[Number(e.target.value)];
            if (target) select(target.system.firstTick, true);
            setError("");
          }}
        >
          {lines.map(({ system: s, page: p, i }) => {
            const measures = s.scores[0].measures;
            const first = measures[0].barNumber;
            const last = measures.at(-1)!.barNumber;
            return (
              <option key={s.index} value={s.index}>
                p. {p.number} · line {i + 1} ·{" "}
                {first === last ? "bar " + first : "bars " + first + "–" + last}
              </option>
            );
          })}
        </select>
        <button
          type="button"
          className={button}
          aria-label="One fewer bar on this line"
          disabled={count <= 1}
          onClick={() => apply("shrink")}
        >
          <Minus size={13} />
        </button>
        <span className="inline-flex min-w-14 items-center justify-center gap-1 tabular-nums">
          {fixed && <Lock size={10} aria-label="Saved" />}
          {partial ? "Partial bar" : count + (count === 1 ? " bar" : " bars")}
        </span>
        <button
          type="button"
          className={button}
          aria-label="One more bar on this line"
          disabled={!canGrow}
          onClick={() => apply("grow")}
        >
          <Plus size={13} />
        </button>
        <label
          className="flex items-center gap-1 px-1"
          title="Local format (L) keeps the remaining lines in place. Turning it off removes later breaks when you change the bar count."
        >
          <input
            type="checkbox"
            checked={local}
            onChange={(e) => setLocal(e.target.checked)}
          />
          {local ? "Local" : "Reflow later lines"}
        </label>
        <button
          type="button"
          className={button + " text-notator-accent"}
          disabled={!canFix}
          title={
            canFix
              ? "Save lines that end at barlines (F)"
              : "No line on this page ends at a barline"
          }
          onClick={() => apply("fix")}
        >
          <Lock size={11} aria-hidden />
          Fix page
        </button>
        <button
          type="button"
          className={button}
          disabled={!fixed}
          onClick={() => apply("release")}
          title="Use the global layout for this line"
        >
          <Unlock size={11} aria-hidden />
          Release line
        </button>
        <button
          type="button"
          className={button}
          disabled={
            !page.systems.some((s) => s.scores[0].lineLengths?.has(s.firstTick))
          }
          onClick={() => apply("releasePage")}
          title="Remove the displayed line breaks on this page"
        >
          Release page
        </button>
        <button
          type="button"
          disabled={!meta.canUndo}
          className={button}
          onClick={() => apply("undo")}
          title="Undo or redo the last track edit"
        >
          <Undo2 size={12} aria-hidden />
          Undo
        </button>
      </div>
      {error && (
        <div className="pt-1 text-notator-amber" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
