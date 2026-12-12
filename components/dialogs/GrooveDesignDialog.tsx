"use client";

import { useEffect, useState } from "react";
import type {
  AdaptiveGrooveSet,
  SongData,
  UserGrooveEntry,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

export type GrooveDesignTab = "user" | "adaptive";

interface GrooveDesignDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  initialTab?: GrooveDesignTab;
  onDocumentMutated: () => void;
  onClose: () => void;
}

const QUANT_LABELS: [number, string][] = [
  [10, "Unused / Off"],
  [0, "1/4 (192)"],
  [1, "1/6 (128)"],
  [2, "1/8 (96)"],
  [3, "1/12 (64)"],
  [4, "1/16 (48)"],
  [5, "1/24 (32)"],
  [6, "1/32 (24)"],
  [7, "1/48 (16)"],
  [8, "1/64 (12)"],
  [9, "1/96 (8)"],
  [-1, "16 A"],
  [-2, "16 B"],
  [-3, "16 C"],
  [-4, "16 D"],
  [-5, "16 E"],
  [-6, "16 F"],
  [-7, "8 A"],
  [-8, "8 B"],
  [-9, "8 C"],
  [-10, "8 D"],
  [-11, "8 E"],
  [-12, "8 F"],
  [-13, "8-12"],
  [-14, "1216"],
  [-15, "five"],
  [-16, "sept"],
  [-17, "nine"],
  [-18, "Free"],
];

const SEG_LEN_LABELS = ["1/4", "1/6", "1/8", "1/12", "1/16"];

