"use client";

import { useMemo, useState } from "react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { CommitNumberInput } from "@/components/ui/CommitInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { GroovePreview } from "./GroovePreview";
import { TimingMemoryPanel } from "./TimingMemoryPanel";
import { DynamicInputs } from "./DynamicInputs";
import { AttackTicks } from "./AttackTicks";
import { triggerDownload } from "@/lib/notator/download";
import {
  adaptiveIssues,
  gridChoices,
  grooveNames,
  quantizeModes,
  quantizeNames,
  timingPreviewCopy,
} from "@/lib/notator/timing";
import type {
  AdaptiveGrooveSet,
  SongData,
  TimingEdit,
  TimingScope,
  TimingPreview,
  UserGrooveEntry,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SongChange } from "@/lib/playback/engine";
import { watchTrackEdit } from "@/lib/playback/track-edit";

export interface AdaptiveAuditionControls {
  playing: boolean;
  positionLabel: string;
  cycleEnabled: boolean;
  canRecall: boolean;
  onStart: () => void;
  onCont: () => void;
  onStop: () => void;
  onToggleCycle: () => void;
  onRecall: () => void;
}

export type GrooveDesignTab = "quantize" | "preset" | "user" | "adaptive";
interface GrooveDesignDialogProps {
  open: boolean;
  filename?: string;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  initialTab?: GrooveDesignTab;
  initialMode?: number;
  initialIndex?: number;
  initialScope?: TimingScope;
  audition?: AdaptiveAuditionControls;
  onApplied?: (cmd: TimingEdit) => void;
  tempo?: number;
  onQuantizeMode?: (mode: number) => void;
  onDocumentMutated: (change?: SongChange) => void;
  onClose: () => void;
}
const field =
  "h-8 w-full min-w-0 rounded border border-notator-border bg-notator-bg px-2 text-xs text-notator-text";
const label = "flex min-w-0 flex-col gap-1 text-[11px] text-notator-text-muted";
const action = "notator-btn rounded px-3 py-1 text-xs disabled:opacity-50";
const chip =
  "rounded-md border border-notator-border bg-notator-bg px-2 py-1.5 text-xs hover:border-notator-border-bright aria-pressed:border-notator-cyan aria-pressed:bg-notator-cyan/10 aria-pressed:text-notator-cyan";
function Numeric({
  name,
  value,
  min = 0,
  max,
  onChange,
}: {
  name: string;
  value: number;
  min?: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <label className={label}>
      {name}
      <CommitNumberInput
        value={value}
        min={min}
        max={max}
        className="h-8 w-full min-w-0 text-xs"
        onCommit={onChange}
      />
    </label>
  );
}

