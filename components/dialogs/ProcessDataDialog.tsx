"use client";

import { useMemo, useState } from "react";
import type { BatchEdit, BatchPreview } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import {
  describeChange,
  initialAttrs,
  initialData,
  loadHeader,
  type ProcessTab,
  type ProcessTarget,
} from "@/lib/notator/processing";
import type { SongChange } from "@/lib/playback/engine";
import { watchTrackEdit } from "@/lib/playback/track-edit";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { AttributeFields, DataFields } from "./ProcessFields";

interface Props {
  doc: SonDocument;
  target: ProcessTarget;
  onApply: (report: BatchPreview, change: SongChange) => void;
  onClose: () => void;
}
const button =
  "notator-btn rounded-md border-notator-border bg-notator-panel px-3 py-1.5 text-xs text-notator-text-muted hover:border-notator-border-bright disabled:opacity-50";

function warnings(p: BatchPreview) {
  const lines = [];
  if (p.removed)
    lines.push(
      `Removes ${p.removed} events, including ${p.removedNotes} note starts.`,
    );
  if (p.unpairedAfter > p.unpairedBefore)
    lines.push(
      `Unmatched note events increase from ${p.unpairedBefore} to ${p.unpairedAfter}. Try filtering keys before changing channel.`,
    );
  if (p.systemExclusive)
    lines.push(
      `Changes ${p.systemExclusive} SysEx ${p.systemExclusive === 1 ? "event" : "events"}. Check device addressing before sending setup data.`,
    );
  return lines;
}

