"use client";

import { useState } from "react";
import type {
  ArrToPattOptions,
  SegmentCopyOptions,
} from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

export type CopyTab =
  | "track"
  | "segment"
  | "multi"
  | "pattern"
  | "arrange"
  | "arr2pat";

interface CopyToolsDialogProps {
  open: boolean;
  initialTab?: CopyTab;
  activePatternIndex: number;
  selectedTrackSlot: number;
  leftLocator: number;
  rightLocator: number;
  ticksPerMeasure: number;
  onTrackOp: (
    op: "copy" | "swap" | "merge",
    srcPat: number,
    srcTrk: number,
    dstPat: number,
    dstTrk: number,
  ) => void;
  onSegmentCopy: (
    srcPat: number,
    srcTrk: number,
    dstPat: number,
    dstTrk: number,
    opts: SegmentCopyOptions,
    allTracks: boolean,
    excludeMask: number,
  ) => void;
  onPatternCopy: (
    srcPat: number,
    dstPat: number,
    tracks32: boolean,
    abortOnConflict: boolean,
  ) => void;
  onArrangeCopy: (opts: SegmentCopyOptions) => void;
  onArrToPatt: (opts: ArrToPattOptions) => void;
  onClose: () => void;
}

export function CopyToolsDialog({
  open,
  initialTab = "track",
  activePatternIndex,
  selectedTrackSlot,
  leftLocator,
  rightLocator,
  ticksPerMeasure,
  onTrackOp,
  onSegmentCopy,
  onPatternCopy,
  onArrangeCopy,
  onArrToPatt,
  onClose,
}: CopyToolsDialogProps) {
  const [tab, setTab] = useState<CopyTab>(initialTab);

  // Track op state
  const [trackOp, setTrackOp] = useState<"copy" | "swap" | "merge">("copy");
  const [srcPat, setSrcPat] = useState(activePatternIndex);
  const [srcTrk, setSrcTrk] = useState(selectedTrackSlot + 1);
  const [dstPat, setDstPat] = useState(activePatternIndex);
  const [dstTrk, setDstTrk] = useState(
    Math.min(16, selectedTrackSlot + 2),
  );

  // Segment / Arrange copy state
  const defaultEnd =
    rightLocator > leftLocator ? rightLocator : leftLocator + ticksPerMeasure * 4;
  const [srcStart, setSrcStart] = useState(leftLocator);
  const [srcEnd, setSrcEnd] = useState(defaultEnd);
  const [dstStart, setDstStart] = useState(defaultEnd);
  const [repeats, setRepeats] = useState(1);
  const [replace, setReplace] = useState(false);
  const [allTracks, setAllTracks] = useState(initialTab === "multi");
  const [excludeMask, setExcludeMask] = useState(0);

  // Pattern copy state
  const [patSrc, setPatSrc] = useState(activePatternIndex);
  const [patDst, setPatDst] = useState(Math.min(99, activePatternIndex + 1));
  const [pat32, setPat32] = useState(false);
  const [abortConflict, setAbortConflict] = useState(false);

  // Arr-to-Patt state
  const [a2p, setA2p] = useState<ArrToPattOptions>({
    startTick: leftLocator,
    endTick: defaultEnd,
    chain: 0,
    dstPat: Math.min(99, activePatternIndex + 1),
    startTrk: 0,
    endTrk: 15,
    replaceExisting: true,
    onChannelMismatch: "accept",
  });

  const inp =
    "w-20 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-right text-[10px] tabular-nums text-notator-text";

  const execute = () => {
    if (tab === "track") {
      onTrackOp(
        trackOp,
        srcPat,
        Math.max(0, srcTrk - 1),
        dstPat,
        Math.max(0, dstTrk - 1),
      );
    } else if (tab === "segment" || tab === "multi") {
      onSegmentCopy(
        srcPat,
        Math.max(0, srcTrk - 1),
        dstPat,
        Math.max(0, dstTrk - 1),
        { srcStart, srcEnd, dstStart, repeats, replace },
        tab === "multi" || allTracks,
        excludeMask,
      );
    } else if (tab === "pattern") {
      onPatternCopy(patSrc, patDst, pat32, abortConflict);
    } else if (tab === "arrange") {
      onArrangeCopy({ srcStart, srcEnd, dstStart, repeats, replace });
    } else if (tab === "arr2pat") {
      onArrToPatt(a2p);
    }
    onClose();
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Copy Menu — Track / Segment / Pattern / Arrange"
      widthClass="w-[560px]"
      id="copy-tools-dialog"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={execute}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
            id="btn-execute-copy"
          >
            Execute
          </button>
        </>
      }
    >
      <div className="mb-3 border-b border-notator-border pb-2">
        <SegmentedControl
          ariaLabel="Copy operation type"
          value={tab}
          onChange={setTab}
          options={[
            { value: "track", label: "Track" },
            { value: "segment", label: "Segment" },
            { value: "multi", label: "Multi" },
            { value: "pattern", label: "Pattern" },
            { value: "arrange", label: "Arrange" },
            { value: "arr2pat", label: "Arr → Patt" },
          ]}
        />
      </div>

      {tab === "track" && (
        <div className="space-y-2">
          <div className="flex gap-1.5">
            {(["copy", "swap", "merge"] as const).map((op) => (
              <button
                key={op}
                type="button"
                aria-pressed={trackOp === op}
                onClick={() => setTrackOp(op)}
                className={`notator-btn flex-1 rounded py-1 text-[10px] ${
                  trackOp === op
                    ? "border-notator-cyan bg-notator-cyan/20 text-notator-cyan"
                    : "border-notator-border bg-notator-bg text-notator-text-dim"
                }`}
              >
                {op.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1.5">
              <span>Source Pattern</span>
              <input
                type="number"
                min={0}
                max={99}
                value={srcPat}
                onChange={(e) => setSrcPat(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1.5">
              <span>Source Track (1–16)</span>
              <input
                type="number"
                min={1}
                max={16}
                value={srcTrk}
                onChange={(e) => setSrcTrk(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1.5">
              <span>Dest Pattern</span>
              <input
                type="number"
                min={0}
                max={99}
                value={dstPat}
                onChange={(e) => setDstPat(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1.5">
              <span>Dest Track (1–16)</span>
              <input
                type="number"
                min={1}
                max={16}
                value={dstTrk}
                onChange={(e) => setDstTrk(Number(e.target.value))}
                className={inp}
              />
            </label>
          </div>
        </div>
      )}

      {(tab === "segment" || tab === "multi" || tab === "arrange") && (
        <div className="space-y-2">
          {(tab === "segment" || tab === "multi") && (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
                <span>{tab === "multi" ? "Src Pattern" : "Src Pat / Trk"}</span>
                <div className="flex gap-1">
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={srcPat}
                    onChange={(e) => setSrcPat(Number(e.target.value))}
                    className="w-12 rounded border border-notator-border bg-notator-bg px-1 text-right text-[10px]"
                  />
                  {tab === "segment" && (
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={srcTrk}
                      onChange={(e) => setSrcTrk(Number(e.target.value))}
                      className="w-12 rounded border border-notator-border bg-notator-bg px-1 text-right text-[10px]"
                    />
                  )}
                </div>
              </label>
              <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
                <span>{tab === "multi" ? "Dst Pattern" : "Dst Pat / Trk"}</span>
                <div className="flex gap-1">
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={dstPat}
                    onChange={(e) => setDstPat(Number(e.target.value))}
                    className="w-12 rounded border border-notator-border bg-notator-bg px-1 text-right text-[10px]"
                  />
                  {tab === "segment" && (
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={dstTrk}
                      onChange={(e) => setDstTrk(Number(e.target.value))}
                      className="w-12 rounded border border-notator-border bg-notator-bg px-1 text-right text-[10px]"
                    />
                  )}
                </div>
              </label>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Src Start Tick</span>
              <input
                type="number"
                min={0}
                value={srcStart}
                onChange={(e) => setSrcStart(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Src End Tick</span>
              <input
                type="number"
                min={0}
                value={srcEnd}
                onChange={(e) => setSrcEnd(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Dst Start Tick</span>
              <input
                type="number"
                min={0}
                value={dstStart}
                onChange={(e) => setDstStart(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Repeats</span>
              <input
                type="number"
                min={1}
                max={9999}
                value={repeats}
                onChange={(e) => setRepeats(Math.max(1, Math.min(9999, Number(e.target.value))))}
                className={inp}
              />
            </label>
          </div>
          <div className="flex items-center gap-4 pt-1 text-[10px]">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              Replace destination region
            </label>
            {tab === "segment" && (
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={allTracks}
                  onChange={(e) => setAllTracks(e.target.checked)}
                />
                All 16 tracks (Multi-Segment)
              </label>
            )}
          </div>
          {(tab === "multi" || (tab === "segment" && allTracks)) && (
            <div className="space-y-1 rounded border border-notator-border/50 bg-notator-surface/40 p-2 text-[10px]">
              <div className="flex items-center justify-between">
                <span className="font-bold text-notator-text-muted">Included Tracks (1–16)</span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setExcludeMask(0)}
                    className="text-notator-cyan hover:underline"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setExcludeMask(0xffff)}
                    className="text-notator-text-dim hover:underline"
                  >
                    None
                  </button>
                </span>
              </div>
              <div className="grid grid-cols-8 gap-1">
                {Array.from({ length: 16 }, (_, idx) => {
                  const included = ((excludeMask >> idx) & 1) === 0;
                  return (
                    <button
                      key={idx}
                      type="button"
                      aria-pressed={included}
                      onClick={() => setExcludeMask((m) => m ^ (1 << idx))}
                      className={`rounded border py-0.5 text-center font-bold tabular-nums ${
                        included
                          ? "border-notator-accent bg-notator-accent/20 text-notator-accent"
                          : "border-notator-border/50 bg-notator-bg text-notator-text-dim"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "pattern" && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1.5">
              <span>Source Pattern (0–99)</span>
              <input
                type="number"
                min={0}
                max={99}
                value={patSrc}
                onChange={(e) => setPatSrc(Number(e.target.value))}
                className={inp}
              />
            </label>
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1.5">
              <span>Dest Pattern (0–99)</span>
              <input
                type="number"
                min={0}
                max={99}
                value={patDst}
                onChange={(e) => setPatDst(Number(e.target.value))}
                className={inp}
              />
            </label>
          </div>
          <div className="flex gap-4 text-[10px]">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={pat32}
                onChange={(e) => setPat32(e.target.checked)}
              />
              32-track mode (copy pair)
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={abortConflict}
                onChange={(e) => setAbortConflict(e.target.checked)}
              />
              Abort if destination occupied
            </label>
          </div>
        </div>
      )}

      {tab === "arr2pat" && (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span>Start Tick</span>
            <input
              type="number"
              min={0}
              value={a2p.startTick}
              onChange={(e) =>
                setA2p({ ...a2p, startTick: Number(e.target.value) })
              }
              className={inp}
            />
          </label>
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span>End Tick</span>
            <input
              type="number"
              min={0}
              value={a2p.endTick}
              onChange={(e) =>
                setA2p({ ...a2p, endTick: Number(e.target.value) })
              }
              className={inp}
            />
          </label>
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span>Arrange Chain</span>
            <select
              value={a2p.chain}
              onChange={(e) =>
                setA2p({ ...a2p, chain: Number(e.target.value) })
              }
              className="rounded border border-notator-border bg-notator-bg px-2 py-0.5 text-[10px]"
            >
              <option value={0}>Chain a</option>
              <option value={1}>Chain b</option>
              <option value={2}>Chain c</option>
              <option value={3}>Chain d</option>
            </select>
          </label>
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span>Dest Pattern</span>
            <input
              type="number"
              min={1}
              max={99}
              value={a2p.dstPat}
              onChange={(e) =>
                setA2p({ ...a2p, dstPat: Number(e.target.value) })
              }
              className={inp}
            />
          </label>
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span>Tracks (1–16)</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={16}
                value={a2p.startTrk + 1}
                onChange={(e) =>
                  setA2p({
                    ...a2p,
                    startTrk: Math.max(0, Number(e.target.value) - 1),
                  })
                }
                className="w-11 rounded border border-notator-border bg-notator-bg px-1 text-right text-[10px]"
              />
              <span>–</span>
              <input
                type="number"
                min={1}
                max={16}
                value={a2p.endTrk + 1}
                onChange={(e) =>
                  setA2p({
                    ...a2p,
                    endTrk: Math.min(15, Number(e.target.value) - 1),
                  })
                }
                className="w-11 rounded border border-notator-border bg-notator-bg px-1 text-right text-[10px]"
              />
            </div>
          </label>
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span>Ch Mismatch</span>
            <select
              value={a2p.onChannelMismatch}
              onChange={(e) =>
                setA2p({
                  ...a2p,
                  onChannelMismatch: e.target.value as "ignore" | "accept",
                })
              }
              className="rounded border border-notator-border bg-notator-bg px-2 py-0.5 text-[10px]"
            >
              <option value="accept">Accept</option>
              <option value="ignore">Ignore</option>
            </select>
          </label>
        </div>
      )}
    </NativeDialog>
  );
}