type Column = "cand" | "len" | "weight" | "minHits" | "range" | "outQuant";
function AdaptiveSlots({
  set,
  users,
  update,
}: {
  set: AdaptiveGrooveSet;
  users: UserGrooveEntry[];
  update: (patch: Partial<AdaptiveGrooveSet>) => void;
}) {
  const grid = gridChoices(users, false),
    output = gridChoices(users, true);
  const lengths = quantizeNames
    .slice(0, 5)
    .map((name, value) => ({ value, label: name }));
  function patch(col: Column, row: number, next: number) {
    update({ [col]: set[col].map((v, i) => (row === i ? next : v)) });
  }
  function choice(
    row: number,
    col: Column,
    name: string,
    items: { value: number; label: string }[],
  ) {
    const value = set[col][row];
    return (
      <select
        className={field}
        aria-label={name + " for slot " + (row + 1)}
        value={value}
        onChange={(e) => patch(col, row, Number(e.target.value))}
      >
        {!items.some((x) => x.value === value) && (
          <option value={value} disabled>
            Unknown ({value})
          </option>
        )}
        {items.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    );
  }
  function number(row: number, col: Column, name: string, max: number) {
    return (
      <CommitNumberInput
        ariaLabel={name + " for slot " + (row + 1)}
        value={set[col][row]}
        min={0}
        max={max}
        className="h-8 w-full min-w-0 text-xs"
        onCommit={(v) => patch(col, row, v)}
      />
    );
  }
  return (
    <>
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_2fr]">
        <label className={label}>
          Set name
          <input
            className={field}
            maxLength={8}
            value={set.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <Numeric
          name="Repeat bonus"
          value={set.bonus}
          max={30}
          onChange={(bonus) => update({ bonus })}
        />
        <label className="col-span-2 flex min-h-8 items-center gap-2 sm:col-auto">
          <input
            type="checkbox"
            checked={!!set.flag}
            onChange={(e) => update({ flag: e.target.checked ? 1 : 0 })}
          />
          Apply trial grid before output grid
        </label>
      </div>
      <div className="overflow-auto rounded-lg border border-notator-border">
        <table className="w-full min-w-[632px] table-fixed text-left text-[11px] tabular-nums">
          <thead className="bg-notator-surface text-notator-text-muted">
            <tr>
              {[
                "Slot",
                "Trial grid",
                "Segment",
                "Weight",
                "Min hits",
                "Range",
                "Output grid",
              ].map((h, i) => (
                <th
                  key={h}
                  scope="col"
                  className="p-1.5"
                  style={{
                    width: ["6%", "23%", "13%", "11%", "11%", "11%", "25%"][i],
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {set.cand.map((c, i) => (
              <tr key={i} className="border-t border-notator-border [&_td]:p-1">
                <th
                  scope="row"
                  className={
                    c === 10
                      ? "p-2 text-notator-text-dim"
                      : "p-2 text-notator-cyan"
                  }
                >
                  {i + 1}
                </th>
                <td>{choice(i, "cand", "Trial grid", grid)}</td>
                <td>{choice(i, "len", "Segment length", lengths)}</td>
                <td>{number(i, "weight", "Weight", 12)}</td>
                <td>{number(i, "minHits", "Minimum hits", 127)}</td>
                <td>{number(i, "range", "Range", 127)}</td>
                <td>{choice(i, "outQuant", "Output grid", output)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-notator-text-muted">
        Higher weights favor a slot. Minimum hits discourages sparse matches.
        “As tested” keeps the winning trial grid. User templates use the
        definitions saved in this song.
      </p>
    </>
  );
}

function GroupSummary({
  group,
}: {
  group: NonNullable<TimingPreview["group"]>;
}) {
  const total = group.targets.reduce((sum, t) => sum + t.changes, 0);
  return (
    <div className="space-y-1.5 rounded-md border border-notator-border bg-notator-surface/50 p-2.5">
      <details>
        <summary className="cursor-pointer font-semibold text-notator-text">
          {group.targets.length}{" "}
          {group.targets.length === 1 ? "track" : "tracks"} ·{" "}
          {total.toLocaleString()} {total === 1 ? "event moves" : "events move"}
        </summary>
        <ul className="mt-2 grid max-h-36 gap-x-4 overflow-y-auto sm:grid-cols-2">
          {group.targets.map((t) => (
            <li
              key={t.slot}
              className="flex items-center gap-2 border-t border-notator-border/50 py-1 text-[11px]"
            >
              <span className="shrink-0 tabular-nums text-notator-text-muted">
                P{(t.slot >> 4) - 1} T{1 + (t.slot & 15)}
              </span>
              <span className="truncate">
                {t.name || "Unnamed"}
                {t.linked ? " · linked" : ""}
                {t.muted ? " · muted" : ""}
              </span>
              <span className="ml-auto tabular-nums">{t.changes}</span>
            </li>
          ))}
        </ul>
      </details>
      {group.emptyDefault && (
        <p className="text-notator-amber">
          Also updates the shared default for future recordings on empty tracks.
        </p>
      )}
      {group.damaged > 0 && (
        <p className="text-notator-amber">
          Skipped {group.damaged} unreadable{" "}
          {group.damaged === 1 ? "track" : "tracks"}.
        </p>
      )}
      <p className="text-notator-text-muted">
        The timing preview shows the selected track. Undo restores the entire
        group in this session.
      </p>
    </div>
  );
}

export function GrooveDesignDialog({
  open,
  filename = "SONG",
  doc,
  song,
  patternIndex,
  selectedTrack,
  initialTab = "user",
  initialMode = 1,
  initialIndex,
  initialScope = "track",
  audition,
  onApplied,
  tempo,
  onQuantizeMode,
  onDocumentMutated,
  onClose,
}: GrooveDesignDialogProps) {
  const target = song.patterns
    .find((p) => p.index === patternIndex)
    ?.tracks.find((t) => t.trackIndex === selectedTrack);
  const [tab, setTab] = useState<GrooveDesignTab>(initialTab);
  const [scope, setScope] = useState<TimingScope>(initialScope);
  const [status, setStatus] = useState("");
  const [issue, setIssue] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [mode, setMode] = useState(initialMode);
  const [grid, setGrid] = useState(() =>
    initialTab === "quantize" && initialIndex != null
      ? initialIndex
      : target && target.params.quantize < 10
        ? target.params.quantize
        : 4,
  );
  const [range, setRange] = useState(() => doc.songFlags().captureRange);
  const [strength, setStrength] = useState(() =>
    Math.max(0, 100 - doc.songFlags().captureWeak),
  );
  const [amount, setAmount] = useState(12);
  const [seed, setSeed] = useState(0x12345678);
  const current = target?.params.groove ?? 0;
  const [preset, setPreset] = useState(() =>
    initialTab === "preset" && initialIndex != null
      ? initialIndex
      : current >= 238
        ? current - 256
        : -3,
  );
  const [users, setUsers] = useState(() => doc.userGrooves());
  const [userIndex, setUserIndex] = useState(() =>
    initialTab === "user" && initialIndex != null
      ? initialIndex - 1
      : current >= 1 && current <= 16
        ? current - 1
        : 0,
  );
  const [transfer, setTransfer] = useState<"timing" | "dynamic">("timing");
  const inputBase = `${filename.replace(/\.(son|bon)$/i, "")}-possible-input-P${patternIndex}-T${selectedTrack + 1}-User${userIndex + 1}`;
  const [sets, setSets] = useState(() => doc.adaptiveGrooveSets() ?? []);
  const [setIndex, setSetIndex] = useState(() =>
    initialTab === "adaptive" && initialIndex != null
      ? initialIndex - 11
      : target && target.params.quantize >= 11 && target.params.quantize <= 18
        ? target.params.quantize - 11
        : 0,
  );
  const ppq = song.fileTickScale * 192;
  const active = users[userIndex];
  const risk =
    tab === "user" && active ? doc.grooveTemplateRisk(active) : undefined;
  const group = sets[setIndex];
  const pattern = song.patterns.find((p) => p.index === active?.pattern);
  const description = `P${patternIndex} · T${selectedTrack + 1}${target?.name ? " · " + target.name : ""}`;
  function updateUser(patch: Partial<UserGrooveEntry>) {
    setIssue("");
    setStatus("");
    setUsers(users.map((u, i) => (i === userIndex ? { ...u, ...patch } : u)));
  }

  function downloadTemplateCopy() {
    setIssue("");
    setStatus("");
    try {
      const bytes = doc.cleanGrooveCopy(userIndex, active);
      const base = filename.replace(/\.(son|bon)$/i, "");
      triggerDownload(bytes, `${base}-groove${userIndex + 1}.SON`);
      setStatus("Downloaded a separate song. The open song is unchanged.");
    } catch (err) {
      setIssue(
        err instanceof Error ? err.message : "Could not export the template.",
      );
    }
  }
  const cmd = useMemo<TimingEdit | null>(() => {
    if (tab === "adaptive")
      return group
        ? { kind: "adaptive", index: setIndex + 11, set: group }
        : null;
    if (tab === "user")
      return active
        ? {
            kind: transfer === "timing" ? "groove" : "dynamic",
            index: userIndex + 1,
            template: active,
          }
        : null;
    if (tab === "preset") return { kind: "groove", index: preset };
    if (mode === 6) return { kind: "humanize", amount, seed };
    return { kind: "quantize", mode, index: grid, range, strength };
  }, [
    tab,
    group,
    setIndex,
    active,
    userIndex,
    transfer,
    preset,
    mode,
    grid,
    range,
    strength,
    amount,
    seed,
  ]);

  const groupAllowed =
    cmd?.kind === "quantize" ||
    cmd?.kind === "adaptive" ||
    cmd?.kind === "groove";
  const destination = groupAllowed ? scope : "track";

  // The selected pattern may advance while the dialog stays open. The parent
  // pins the physical target. A new document or a local save refreshes the preview.
  const { preview, warning, saved } = useMemo(() => {
    const saved = doc.userGrooves();
    if (!target)
      return {
        saved,
        warning: "Choose an occupied track to preview or apply changes.",
      };
    if (!cmd)
      return {
        saved,
        warning:
          "No Adaptive sets are available. Use File → Upgrade to 3.21 Format.",
      };
    if (cmd.kind === "adaptive") {
      const issue = adaptiveIssues(cmd.set, saved, ppq);
      if (issue) return { saved, warning: issue };
    }
    try {
      const preview =
        destination === "track"
          ? doc.timingEdit(patternIndex, selectedTrack, cmd)
          : doc.patternTiming(patternIndex, selectedTrack, destination, cmd);
      const tick = preview.adaptive?.irregularFileTick;
      return {
        saved,
        preview,
        warning:
          tick != null
            ? `Irregular Qua-Slots at file tick ${tick}. Change segment lengths or output grids to finish the track.`
            : "",
      };
    } catch (err) {
      return {
        saved,
        warning:
          err instanceof Error
            ? err.message
            : "Could not preview this setting.",
      };
    }
  }, [cmd, doc, patternIndex, selectedTrack, ppq, target, destination]);

  function reviewOffsets(nextMode: number) {
    if (tab !== "quantize" || grid !== 10 || mode === 6) setScope("track");
    setTab("quantize");
    setMode(nextMode);
    setGrid(10);
    setStatus("");
    setIssue("");
  }

  function downloadInputs() {
    if (!preview || cmd?.kind !== "dynamic") return;
    setIssue("");
    setStatus("");
    try {
      const bytes = doc.dynamicInputCopy(
        patternIndex,
        selectedTrack,
        cmd,
        preview.revision,
      );
      triggerDownload(bytes, inputBase + ".SON");
      setStatus("Downloaded a possible input. The open song is unchanged.");
    } catch (err) {
      setIssue(
        err instanceof Error ? err.message : "Could not verify the copy.",
      );
    }
  }

  async function downloadOff() {
    if (
      !preview ||
      cmd?.kind !== "quantize" ||
      cmd.index !== 10 ||
      destination !== "track"
    )
      return;
    setIssue("");
    setStatus("");
    setDownloading(true);
    try {
      const bytes = await timingPreviewCopy(
        doc,
        patternIndex,
        selectedTrack,
        cmd,
        preview.revision,
      );
      const base = filename.replace(/\.(son|bon)$/i, "");
      triggerDownload(
        bytes,
        `${base}-off-P${patternIndex}-T${selectedTrack + 1}-M${mode}.SON`,
      );
      setStatus("Downloaded the preview. Your open song is unchanged.");
    } catch (err) {
      setIssue(
        err instanceof Error ? err.message : "Could not download this preview.",
      );
    } finally {
      setDownloading(false);
    }
  }

  function saveDefinition() {
    setIssue("");
    try {
      const ok =
        tab === "user"
          ? doc.setUserGroove(userIndex, active)
          : doc.setAdaptiveGrooveSet(setIndex, group);
      if (!ok) throw Error("Could not save this definition.");
      onDocumentMutated("notation");
      setStatus(
        tab === "user"
          ? `Saved User ${userIndex + 1}.`
          : `Saved Adaptive ${setIndex + 1}.`,
      );
    } catch (err) {
      setIssue(
        err instanceof Error ? err.message : "Could not save this definition.",
      );
    }
  }

  function apply() {
    if (!preview || !cmd || warning) return;
    try {
      let change: SongChange;
      if (destination === "track") {
        const detect = watchTrackEdit(doc, patternIndex, selectedTrack);
        doc.timingEdit(patternIndex, selectedTrack, cmd, preview.revision);
        change = detect();
      } else {
        const report = doc.patternTiming(
          patternIndex,
          selectedTrack,
          destination,
          cmd,
          preview.revision,
        );
        change = report.group?.noteSlots
          ? { notes: report.group.noteSlots }
          : "music";
      }
      if (cmd.kind === "quantize") onQuantizeMode?.(cmd.mode);
      onApplied?.(cmd);
      onDocumentMutated(change);
      onClose();
    } catch (err) {
      setIssue(
        err instanceof Error
          ? err.message
          : "Could not apply this timing change.",
      );
    }
  }
  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Groove Design"
      subtitle={description}
      widthClass="w-[808px]"
      id="groove-design-dialog"
      footer={
        <>
          <span className="mr-auto text-xs text-notator-cyan" role="status">
            {status}
          </span>
          <button type="button" className={action} onClick={onClose}>
            Close
          </button>
          {((tab === "user" && active) || (tab === "adaptive" && group)) && (
            <button
              type="button"
              className={action}
              onClick={saveDefinition}
              id={
                tab === "user"
                  ? "btn-save-user-groove"
                  : "btn-save-adaptive-set"
              }
            >
              {tab === "user" ? "Save template" : "Save set"}
            </button>
          )}
          <button
            type="button"
            className="rounded bg-notator-accent px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            id={
              tab === "adaptive"
                ? "btn-apply-adaptive-track"
                : "btn-apply-timing"
            }
            disabled={!preview || !!warning}
            onClick={apply}
          >
            {preview?.group
              ? tab === "user" || tab === "adaptive"
                ? "Save & apply to group"
                : "Apply to group"
              : tab === "user" || tab === "adaptive"
                ? "Save & apply"
                : "Apply to track"}
          </button>
        </>
      }
    >
      <div
        className="space-y-3 text-xs"
        onChange={() => {
          setStatus("");
          setIssue("");
        }}
      >
        <SegmentedControl<GrooveDesignTab>
          ariaLabel="Groove Design sections"
          value={tab}
          onChange={(v) => {
            setTab(v);
            setStatus("");
            setIssue("");
          }}
          options={[
            { value: "quantize", label: "Quantize" },
            { value: "preset", label: "Presets" },
            { value: "user", label: "User grooves", id: "tab-groove-user" },
            { value: "adaptive", label: "Adaptive", id: "tab-groove-adaptive" },
          ]}
        />
        {groupAllowed && (
          <label className="flex flex-wrap items-center gap-2">
            Apply to
            <select
              aria-label="Apply timing to"
              className={field + " max-w-[315px]"}
              value={scope}
              onChange={(e) => setScope(e.target.value as TimingScope)}
            >
              <option value="track">Selected track</option>
              <option value="pattern">Pattern {patternIndex} · Shift</option>
              <option value="channel">
                Same port and channel in pattern · Alt
              </option>
              <option value="song">
                Same port and channel in song · Shift+Alt
              </option>
            </select>
            {destination !== "track" && (
              <span className="text-[11px] text-notator-text-muted">
                {destination === "song"
                  ? "Patterns 1–99"
                  : "One bank of 16 tracks"}{" "}
                · includes muted tracks
              </span>
            )}
          </label>
        )}
        {preview?.group && <GroupSummary group={preview.group} />}
        {tab === "quantize" && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className={label}>
                Mode
                <select
                  className={field}
                  value={mode}
                  onChange={(e) => setMode(Number(e.target.value))}
                >
                  {[...quantizeModes, "Humanize"].map((name, i) => (
                    <option key={name} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {mode === 6 ? (
                <>
                  <Numeric
                    name="Amount in ticks"
                    value={amount}
                    min={1}
                    max={100}
                    onChange={setAmount}
                  />
                  <button
                    className={action + " self-end"}
                    onClick={() =>
                      setSeed(Math.floor(Math.random() * 0xffffffff) || 1)
                    }
                    type="button"
                  >
                    New variation
                  </button>
                </>
              ) : (
                <label className={label}>
                  Grid
                  <select
                    className={field}
                    value={grid}
                    onChange={(e) => setGrid(Number(e.target.value))}
                  >
                    {[...quantizeNames, "Off"].map((name, i) => (
                      <option key={name} value={i}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {mode === 2 && grid !== 10 && (
                <>
                  <Numeric
                    name="Range in ticks"
                    value={range}
                    max={255}
                    onChange={setRange}
                  />
                  <Numeric
                    name="Strength (%)"
                    value={strength}
                    max={100}
                    onChange={setStrength}
                  />
                </>
              )}
            </div>
            {(grid !== 10 || mode === 6) && (
              <p className="text-notator-text-muted">
                {
                  [
                    "Move each attack to the closest grid line and keep the note length.",
                    "Carry part of each shift into the next note to preserve the feel of the phrase.",
                    "Only move notes inside the capture range. Strength sets how far they move.",
                    "Quantize attacks and releases separately.",
                    "Move attacks while leaving the releases in place where possible.",
                    "Quantize every event, including controllers. The rhythm preview shows note attacks.",
                    "Shift each note by up to half the amount. Apply keeps this exact variation.",
                  ][mode]
                }
              </p>
            )}
          </>
        )}
        {tab === "preset" && (
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
            {grooveNames.map((name, i) => (
              <button
                type="button"
                className={chip}
                aria-pressed={preset === -i - 1}
                key={name}
                onClick={() => setPreset(-i - 1)}
              >
                {name}
              </button>
            ))}
            <button
              type="button"
              className={chip}
              aria-pressed={preset === 0}
              onClick={() => setPreset(0)}
            >
              Off
            </button>
          </div>
        )}
        {tab === "user" && active && (
          <>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
              {users.map((u, i) => (
                <button
                  key={i}
                  type="button"
                  className={chip}
                  aria-pressed={i === userIndex}
                  onClick={() => {
                    setUserIndex(i);
                    setStatus("");
                    setIssue("");
                  }}
                >
                  User {i + 1}
                  <span className="block text-[10px] text-notator-text-muted">
                    {u.pattern ? `P${u.pattern} T${u.track + 1}` : "Empty"}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl<"timing" | "dynamic">
                value={transfer}
                onChange={setTransfer}
                ariaLabel="Template operation"
                options={[
                  { value: "timing", label: "Timing" },
                  { value: "dynamic", label: "Dynamics" },
                ]}
              />
              <button
                type="button"
                className={action}
                id="btn-groove-use-active-track"
                disabled={
                  !target || patternIndex < 1 || !!target.params.ghostOf
                }
                onClick={() =>
                  updateUser({
                    pattern: patternIndex,
                    track: selectedTrack,
                    range: active.range || 48,
                    strength: active.strength || 100,
                    dynamic: active.dynamic || 8,
                  })
                }
              >
                Use active track as template
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1.5fr_1.5fr_1fr_1fr_1fr]">
              <label className={label}>
                Source pattern
                <select
                  className={field}
                  value={active.pattern}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    const first = song.patterns
                      .find((p) => p.index === next)
                      ?.tracks.find((t) => !t.params.ghostOf);
                    updateUser({
                      pattern: next,
                      track: first?.trackIndex ?? 0,
                    });
                  }}
                >
                  <option value={0}>Unassigned</option>
                  {song.patterns
                    .filter((p) => p.index > 0)
                    .map((p) => (
                      <option key={p.index} value={p.index}>
                        P{p.index} · {p.name || p.tracks[0]?.name || "Empty"}
                      </option>
                    ))}
                </select>
              </label>
              <label className={label}>
                Source track
                <select
                  className={field}
                  disabled={!active.pattern}
                  value={active.track}
                  onChange={(e) =>
                    updateUser({ track: Number(e.target.value) })
                  }
                >
                  {Array.from({ length: 16 }, (_, i) => {
                    const t = pattern?.tracks.find((t) => t.trackIndex === i);
                    return (
                      <option key={i} value={i}>
                        T{i + 1} · {t ? t.name || "Untitled" : "Empty"}
                      </option>
                    );
                  })}
                </select>
              </label>
              <Numeric
                name="Range (ticks)"
                value={active.range}
                min={-128}
                max={127}
                onChange={(range) => updateUser({ range })}
              />
              <Numeric
                name="Strength (%)"
                value={active.strength}
                max={100}
                onChange={(strength) => updateUser({ strength })}
              />
              <Numeric
                name="Dynamic (0–15)"
                value={active.dynamic}
                max={15}
                onChange={(dynamic) => updateUser({ dynamic })}
              />
            </div>
            <p className="text-notator-text-muted">
              {transfer === "timing"
                ? "Move attacks toward notes in the source track. A looped template repeats its pattern."
                : "Copy accents from the source track. A value of 15 transfers the full velocity."}{" "}
              Save the template to use it on another track.
            </p>
            {risk && (
              <section
                aria-label="Atari template check"
                className="space-y-2 rounded-lg border border-notator-amber/50 bg-notator-amber/5 p-3 leading-relaxed text-notator-text"
              >
                <p role="status">
                  <strong className="text-notator-amber">
                    {risk.mayStall
                      ? "3.21 may stall on this template."
                      : "3.21 can repeat too early."}
                  </strong>{" "}
                  {risk.extensions
                    ? `An annotation at file tick ${risk.firstTick} can look like a loop marker.`
                    : `A loop ends at file tick ${risk.firstTick}, at or before bar one.`}{" "}
                  The web player skips loops that cannot advance.
                </p>
                {risk.freePattern ? (
                  <>
                    <p>
                      In the download, User {userIndex + 1} uses a new muted
                      track at P{risk.freePattern} T1 with {risk.notes}{" "}
                      {risk.notes === 1 ? "note" : "notes"}
                      {risk.loopTicks
                        ? ` and a ${risk.loopTicks}-tick loop`
                        : " and no loop"}
                      . Your score and performance stay on the source track.
                      This leaves your open song unchanged.
                    </p>
                    <button
                      type="button"
                      className={action}
                      onClick={downloadTemplateCopy}
                      id="btn-groove-clean-copy"
                    >
                      Download clean .SON copy
                    </button>
                  </>
                ) : (
                  <p>
                    No empty pattern is available for a separate template.
                    Choose another source before using this groove on the Atari.
                  </p>
                )}
              </section>
            )}
          </>
        )}
        {tab === "adaptive" && group && (
          <>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {sets.map((s, i) => (
                <button
                  type="button"
                  key={i}
                  className={chip}
                  aria-pressed={i === setIndex}
                  onClick={() => {
                    setSetIndex(i);
                    setStatus("");
                    setIssue("");
                  }}
                >
                  {i + 1} · {s.name || "Untitled"}
                </button>
              ))}
            </div>
            <AdaptiveSlots
              key={setIndex}
              set={group}
              users={saved}
              update={(patch) =>
                setSets(
                  sets.map((s, i) => (i === setIndex ? { ...s, ...patch } : s)),
                )
              }
            />
            {audition && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-notator-border bg-notator-surface/60 px-3 py-2 text-xs"
                aria-label="Adaptive Groove live audition"
              >
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-notator-text-muted">
                    Position
                  </span>
                  <output className="notator-lcd rounded px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-notator-cyan">
                    {audition.positionLabel}
                  </output>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!audition.canRecall}
                    onClick={() => {
                      audition.onRecall();
                      setStatus("Recalled previous track state via Undo.");
                    }}
                    className={action}
                    title="Recall original track timing via Notator Undo"
                  >
                    Recall
                  </button>
                  <button
                    type="button"
                    aria-pressed={audition.cycleEnabled}
                    onClick={audition.onToggleCycle}
                    className={`${action} aria-pressed:border-notator-green aria-pressed:bg-notator-green/15 aria-pressed:text-notator-green`}
                  >
                    Cycle
                  </button>
                  <button
                    type="button"
                    onClick={audition.playing ? audition.onStop : audition.onCont}
                    className={`${action} border-notator-cyan text-notator-cyan`}
                  >
                    {audition.playing ? "Stop" : "Continue"}
                  </button>
                  <button
                    type="button"
                    onClick={audition.onStart}
                    className={action}
                  >
                    Start
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {cmd?.kind === "dynamic" && preview && !warning && (
          <DynamicInputs
            key={userIndex}
            preview={preview}
            template={active}
            index={userIndex + 1}
            base={inputBase}
            onDownload={downloadInputs}
          />
        )}
        {preview?.memory && !warning && (
          <TimingMemoryPanel
            memory={preview.memory}
            mode={mode}
            group={destination !== "track"}
            onReview={reviewOffsets}
            onDownload={destination === "track" ? downloadOff : undefined}
            busy={downloading}
          />
        )}
        {preview?.memory?.gridReplay && !!preview.memory.attackTicks?.length && !warning && (
          <AttackTicks
            before={preview.before}
            ticks={preview.memory.attackTicks}
            ppq={ppq}
            grid={preview.memory.gridReplay.index}
            mode={mode}
            filename={`${filename.replace(/\.(son|bon)$/i, "")}-attack-ticks-P${patternIndex}-T${selectedTrack + 1}`}
          />
        )}
        {preview && (
          <GroovePreview preview={preview} bpm={tempo ?? song.tempo} />
        )}
        {(issue || warning) && (
          <p
            role="alert"
            className="rounded-md border border-notator-amber/40 bg-notator-amber/10 p-2 text-notator-amber"
          >
            {issue || warning}
          </p>
        )}
      </div>
    </NativeDialog>
  );
}