function Preview({
  report: p,
  tab,
}: {
  report: BatchPreview;
  tab: ProcessTab;
}) {
  const h = p.header;
  return (
    <aside
      className="min-w-0 space-y-3 rounded-lg border border-notator-border bg-notator-panel p-3 text-xs text-notator-text-muted md:sticky md:top-0 md:self-start"
      aria-label="Changes to this track"
    >
      <div>
        <h3 className="mb-2 font-semibold text-notator-text">Preview</h3>
        <div className="grid grid-cols-2 gap-2 tabular-nums">
          {[
            [p.notes, "Note starts"],
            [p.events, "All events"],
          ].map(([n, label]) => (
            <div
              key={label}
              className="rounded-md bg-notator-surface px-2 py-2"
            >
              <div className="text-lg font-semibold leading-6 text-notator-cyan">
                {n.toLocaleString()}
              </div>
              {label}
            </div>
          ))}
        </div>
      </div>
      {!p.changed && (
        <p>
          {tab === "normalize"
            ? "No changes from the current track settings."
            : "Choose settings to see the affected events. No changes yet."}
        </p>
      )}
      {p.examples.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-notator-text-dim">
            First changes · source ticks
          </p>
          <ul className="divide-y divide-notator-border text-[11px] tabular-nums">
            {p.examples.map((example) => {
              const change = describeChange(example);
              return (
                <li
                  key={example.index}
                  className="flex items-baseline justify-between gap-2 py-1.5"
                >
                  <span
                    className="shrink-0"
                    title={"Event " + (example.index + 1)}
                  >
                    {change.label}
                  </span>
                  <span
                    className={
                      "text-right " +
                      (example.after ? "text-notator-text" : "text-notator-red")
                    }
                  >
                    {change.result}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {p.reordered && <p>Event order changes.</p>}
      {p.headerChanged && <p>Track settings change.</p>}
      {tab === "data" &&
      (h.delay ||
        h.transpose ||
        h.velocityOff ||
        h.compress ||
        h.keyHighest ||
        p.channelActive) ? (
        <p className="leading-relaxed">
          Track playback settings stay active. Use Normalize to write those
          settings into events and reset the offsets.
        </p>
      ) : null}
      <p className="text-[11px] leading-relaxed text-notator-text-dim">
        Edits affect the source track and every repeat. Track Undo restores the
        previous version.
      </p>
    </aside>
  );
}

function Normalize({ report: p }: { report: BatchPreview }) {
  const h = p.header;
  const rows = [
    ["Channel", p.channelActive ? h.channel : "Original"],
    ["Transpose", h.transpose + " semitones"],
    ["Velocity offset", h.velocityOff],
    ["Dynamics", h.compress],
    ["Delay", h.delay + " ticks"],
    ["Keys to keep", h.keyHighest ? h.keyLowest + " – " + h.keyHighest : "All"],
  ];
  return (
    <div className="space-y-3 text-xs text-notator-text-muted">
      <p className="leading-relaxed">
        Apply playback settings to the whole track. Transpose, velocity,
        dynamics, delay and key limits reset. The output channel stays selected.
      </p>
      <dl className="divide-y divide-notator-border rounded-lg border border-notator-border bg-notator-panel">
        {rows.map(([name, value]) => (
          <div
            key={name}
            className="flex items-center justify-between gap-2 px-3 py-3"
          >
            <dt>{name}</dt>
            <dd className="font-medium tabular-nums text-notator-text">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p>Quantize and groove stay as recorded.</p>
    </div>
  );
}

export function ProcessDataDialog({ doc, target, onApply, onClose }: Props) {
  const [tab, setTab] = useState<ProcessTab>(target.initialTab);
  const [data, setData] = useState(() => initialData(target));
  const [attrs, setAttrs] = useState(() => initialAttrs(target));
  const [retry, setRetry] = useState(0);
  const [failure, setFailure] = useState("");
  const { pattern, track } = target;
  const command = useMemo<BatchEdit>(
    () =>
      tab === "normalize"
        ? { kind: "normalize" }
        : tab === "attrs"
          ? { kind: "attrs", params: attrs }
          : { kind: "data", params: data },
    [attrs, data, tab],
  );
  const result = useMemo(() => {
    try {
      return {
        preview: doc.batchEdit(pattern, track, command),
        grooves: doc.userGrooves(),
        attempt: retry,
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        attempt: retry,
      };
    }
  }, [doc, pattern, track, command, retry]);
  const p = result.preview;
  const source = p?.sourceSlot ?? (pattern + 1) * 16 + track;
  const sourceName = `P${Math.floor(source / 16) - 1} · T${1 + (source % 16)}`;
  const linked = source !== (pattern + 1) * 16 + track;
  const risks = p ? warnings(p) : [];
  const apply = () => {
    if (!p?.changed || failure) return;
    try {
      const change = watchTrackEdit(doc, pattern, track);
      const report = doc.batchEdit(pattern, track, command, p.revision);
      onApply(report, change());
    } catch (err) {
      setFailure(
        err instanceof Error ? err.message : "Could not apply this edit.",
      );
    }
  };
  const reset = () => {
    if (tab === "data") setData(initialData(target));
    if (tab === "attrs") setAttrs(initialAttrs(target));
    setFailure("");
    setRetry((n) => n + 1);
  };
  return (
    <NativeDialog
      open
      onClose={onClose}
      id="process-data-dialog"
      title="Process Track"
      subtitle={
        (linked ? "Linked source · " : "") +
        sourceName +
        (p?.name ? " · " + p.name : "") +
        " · " +
        target.ppq +
        " PPQ"
      }
      widthClass="w-[810px]"
      bodyClassName="p-3 sm:p-4"
      footer={
        <>
          {(failure || result.error || risks.length > 0) && (
            <div
              role="alert"
              className="w-full space-y-1 text-xs text-notator-amber"
            >
              {failure || result.error || risks.map((w) => <p key={w}>{w}</p>)}
            </div>
          )}
          <span
            aria-live="polite"
            className="mr-auto text-[11px] text-notator-text-muted tabular-nums"
          >
            {p?.changed ? p.events + " events affected" : "No changes"}
          </span>
          {failure ? (
            <button
              type="button"
              className={button}
              onClick={() => {
                setFailure("");
                setRetry((n) => n + 1);
              }}
            >
              Refresh preview
            </button>
          ) : null}
          <button type="button" className={button} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="notator-btn rounded-md border-notator-highlight bg-notator-highlight px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            disabled={!p?.changed || !!failure}
            onClick={apply}
          >
            {tab === "normalize"
              ? "Normalize track"
              : tab === "data"
                ? "Apply changes"
                : "Apply notation"}
          </button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl<ProcessTab>
          ariaLabel="Process track mode"
          value={tab}
          onChange={setTab}
          options={[
            { value: "data", label: "Process Data" },
            { value: "attrs", label: "Note Attributes" },
            { value: "normalize", label: "Normalize" },
          ]}
        />
        {tab !== "normalize" && (
          <div className="ml-auto flex gap-1">
            {tab === "data" && (
              <button
                className={button}
                type="button"
                disabled={!p}
                onClick={() => {
                  if (p) setData(loadHeader(target, p));
                }}
              >
                Load track settings
              </button>
            )}
            <button type="button" className={button} onClick={reset}>
              Reset
            </button>
          </div>
        )}
      </div>
      {linked && (
        <p className="mb-3 text-xs text-notator-amber">
          This is a linked track. Changes apply to {sourceName} and all its
          copies.
        </p>
      )}
      <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_268px]">
        <section className="min-w-0">
          {tab !== "normalize" && (
            <p className="mb-2 text-[11px] leading-relaxed text-notator-text-muted">
              File ticks start at 0 in bar 1. Position ranges exclude the end
              tick.{" "}
              {target.fromLocators
                ? "Initial range follows the locators."
                : "Initial range covers this pattern."}
            </p>
          )}
          {tab === "data" && (
            <DataFields
              p={data}
              grooves={result.grooves ?? []}
              patch={(change) => setData((prev) => ({ ...prev, ...change }))}
            />
          )}
          {tab === "attrs" && (
            <AttributeFields
              p={attrs}
              patch={(change) => setAttrs((prev) => ({ ...prev, ...change }))}
            />
          )}
          {tab === "normalize" && p && <Normalize report={p} />}
        </section>
        {p ? (
          <Preview report={p} tab={tab} />
        ) : (
          <p className="text-xs text-notator-text-muted">
            Check settings to preview changes.
          </p>
        )}
      </div>
    </NativeDialog>
  );
}
