"use client";

import { useMemo, useState } from "react";
import { ArrowDown, Dices, RotateCcw } from "lucide-react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { CommitTextInput } from "@/components/ui/CommitInput";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type {
  MultiTransformOptions,
  TransformEdit,
  TransformBank,
  TransformPreview,
  TransformSet,
  NamedTransform,
} from "@/lib/son-parser/types";
import {
  type TransformTarget,
  examples,
  template,
  reviewWarnings,
  openPreset,
  setTitle,
  slotLabel,
  describeSample,
} from "@/lib/notator/transform";
import {
  ScopeFields,
  MatchFields,
  OperationFields,
  ResultFields,
  action,
  control,
  panel,
} from "./TransformFields";

interface Props {
  target: TransformTarget;
  doc: SonDocument;
  onClose: () => void;
  onApply: (report: TransformPreview) => void;
}
function reason(e: unknown) {
  return e instanceof Error ? e.message : "Could not read this track.";
}
function Results({
  p,
  warnings,
  storeOnly,
}: {
  p: TransformPreview;
  warnings: string[];
  storeOnly: boolean;
}) {
  const total = p.tracks.reduce((n, t) => n + t.after - t.before, 0);
  return (
    <>
      {!storeOnly && (
        <>
          <div className="grid grid-cols-3 gap-2 tabular-nums">
            {[
              ["Tracks", p.tracks.length.toLocaleString()],
              ["Matches", p.matched.toLocaleString()],
              ["Events", (total > 0 ? "+" : "") + total.toLocaleString()],
            ].map(([caption, v]) => (
              <div
                key={caption}
                className="rounded-md border border-notator-border bg-notator-bg p-2"
              >
                <div className="text-sm font-semibold text-notator-text">
                  {v}
                </div>
                <div className="text-[10px] text-notator-text-muted">
                  {caption}
                </div>
              </div>
            ))}
          </div>
          <p>
            {p.eligible} eligible {p.eligible === 1 ? "track" : "tracks"}.{" "}
            {p.skippedLinks ? p.skippedLinks + " links skipped. " : ""}
            {!p.tracks.length && "No event changes."}
          </p>
        </>
      )}
      {p.stored ? (
        <div className="rounded-md border border-notator-border bg-notator-cyan/5 p-2 text-notator-cyan">
          The selected set will be replaced in this song.
        </div>
      ) : storeOnly ? (
        <p>This set is already saved.</p>
      ) : null}
      {warnings.map((w) => (
        <p key={w} className="text-notator-amber">
          {w}
        </p>
      ))}
      {p.tracks.length > 0 && (
        <div className="max-h-[42dvh] divide-y divide-notator-border overflow-auto overscroll-contain rounded-md border border-notator-border bg-notator-bg">
          {p.tracks.map((t) => (
            <details key={t.slot} open={p.tracks.length === 1}>
              <summary className="cursor-pointer px-2 py-2 text-[11px] hover:bg-notator-surface">
                <span className="font-semibold text-notator-text">
                  {slotLabel(t.slot)} {t.name}
                </span>
                <span className="float-right tabular-nums">
                  {t.matched} matched
                </span>
              </summary>
              <div className="space-y-2 px-2 pb-3 text-[11px] tabular-nums">
                <div>
                  {t.before} → {t.after} events · {t.attacksBefore} →{" "}
                  {t.attacksAfter} notes
                </div>
                {t.examples.map((change, i) => (
                  <div
                    key={i}
                    className="space-y-0.5 border-t border-notator-border/60 pt-1.5"
                  >
                    <div>{describeSample(change.before)}</div>
                    <div className="flex items-center gap-1 text-notator-cyan">
                      <ArrowDown size={11} className="shrink-0" />
                      {change.after ? describeSample(change.after) : "Remove"}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </>
  );
}
export function TransformDialog(props: Props) {
  const { target: t, doc, onClose } = props;
  const [version, reload] = useState(0);
  const { bank, key } = useMemo(() => {
    try {
      return { bank: doc.transformBank(t.pattern, t.track), key: version };
    } catch (e) {
      return { bank: reason(e), key: version };
    }
  }, [doc, t.pattern, t.track, version]);
  if (typeof bank === "string")
    return (
      <NativeDialog open title="Transform" onClose={onClose}>
        <p role="alert">{bank}</p>
      </NativeDialog>
    );
  return (
    <Editor
      key={key}
      {...props}
      bank={bank}
      reload={() => reload((v) => v + 1)}
    />
  );
}
type Mode = "0" | "1" | "2";
type Review = { edit: TransformEdit; p: TransformPreview };
function Editor({
  target: t,
  doc,
  bank,
  reload,
  onClose,
  onApply,
}: Props & { bank: TransformBank; reload: () => void }) {
  const [draft, setDraft] = useState(() =>
    openPreset(bank, t.transform === "delete-keep-events"),
  );
  const { index, preset } = draft;
  const model = preset.model;
  const [scope, setScope] = useState<MultiTransformOptions>();
  const [seed, setSeed] = useState(321);
  const [operation, setOperation] = useState<TransformEdit["action"]>("apply");
  const [stage, setStage] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"match" | "result">("match");
  const [confirmed, confirm] = useState<Review | null>(null);
  function change(d: NamedTransform) {
    setDraft({ index, preset: d });
    setError("");
  }
  function update(v: Partial<TransformSet>) {
    change({ ...preset, model: { ...model, ...v } });
  }
  const storeOnly = operation === "store";
  const edit = useMemo<TransformEdit>(
    () => ({
      base: bank.revision,
      index,
      preset,
      seed,
      range: storeOnly ? undefined : scope,
      action: operation,
    }),
    [bank.revision, index, preset, seed, storeOnly, scope, operation],
  );
  // Recalculate a single track as fields commit. A large pattern range
  // requires an explicit preview so typing does not repeatedly sort a song.
  const multi = !!edit.range;
  const result = useMemo(() => {
    if (multi) return null;
    try {
      return { edit, p: doc.transformEdit(t.pattern, t.track, edit) };
    } catch (e) {
      return reason(e);
    }
  }, [multi, doc, t.pattern, t.track, edit]);
  const review = multi
    ? stage?.edit === edit
      ? stage
      : null
    : typeof result !== "string"
      ? result
      : null;
  const message = error || (typeof result === "string" ? result : "");
  const warnings = review ? reviewWarnings(edit, review.p) : [];
  const ready = !!review && (review.p.stored || !!review.p.tracks.length);
  const check = ready && (warnings.length > 0 || multi || review.p.stored);
  const accepted = confirmed === review;
  function preview() {
    setError("");
    try {
      setStage({ edit, p: doc.transformEdit(t.pattern, t.track, edit) });
    } catch (e) {
      setStage(null);
      setError(reason(e));
    }
  }
  function apply() {
    if (!review || !ready || (check && !accepted)) return;
    try {
      const report = doc.transformEdit(
        t.pattern,
        t.track,
        edit,
        review.p.revision,
      );
      onApply(report);
    } catch (e) {
      setError(reason(e));
      setStage(null);
      confirm(null);
    }
  }
  const fields = { target: t, model, update };
  const scopeLabel =
    slotLabel(bank.slot) + (bank.name ? " · " + bank.name : "");
  const saveChoices = [
    { value: "apply", label: "Apply" },
    { value: "both", label: "Apply + store" },
    { value: "store", label: "Store only" },
  ] as const;
  return (
    <NativeDialog
      open
      id="transform-dialog"
      title="Transform"
      subtitle={scopeLabel + " · " + bank.ppq + " ticks per quarter"}
      widthClass="w-[1050px]"
      bodyClassName="p-0"
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {bank.canStore ? (
            <SegmentedControl<TransformEdit["action"]>
              ariaLabel="Apply or store"
              options={[...saveChoices]}
              value={operation}
              onChange={(n) => {
                setOperation(n);
                setError("");
              }}
            />
          ) : (
            <span className="max-w-[25rem] text-[11px] text-notator-text-muted">
              Temporary settings. Upgrade this song to 3.21 to store sets.
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button type="button" onClick={onClose} className={action}>
              Cancel
            </button>
            {multi && !review ? (
              <button
                type="button"
                className={action + " border-notator-cyan text-notator-cyan"}
                onClick={preview}
              >
                Preview range
              </button>
            ) : (
              <button
                type="button"
                disabled={!ready || (check && !accepted) || !!message}
                className={
                  action + " border-notator-accent text-notator-accent"
                }
                onClick={apply}
              >
                {storeOnly
                  ? "Store set " + index
                  : operation === "both"
                    ? "Apply and store"
                    : model.mode === 1
                      ? "Remove matches"
                      : model.mode === 2
                        ? "Apply TransCOPY"
                        : "Apply transform"}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="grid min-w-0 items-start gap-3 p-3 text-xs text-notator-text-muted md:grid-cols-[minmax(0,1.45fr)_minmax(17rem,1fr)]">
        <section className="min-w-0 space-y-3">
          <div className={panel + " space-y-2 p-3"}>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-32 flex-1 flex-col gap-1">
                Song set
                <select
                  aria-label="Song set"
                  className={control}
                  value={index}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    setDraft({ index: i, preset: bank.sets[i] });
                    setError("");
                    setTab("match");
                  }}
                >
                  {bank.sets.map((s, i) => (
                    <option key={i} value={i}>
                      {setTitle(s, i)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-32 flex-1 flex-col gap-1">
                Set name
                <CommitTextInput
                  ariaLabel="Set name"
                  maxLength={16}
                  className={"w-full " + control}
                  placeholder="Untitled"
                  value={preset.name}
                  onCommit={(name) => change({ ...preset, name })}
                />
              </label>
              <button
                type="button"
                className={action + " h-8"}
                title="Revert to this song’s saved set"
                onClick={() => {
                  change(bank.sets[index]);
                  setTab("match");
                }}
              >
                <RotateCcw size={13} />
                Revert
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl<Mode>
                ariaLabel="Transform mode"
                options={[
                  { value: "0", label: "Transform" },
                  { value: "1", label: "Delete" },
                  { value: "2", label: "TransCOPY" },
                ]}
                value={String(model.mode) as Mode}
                onChange={(v) => {
                  update({ mode: Number(v) });
                  if (v === "1") setTab("match");
                }}
              />
              <select
                value=""
                aria-label="Start from an example"
                className={control + " flex-auto"}
                onChange={(e) => {
                  if (e.target.value !== "") {
                    change(template(Number(e.target.value), t));
                    setTab("match");
                  }
                }}
              >
                <option value="" disabled>
                  Try an example…
                </option>
                {examples.map((label, i) => (
                  <option key={i} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {!storeOnly && (
            <ScopeFields
              pattern={Math.floor(bank.slot / 16) - 1}
              channel={bank.channel}
              value={scope}
              onChange={(s) => {
                setScope(s);
                setError("");
              }}
            />
          )}
          {model.mode !== 1 && (
            <SegmentedControl<"match" | "result">
              variant="bar"
              ariaLabel="Transform settings"
              value={tab}
              onChange={setTab}
              options={[
                { value: "match", label: "Match events" },
                { value: "result", label: "Processing & result" },
              ]}
            />
          )}
          {tab === "match" || model.mode === 1 ? (
            <MatchFields {...fields} />
          ) : (
            <>
              <OperationFields {...fields} />
              <ResultFields {...fields} />
            </>
          )}
        </section>
        <aside
          className={panel + " space-y-3 p-3 md:sticky md:top-0"}
          aria-label="Transform preview"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-notator-text">Preview</h3>
            {model.mode !== 1 &&
              !!model.process &&
              model.opRandom &&
              !storeOnly && (
                <button
                  type="button"
                  className={action}
                  onClick={() =>
                    setSeed((v) => (Math.imul(v, 1664525) + 1013904223) >>> 0)
                  }
                >
                  <Dices size={14} />
                  New variation
                </button>
              )}
          </div>
          {message ? (
            <div role="alert" className="space-y-2 text-notator-red">
              <p>{message}</p>
              <button type="button" className={action} onClick={reload}>
                Reload saved sets
              </button>
            </div>
          ) : review ? (
            <Results p={review.p} warnings={warnings} storeOnly={storeOnly} />
          ) : (
            <p>
              Choose Preview range to see each affected track. Any change to the
              rule requires a fresh preview.
            </p>
          )}
          {check && !message && (
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-notator-border bg-notator-bg p-2 text-notator-text">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={accepted}
                onChange={(e) => confirm(e.target.checked ? review : null)}
              />
              <span>
                {storeOnly
                  ? "Replace set " + index + " in this song."
                  : "I reviewed the changes" +
                    (review.p.stored ? " and replacing set " + index : "") +
                    "."}
              </span>
            </label>
          )}
          <p className="text-[11px] text-notator-text-dim">
            {operation === "apply"
              ? "Apply edits the music and leaves the stored set alone. "
              : storeOnly
                ? "Assign sets 1–10 to an input in MIDI Options → Thru. "
                : ""}
            Undo restores the full change together.
          </p>
        </aside>
      </div>
    </NativeDialog>
  );
}