export function GrooveDesignDialog({
  open,
  doc,
  patternIndex,
  selectedTrack,
  initialTab = "user",
  onDocumentMutated,
  onClose,
}: GrooveDesignDialogProps) {
  const [tab, setTab] = useState<GrooveDesignTab>(initialTab);
  const [status, setStatus] = useState<string | null>(null);

  const [userGrooves, setUserGrooves] = useState<UserGrooveEntry[]>([]);
  const [selectedUserIdx, setSelectedUserIdx] = useState(0);

  const [adaptiveSets, setAdaptiveSets] = useState<AdaptiveGrooveSet[] | null>(
    null,
  );
  const [selectedAdaptIdx, setSelectedAdaptIdx] = useState(0);

  const reload = () => {
    try {
      setUserGrooves(doc.userGrooves());
    } catch {
      setUserGrooves([]);
    }
    try {
      setAdaptiveSets(doc.adaptiveGrooveSets());
    } catch {
      setAdaptiveSets(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setStatus(null);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  const activeUser = userGrooves[selectedUserIdx] ?? null;
  const activeAdapt = adaptiveSets?.[selectedAdaptIdx] ?? null;

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Groove Design & Adaptive Grooves"
      subtitle={`Header 0x330..0x36F · Slot 7 +0x2868 · P${patternIndex} T${selectedTrack + 1}`}
      widthClass="w-[740px]"
      id="groove-design-dialog"
      footer={
        <>
          {status && (
            <span className="mr-auto truncate text-[10px] text-notator-cyan">
              {status}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl
          ariaLabel="Groove Design sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: "user", label: "User Grooves (1–16)", id: "tab-groove-user" },
            {
              value: "adaptive",
              label: "Adaptive Sets (1–8)",
              id: "tab-groove-adaptive",
            },
          ]}
        />

        {/* ── Tab 1: 16 User Grooves (Header 0x330..0x36F) ── */}
        {tab === "user" && (
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-1 sm:grid-cols-8">
              {userGrooves.map((g, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedUserIdx(i)}
                  className={`rounded border px-1.5 py-1 text-center text-[10px] font-bold ${
                    selectedUserIdx === i
                      ? "border-notator-accent bg-notator-accent text-white"
                      : g.pattern > 0
                        ? "border-notator-cyan/50 bg-notator-cyan/10 text-notator-cyan"
                        : "border-notator-border bg-notator-bg text-notator-text-dim"
                  }`}
                >
                  UG {i + 1}
                </button>
              ))}
            </div>

            {activeUser && (
              <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase text-notator-cyan">
                    User Groove {selectedUserIdx + 1} Template Source
                  </span>
                  <button
                    type="button"
                    id="btn-groove-use-active-track"
                    onClick={() => {
                      const next = [...userGrooves];
                      next[selectedUserIdx] = {
                        ...activeUser,
                        pattern: patternIndex,
                        track: selectedTrack & 0x0f,
                        strength: activeUser.strength || 100,
                        range: activeUser.range || 48,
                      };
                      setUserGrooves(next);
                      doc.setUserGroove(selectedUserIdx, next[selectedUserIdx]);
                      onDocumentMutated();
                      setStatus(
                        `Captured P${patternIndex} T${selectedTrack + 1} as User Groove ${selectedUserIdx + 1} template.`,
                      );
                    }}
                    className="notator-btn rounded border-notator-cyan/70 bg-notator-cyan/15 px-2.5 py-0.5 text-[10px] text-notator-cyan"
                  >
                    Capture Active Track (P{patternIndex} T{selectedTrack + 1})
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Source Pattern (0–99)
                    <input
                      type="number"
                      min={0}
                      max={99}
                      value={activeUser.pattern}
                      onChange={(e) => {
                        const next = [...userGrooves];
                        next[selectedUserIdx] = {
                          ...activeUser,
                          pattern: Math.max(0, Math.min(99, Number(e.target.value))),
                        };
                        setUserGrooves(next);
                      }}
                      className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Source Track (1–16)
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={activeUser.track + 1}
                      onChange={(e) => {
                        const next = [...userGrooves];
                        next[selectedUserIdx] = {
                          ...activeUser,
                          track: Math.max(0, Math.min(15, Number(e.target.value) - 1)),
                        };
                        setUserGrooves(next);
                      }}
                      className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Strength (0–100%)
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={activeUser.strength}
                      aria-label="User groove strength percent"
                      aria-valuetext={`${activeUser.strength}%`}
                      onChange={(e) => {
                        const next = [...userGrooves];
                        next[selectedUserIdx] = {
                          ...activeUser,
                          strength: Number(e.target.value),
                        };
                        setUserGrooves(next);
                      }}
                      className="mt-1 accent-notator-accent"
                    />
                    <span className="text-right text-[9px] font-bold tabular-nums text-notator-text">
                      {activeUser.strength}%
                    </span>
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Range (-128..127)
                    <input
                      type="number"
                      min={-128}
                      max={127}
                      value={activeUser.range}
                      onChange={(e) => {
                        const next = [...userGrooves];
                        next[selectedUserIdx] = {
                          ...activeUser,
                          range: Math.max(-128, Math.min(127, Number(e.target.value))),
                        };
                        setUserGrooves(next);
                      }}
                      className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Dynamic (0–15)
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={activeUser.dynamic}
                      onChange={(e) => {
                        const next = [...userGrooves];
                        next[selectedUserIdx] = {
                          ...activeUser,
                          dynamic: Math.max(0, Math.min(15, Number(e.target.value))),
                        };
                        setUserGrooves(next);
                      }}
                      className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    id="btn-save-user-groove"
                    onClick={() => {
                      doc.setUserGroove(selectedUserIdx, activeUser);
                      onDocumentMutated();
                      setStatus(`Saved User Groove ${selectedUserIdx + 1} to song header.`);
                    }}
                    className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                  >
                    Save User Groove
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      doc.setUserGroove(selectedUserIdx, activeUser);
                      doc.grooveTrack(
                        patternIndex,
                        selectedTrack,
                        selectedUserIdx + 1,
                      );
                      onDocumentMutated();
                      setStatus(
                        `Applied User Groove ${selectedUserIdx + 1} timing to P${patternIndex} T${selectedTrack + 1}.`,
                      );
                    }}
                    className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px]"
                  >
                    Apply Timing to Track
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      doc.setUserGroove(selectedUserIdx, activeUser);
                      const changed = doc.dynamicTrack(
                        patternIndex,
                        selectedTrack,
                        selectedUserIdx + 1,
                      );
                      onDocumentMutated();
                      setStatus(
                        changed >= 0
                          ? `Applied Groove Dynamic (${changed} note velocities updated).`
                          : "Dynamic transfer requires a valid source track pattern.",
                      );
                    }}
                    className="notator-btn rounded border-notator-amber/60 bg-notator-amber/10 px-3 py-1 text-[10px] text-notator-amber"
                  >
                    Apply Velocity Dynamic
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Tab 2: 8 Adaptive Groove Sets (Slot 7 +0x2868) ── */}
        {tab === "adaptive" && (
          <div className="space-y-3">
            {!adaptiveSets || !activeAdapt ? (
              <div className="rounded border border-notator-border p-4 text-center text-notator-text-dim">
                Slot 7 Adaptive Groove sets are not present in this song (run File → Upgrade to 3.21 Format).
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-notator-border bg-notator-surface p-2">
                  <div className="flex flex-wrap gap-1">
                    {adaptiveSets.map((s, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setSelectedAdaptIdx(i)}
                        className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                          selectedAdaptIdx === i
                            ? "border-notator-accent bg-notator-accent text-white"
                            : "border-notator-border bg-notator-bg text-notator-text-dim"
                        }`}
                      >
                        AG{i + 1}: {s.name || `Set ${i + 1}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5 text-[10px]">
                      <span className="text-notator-text-dim">Name</span>
                      <input
                        type="text"
                        maxLength={8}
                        value={activeAdapt.name}
                        onChange={(e) => {
                          const next = structuredClone(adaptiveSets);
                          next[selectedAdaptIdx].name = e.target.value;
                          setAdaptiveSets(next);
                        }}
                        className="w-24 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 font-mono text-[10px]"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[10px]">
                      <span className="text-notator-text-dim">Same-Slot Bonus</span>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={activeAdapt.bonus}
                        onChange={(e) => {
                          const next = structuredClone(adaptiveSets);
                          next[selectedAdaptIdx].bonus = Number(e.target.value);
                          setAdaptiveSets(next);
                        }}
                        className="w-12 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[10px]">
                      <input
                        type="checkbox"
                        checked={activeAdapt.flag !== 0}
                        onChange={(e) => {
                          const next = structuredClone(adaptiveSets);
                          next[selectedAdaptIdx].flag = e.target.checked ? 1 : 0;
                          setAdaptiveSets(next);
                        }}
                      />
                      <span>Two-Pass Quantize (cand → q)</span>
                    </label>
                  </div>

                  <div className="overflow-x-auto rounded border border-notator-border bg-notator-bg">
                    <table className="w-full text-left text-[10px] tabular-nums">
                      <thead className="bg-notator-surface text-[9px] uppercase text-notator-text-dim">
                        <tr>
                          <th className="px-2 py-1">Slot</th>
                          <th className="px-2 py-1">Trial Grid / Groove</th>
                          <th className="px-2 py-1">Seg Len</th>
                          <th className="px-2 py-1">Weight (0–12)</th>
                          <th className="px-2 py-1">Min Hits</th>
                          <th className="px-2 py-1">Range</th>
                          <th className="px-2 py-1">Out Quant</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from({ length: 8 }, (_, j) => (
                          <tr
                            key={j}
                            className="border-t border-notator-border/30"
                          >
                            <td className="px-2 py-0.5 font-bold text-notator-cyan">
                              #{j + 1}
                            </td>
                            <td className="px-2 py-0.5">
                              <select
                                aria-label={`Trial grid for slot ${j + 1}`}
                                value={activeAdapt.cand[j]}
                                onChange={(e) => {
                                  const next = structuredClone(adaptiveSets);
                                  next[selectedAdaptIdx].cand[j] = Number(
                                    e.target.value,
                                  );
                                  setAdaptiveSets(next);
                                }}
                                className="rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                              >
                                {QUANT_LABELS.map(([v, l]) => (
                                  <option key={v} value={v}>
                                    {l}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-2 py-0.5">
                              <select
                                aria-label={`Segment length for slot ${j + 1}`}
                                value={activeAdapt.len[j]}
                                onChange={(e) => {
                                  const next = structuredClone(adaptiveSets);
                                  next[selectedAdaptIdx].len[j] = Number(
                                    e.target.value,
                                  );
                                  setAdaptiveSets(next);
                                }}
                                className="rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                              >
                                {SEG_LEN_LABELS.map((l, idx) => (
                                  <option key={idx} value={idx}>
                                    {l}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-2 py-0.5">
                              <input
                                type="number"
                                min={0}
                                max={12}
                                value={activeAdapt.weight[j]}
                                onChange={(e) => {
                                  const next = structuredClone(adaptiveSets);
                                  next[selectedAdaptIdx].weight[j] = Number(
                                    e.target.value,
                                  );
                                  setAdaptiveSets(next);
                                }}
                                className="w-12 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                              />
                            </td>
                            <td className="px-2 py-0.5">
                              <input
                                type="number"
                                min={0}
                                max={32}
                                value={activeAdapt.minHits[j]}
                                onChange={(e) => {
                                  const next = structuredClone(adaptiveSets);
                                  next[selectedAdaptIdx].minHits[j] = Number(
                                    e.target.value,
                                  );
                                  setAdaptiveSets(next);
                                }}
                                className="w-12 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                              />
                            </td>
                            <td className="px-2 py-0.5">
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={activeAdapt.range[j]}
                                onChange={(e) => {
                                  const next = structuredClone(adaptiveSets);
                                  next[selectedAdaptIdx].range[j] = Number(
                                    e.target.value,
                                  );
                                  setAdaptiveSets(next);
                                }}
                                className="w-12 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                              />
                            </td>
                            <td className="px-2 py-0.5">
                              <select
                                aria-label={`Output quantize for slot ${j + 1}`}
                                value={activeAdapt.outQuant[j]}
                                onChange={(e) => {
                                  const next = structuredClone(adaptiveSets);
                                  next[selectedAdaptIdx].outQuant[j] = Number(
                                    e.target.value,
                                  );
                                  setAdaptiveSets(next);
                                }}
                                className="rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                              >
                                {QUANT_LABELS.map(([v, l]) => (
                                  <option key={v} value={v}>
                                    {v === 10 ? "Same as Trial" : l}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      id="btn-save-adaptive-set"
                      onClick={() => {
                        doc.setAdaptiveGrooveSet(selectedAdaptIdx, activeAdapt);
                        onDocumentMutated();
                        setStatus(
                          `Saved Adaptive Groove Set ${selectedAdaptIdx + 1} (${activeAdapt.name}) to Slot 7.`,
                        );
                      }}
                      className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                    >
                      Save Adaptive Set
                    </button>
                    <button
                      type="button"
                      id="btn-apply-adaptive-track"
                      onClick={() => {
                        doc.setAdaptiveGrooveSet(selectedAdaptIdx, activeAdapt);
                        doc.quantizeTrack(
                          patternIndex,
                          selectedTrack,
                          11 + selectedAdaptIdx,
                          1,
                        );
                        onDocumentMutated();
                        setStatus(
                          `Applied Adaptive Groove Set ${selectedAdaptIdx + 1} to P${patternIndex} T${selectedTrack + 1}.`,
                        );
                      }}
                      className="notator-btn rounded border-notator-cyan/70 bg-notator-cyan/15 px-3 py-1 text-[10px] text-notator-cyan"
                    >
                      Quantize Active Track with AG{selectedAdaptIdx + 1}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
