"use client";

/**
 * Arrangement editor: the song's list of pattern entries on chains a-d,
 * with each entry's transpose, track mutes and name, as in Notator's
 * arrange mode. Built on shared NativeDialog + CommitNumberInput.
 */

import type { ArrangeEntryEdit } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { CommitNumberInput, CommitTextInput } from "@/components/ui/CommitInput";

interface ArrangementEditorProps {
  entries: ArrangeEntryEdit[];
  ticksPerMeasure: number;
  onUpdate: (index: number, entry: ArrangeEntryEdit) => void;
  onInsert: (entry: ArrangeEntryEdit) => void;
  onDelete: (index: number) => void;
  onClose: () => void;
}

const CHAINS = ["a", "b", "c", "d"];

export function ArrangementEditor({
  entries,
  ticksPerMeasure,
  onUpdate,
  onInsert,
  onDelete,
  onClose,
}: ArrangementEditorProps) {
  const lastTick = entries.reduce((m, e) => Math.max(m, e.tick), 0);

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="Arrangement"
      subtitle={`${entries.length} entries`}
      widthClass="w-[880px]"
      bodyClassName="p-0"
      id="arrangement-dialog"
      closeButtonId="arrangement-close"
      footer={
        <>
          <button
            type="button"
            className="notator-btn mr-auto rounded border-notator-accent bg-notator-accent/15 px-3 py-1 text-[10px] text-notator-accent hover:bg-notator-highlight hover:text-white"
            id="arrangement-add"
            onClick={() =>
              onInsert({
                pattern: 1,
                tick:
                  entries.length === 0
                    ? 0
                    : (Math.floor(lastTick / ticksPerMeasure) + 4) *
                      ticksPerMeasure,
                chain: 0,
                transpose: 0,
                muteMask: 0,
                upbeatTicks: 0,
                name: "",
              })
            }
          >
            + Add Entry
          </button>
          <span className="hidden text-[10px] text-notator-text-dim sm:inline">
            Pattern 0 stops a chain.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Done
          </button>
        </>
      }
    >
      <div
        className="overflow-x-auto"
        role="region"
        aria-label="Arrangement entries table"
        tabIndex={0}
      >
        <table className="w-full min-w-[680px] text-[10px]" id="arrangement-table">
          <thead className="sticky top-0 bg-notator-surface text-left text-notator-text-dim">
            <tr className="border-b border-notator-border">
              <th className="px-2 py-1.5">BAR</th>
              <th className="px-2 py-1.5">CHAIN</th>
              <th className="px-2 py-1.5">PATTERN</th>
              <th className="px-2 py-1.5">NAME</th>
              <th className="px-2 py-1.5">TRANSP</th>
              <th className="px-2 py-1.5">MUTED TRACKS 1–16</th>
              <th className="px-2 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => (
              <tr
                key={`${i}:${e.tick}:${e.chain}`}
                className="border-t border-notator-border/40 hover:bg-notator-surface-hover"
              >
                <td className="px-2 py-1">
                  <CommitNumberInput
                    value={Math.floor(e.tick / ticksPerMeasure) + 1}
                    min={1}
                    max={1300}
                    width={48}
                    ariaLabel={`Entry ${i + 1} bar`}
                    onCommit={(bar) =>
                      onUpdate(i, {
                        ...e,
                        tick:
                          (bar - 1) * ticksPerMeasure +
                          (e.tick % ticksPerMeasure),
                      })
                    }
                  />
                </td>
                <td className="px-2 py-1">
                  <select
                    className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
                    value={e.chain}
                    aria-label={`Entry ${i + 1} chain`}
                    onChange={(ev) =>
                      onUpdate(i, { ...e, chain: Number(ev.target.value) })
                    }
                  >
                    {CHAINS.map((c, n) => (
                      <option key={c} value={n}>
                        {c}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-1">
                  <CommitNumberInput
                    value={e.pattern}
                    min={0}
                    max={99}
                    width={44}
                    ariaLabel={`Entry ${i + 1} pattern`}
                    onCommit={(pattern) => onUpdate(i, { ...e, pattern })}
                  />
                  {e.pattern === 0 && (
                    <span className="ml-1 text-notator-text-dim">stop</span>
                  )}
                </td>
                <td className="px-2 py-1">
                  <CommitTextInput
                    value={e.name.trimEnd()}
                    maxLength={9}
                    className="w-24"
                    ariaLabel={`Entry ${i + 1} name`}
                    onCommit={(name) => onUpdate(i, { ...e, name })}
                  />
                </td>
                <td className="px-2 py-1">
                  <CommitNumberInput
                    value={e.transpose}
                    min={-63}
                    max={64}
                    width={44}
                    ariaLabel={`Entry ${i + 1} transpose`}
                    onCommit={(transpose) => onUpdate(i, { ...e, transpose })}
                  />
                </td>
                <td className="px-2 py-1">
                  <div className="flex gap-px">
                    {Array.from({ length: 16 }, (_, t) => {
                      const muted = ((e.muteMask >> t) & 1) === 1;
                      return (
                        <button
                          key={t}
                          type="button"
                          aria-pressed={muted}
                          title={`Track ${t + 1}${muted ? " (muted)" : ""}`}
                          onClick={() =>
                            onUpdate(i, { ...e, muteMask: e.muteMask ^ (1 << t) })
                          }
                          className={`h-5 w-4 border text-[8px] leading-none ${
                            muted
                              ? "border-notator-red bg-notator-red/30 text-notator-red"
                              : "border-notator-border text-notator-text-dim hover:text-notator-text"
                          }`}
                        >
                          {t + 1}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td className="px-2 py-1 text-right">
                  <button
                    type="button"
                    className="px-1 text-notator-red hover:bg-notator-red/15 rounded"
                    title="Delete entry"
                    aria-label={`Delete arrangement entry ${i + 1}`}
                    onClick={() => onDelete(i)}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </NativeDialog>
  );
}
