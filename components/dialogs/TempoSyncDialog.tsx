"use client";

import { useEffect, useRef, useState } from "react";
import type {
  RefTrackData,
  SongData,
  TempoInterpreterConfig,
  TapTempoResult,
  TempoTransformOp,
  UnitorLearnAnchor,
  UnitorLearnMode,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { ReferenceGrid, ReferenceLookup, TimecodeInput } from "./SyncReference";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

import { HumanTouch, type TouchControls } from "./HumanTouch";
import { TapeSync } from "./TapeSync";
import type { TapeInput } from "@/lib/midi/ltc";

export type TempoSyncTab = "ref" | "transform" | "tap" | "tape" | "touch";

interface TempoSyncDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  smpteFps: number;
  leftLocator: number;
  rightLocator: number;
  currentTick: number;
  isPlaying: boolean;
  initialTab?: TempoSyncTab;
  initialLearnMode?: UnitorLearnMode | null;
  tape: TapeInput;
  touch: TouchControls;
  onTape: (device:string,channel:number)=>void;
  onDocumentMutated: () => void;
  onTap: () => TapTempoResult | undefined;
  onSeek: (tick:number) => void;
  onClose: () => void;
}

const FPS_OPTIONS: { code: number; label: string; fps: number }[] = [
  { code: 0, label: "24 fps (Film)", fps: 24 },
  { code: 1, label: "25 fps (PAL / EBU)", fps: 25 },
  { code: 2, label: "29.97 fps (Drop)", fps: 30 },
  { code: 3, label: "30 fps (NTSC)", fps: 30 },
];

const STEPS = ["1/4","1/4 triplet","1/8","1/8 triplet","1/16","1/16 triplet",
  "1/32","1/32 triplet","1/64","1/64 triplet","One tick"];

export function TempoSyncDialog({
  open,
  doc,
  song,
  patternIndex,
  selectedTrack,
  smpteFps,
  leftLocator,
  rightLocator,
  currentTick,
  isPlaying,
  initialTab = "ref",
  initialLearnMode = null,
  tape,
  touch,
  onTape,
  onDocumentMutated,
  onTap,
  onSeek,
  onClose,
}: TempoSyncDialogProps) {
  const [tab, setTab] = useState<TempoSyncTab>(initialTab);
  const [status, setStatus] = useState<string | null>(null);
  const refFileInputRef = useRef<HTMLInputElement>(null);

  // Sync Ref state
  const [refData, setRefData] = useState<RefTrackData | null>(null);
  const [fixedStart, setFixedStart] = useState(leftLocator);
  const [fixedEnd, setFixedEnd] = useState(
    rightLocator > leftLocator
      ? rightLocator
      : Math.max(768 * 16, song.totalTicks || 768 * 16),
  );
  const [fixedBpm, setFixedBpm] = useState(song.tempo || 120);
  const [fixedSmpte, setFixedSmpte] = useState(0);
  const [fixedFps, setFixedFps] = useState(smpteFps);
  const [shiftSmpteDelta, setShiftSmpteDelta] = useState(80);
  const [shiftTicksDelta, setShiftTicksDelta] = useState(192);
  const [referenceVersion, setReferenceVersion] = useState(0);

  // Tempo Transform state
  const [xformTarget, setXformTarget] = useState<"ref" | "track">("ref");
  const [xformStart, setXformStart] = useState(0);
  const [xformEnd, setXformEnd] = useState(
    Math.max(768 * 32, song.totalTicks || 768 * 32),
  );
  const [xformKind, setXformKind] = useState<TempoTransformOp["op"]>(
    "linearRampByTick",
  );
  const [scalePct, setScalePct] = useState(105);
  const [offsetBpm, setOffsetBpm] = useState(5);
  const [rampStartBpm, setRampStartBpm] = useState(song.tempo || 120);
  const [rampEndBpm, setRampEndBpm] = useState((song.tempo || 120) + 12);
  const [rampStepBpm, setRampStepBpm] = useState(2);
  const [constBpm, setConstBpm] = useState(song.tempo || 120);

  // Tap Tempo / Interpreter state
  const [interp, setInterp] = useState<TempoInterpreterConfig>(() => doc.tapStepConfig(0));
  const [savedConfig,setSavedConfig]=useState("");
  const [tapSync, setTapSync] = useState(false);
  const [followMtc, setFollowMtc] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const step = 1 / (song.fileTickScale || 1);
  const canBuild = fixedSmpte >= 0 && fixedBpm >= 25 && fixedBpm <= 250 &&
    fixedStart >= 0 && fixedEnd > fixedStart && fixedEnd <= (0xffffe - 7680) * step;
  const code = refData?.header.fpsCode ?? smpteFps;
  const [canSaveTap, setCanSaveTap] = useState(false);
  const [lastTapBpm, setLastTapBpm] = useState<number | null>(null);
  const [preTapsRemaining, setPreTapsRemaining] = useState<number>(0);
  const [tapCount, setTapCount] = useState(0);

  // Unitor Learn Modes state (CR3 0x8e..0x90)
  const [learnMode, setLearnMode] = useState<UnitorLearnMode>(initialLearnMode ?? "smpteTap");
  const [learnArmed, setLearnArmed] = useState(false);
  const [learnStartMs, setLearnStartMs] = useState<number | null>(null);
  const [learnAnchors, setLearnAnchors] = useState<UnitorLearnAnchor[]>([]);
  const learnScale = song.fileTickScale || 1;
  const learnSubframesPerSec = ([24, 25, 30, 30][fixedFps] ?? 25) * 80;

  const refreshFromDoc = () => {
    setReferenceVersion((version) => version + 1);
    try {
      setRefData(doc.refTrack());
    } catch {
      setRefData(null);
    }
    const stored = doc.tempoInterpreter();
    const mode = doc.songFlags().displaySyncMode;
    setSavedConfig(JSON.stringify([stored,mode===255]));
    setTapSync(mode === 255);
    setFollowMtc(mode === 2);
    setIndexed(doc.hasTimecode());
    setCanSaveTap(!!stored);
    setInterp(stored?.tapStepTicks ? stored : doc.tapStepConfig(0));
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    if (initialLearnMode) {
      setLearnMode(initialLearnMode);
    }
    setLearnArmed(false);
    setLearnStartMs(null);
    setLearnAnchors([]);
    setStatus(null);
    refreshFromDoc();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, initialLearnMode, doc]);

  const saveTap = () => {
    try {
      if (!doc.setTempoInterpreter(interp)) return setStatus("No interpreter storage in this song.");
      const flags = doc.songFlags();
      if (tapSync !== (flags.displaySyncMode === 255))
        doc.setSongFlags({...flags,displaySyncMode:tapSync ? 255 : 0});
      refreshFromDoc();
      onDocumentMutated();
      setTapCount(0);
      setPreTapsRemaining(0);
      setLastTapBpm(null);
      setStatus("Saved the interpreter settings in this song.");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save interpreter settings.");
    }
  };

  const setFollow = (enabled:boolean) => {
    if (!enabled) tape.stop();
    doc.setSongFlags({...doc.songFlags(),displaySyncMode:enabled ? 2 : 0});
    refreshFromDoc();
    onDocumentMutated();
    setStatus(enabled ? "Timecode sync enabled." : "Using the internal clock.");
  };

  const handleCaptureUnitorPulse = () => {
    const now = performance.now();
    const startMs = learnStartMs ?? now;
    if (learnStartMs === null) setLearnStartMs(now);
    const beatStepRaw = Math.round(192 * learnScale);
    const prevTick =
      learnAnchors.length > 0
        ? learnAnchors[learnAnchors.length - 1].rawTick + beatStepRaw
        : 7680 + Math.round(Math.max(0, fixedStart) * learnScale);
    const sf = Math.max(
      0,
      Math.round(fixedSmpte + ((now - startMs) / 1000) * learnSubframesPerSec),
    );
    const prev = learnAnchors.at(-1);
    let bpm100 = Math.round((fixedBpm || song.tempo || 120) * 100);
    if (prev && sf > prev.smpteSubframes) {
      const ds = sf - prev.smpteSubframes;
      const dt = prevTick - prev.rawTick;
      const fpsVal = [24, 25, 30, 30][fixedFps] ?? 25;
      bpm100 = Math.max(
        2500,
        Math.min(25000, Math.round((dt * 6000 * fpsVal * 80) / (ds * 192 * learnScale))),
      );
    }
    setLearnAnchors((cur) => [
      ...cur,
      { rawTick: prevTick, smpteSubframes: sf, bpm100, bpmFrac: 0 },
    ]);
  };

  const handleCommitUnitorLearn = () => {
    try {
      let anchors = learnAnchors;
      if (learnMode === "smpteIntern" && anchors.length === 0) {
        const originRaw = 7680 + Math.round(Math.max(0, fixedStart) * learnScale);
        const rawBpm = Math.round((song.tempo || fixedBpm || 120) * 100);
        const list = song.tempoMap?.length
          ? song.tempoMap
          : [{ tick: fixedStart, bpm: song.tempo || fixedBpm || 120 }];
        let sfCursor = Math.max(0, Math.round(fixedSmpte));
        let prevTick = originRaw;
        let prevBpm = rawBpm;
        anchors = list.map((t, i) => {
          const rawTick = 7680 + Math.round(Math.max(0, t.tick) * learnScale);
          if (i > 0 && rawTick > prevTick) {
            const quarters = (rawTick - prevTick) / (192 * learnScale);
            const secs = quarters * (6000 / Math.max(2500, prevBpm));
            sfCursor += Math.round(secs * learnSubframesPerSec);
          }
          prevTick = rawTick;
          prevBpm = Math.max(2500, Math.min(25000, Math.round(t.bpm * 100)));
          return { rawTick, smpteSubframes: sfCursor, bpm100: prevBpm, bpmFrac: 0 };
        });
      }
      if (anchors.length === 0) {
        setStatus("Record at least one SMPTE anchor before committing.");
        return;
      }
      const written = doc.commitUnitorLearn(learnMode, fixedFps, anchors);
      setLearnArmed(false);
      refreshFromDoc();
      onDocumentMutated();
      setStatus(`Committed ${written} Slot 5 Sync Ref event(s) via Unitor ${learnMode}.`);
    } catch (err) {
      setStatus(`Unitor Learn commit failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleLoadRef = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      doc.loadRef(bytes);
      refreshFromDoc();
      onDocumentMutated();
      setStatus(`Loaded ${file.name} into Slot 5 Sync Reference Track.`);
    } catch (err) {
      setStatus(`Failed to load .REF: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSaveRef = () => {
    try {
      const bytes = doc.saveRef();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const base = (refData?.header.name || "SYNCREF").replace(/[^A-Za-z0-9_-]/g, "_");
      a.download = `${base}.REF`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatus(`Exported ${base}.REF (${bytes.byteLength} bytes).`);
    } catch (err) {
      setStatus(`No Sync Reference Track to save (${err instanceof Error ? err.message : String(err)}).`);
    }
  };

  const handleCreateFixed = () => {
    try {
      const count = doc.createFixedRef(
        fixedStart,
        Math.max(fixedStart + 192, fixedEnd),
        Math.round(fixedBpm * 10000),
        fixedSmpte,
        fixedFps,
      );
      refreshFromDoc();
      onDocumentMutated();
      setStatus(`Created Fixed Sync Ref (${count} events @ ${fixedBpm.toFixed(2)} BPM).`);
    } catch (err) {
      setStatus(`Create Fixed failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCopyTrackTempo = () => {
    try {
      const count = doc.copyTrackTempoToRef(
        patternIndex,
        selectedTrack,
        fixedStart,
        Math.max(fixedStart + 192, fixedEnd),
        Math.round(fixedBpm * 10000),
        fixedSmpte,
        fixedFps,
      );
      refreshFromDoc();
      onDocumentMutated();
      setStatus(`Copied track tempo into Slot 5 Ref (${count} events).`);
    } catch (err) {
      setStatus(`Copy Track Tempo failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleApplyTransform = () => {
    let op: TempoTransformOp;
    switch (xformKind) {
      case "scalePercent":
        op = { op: "scalePercent", factor10000: Math.round((scalePct / 100) * 10000) };
        break;
      case "offset":
        op = { op: "offset", delta10000: Math.round(offsetBpm * 10000) };
        break;
      case "linearRampByTick":
        op = {
          op: "linearRampByTick",
          startTick: xformStart,
          endTick: Math.max(xformStart + step, xformEnd),
          start10000: Math.round(rampStartBpm * 10000),
          end10000: Math.round(rampEndBpm * 10000),
        };
        break;
      case "linearRampByEvent":
        op = {
          op: "linearRampByEvent",
          start10000: Math.round(rampStartBpm * 10000),
          step10000: Math.round(rampStepBpm * 10000),
        };
        break;
      case "setConstant":
        op = { op: "setConstant", tempo10000: Math.round(constBpm * 10000) };
        break;
    }
    try {
      const pat = xformTarget === "ref" ? 0xffff : patternIndex;
      const trk = xformTarget === "ref" ? 0 : selectedTrack;
      const changed = doc.transformTempoEvents(pat, trk, xformStart, xformEnd, op);
      if (!changed) return setStatus("No editable tempo events in this range.");
      refreshFromDoc();
      onDocumentMutated();
      setStatus(`Transformed ${changed} tempo event${changed === 1 ? "" : "s"} in ${xformTarget === "ref" ? "Slot 5 Ref" : `P${patternIndex} T${selectedTrack + 1}`}.`);
    } catch (err) {
      setStatus(`Transform failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleTap = () => {
    try {
      const res = onTap();
      if (!res) return setStatus("Switch to the internal clock before tapping.");
      setTapCount((c) => c + 1);
      setPreTapsRemaining(res.preTapsRemaining ?? 0);
      if (typeof res.bpm100 === "number" && Number.isFinite(res.bpm100)) {
        const bpm = res.bpm100 / 100;
        setLastTapBpm(bpm);
        setStatus(`Measured ${bpm.toFixed(2)} BPM.`);
      } else if ((res.preTapsRemaining ?? 0) > 0) {
        setStatus(
          `Pre-tap countdown: ${res.preTapsRemaining} more tap${res.preTapsRemaining === 1 ? "" : "s"} to lock tempo.`,
        );
      }
      if (res.startPlayback && res.bpm100 == null) setStatus("Playback started.");
    } catch (err) {
      setStatus(`Tap failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Sync Reference, Tempo Transform & Tap Tempo"
      subtitle="Reference track · Tempo changes · Tap Sync"
      widthClass="w-[660px]"
      id="tempo-sync-dialog"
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl
            ariaLabel="Tempo & Sync sections"
            value={tab}
            onChange={setTab}
            options={[
              { value: "ref", label: "Sync Ref", id: "tab-tempo-ref" },
              { value: "transform", label: "Transform", id: "tab-tempo-transform" },
              { value: "tap", label: "Tap Tempo", id: "tab-tempo-tap" },
              { value: "tape", label: "Tape", id: "tab-tempo-tape" },
              { value: "touch", label: "Human Touch", id: "tab-tempo-touch" },
            ]}
          />
          <input
            ref={refFileInputRef}
            type="file"
            accept=".ref,.REF"
            onChange={handleLoadRef}
            className="hidden"
          />
        </div>

        {tab === "touch" && <HumanTouch cfg={interp} edit={patch=>setInterp({...interp,...patch})}
          tap={tapSync} toggleTap={setTapSync} input={tape} controls={touch} playing={isPlaying}
          canSave={canSaveTap} save={saveTap} stored={JSON.stringify([interp,tapSync])===savedConfig}/>}

        {tab === "tape" && <TapeSync input={tape} start={onTape} doc={doc} reference={refData}
          indexed={indexed} following={followMtc} playing={isPlaying} setFollow={setFollow}
          openRef={()=>setTab("ref")}/>}

        {/* ── Tab 1: Sync Reference Track (Slot 5 / .REF) ── */}
        {tab === "ref" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-notator-border bg-notator-surface p-2">
              <div className="text-[10px]">
                <span className="font-bold text-notator-text">
                  Slot 5 Sync Ref:
                </span>{" "}
                {refData ? (
                  <span className="text-notator-green">
                    {refData.header.name || "(unnamed)"} ·{" "}
                    {FPS_OPTIONS.find((f) => f.code === refData.header.fpsCode)?.label ??
                      `FPS ${refData.header.fpsCode}`}{" "}
                    · {refData.events.length} tempo events
                  </span>
                ) : (
                  <span className="text-notator-text-dim">Empty (not created)</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={isPlaying}
                  onClick={() => refFileInputRef.current?.click()}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[10px]"
                >
                  Load .REF…
                </button>
                <button
                  type="button"
                  onClick={handleSaveRef}
                  disabled={!refData}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[10px] disabled:opacity-40"
                >
                  Save .REF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    doc.smoothAndRebuildRef();
                    refreshFromDoc();
                    onDocumentMutated();
                    setStatus("Smoothed and rebuilt Slot 5 Sync Ref SMPTE timestamps.");
                  }}
                  disabled={!refData || isPlaying}
                  className="notator-btn rounded border-notator-cyan/60 bg-notator-cyan/10 px-2 py-0.5 text-[10px] text-notator-cyan disabled:opacity-40"
                >
                  Smooth &amp; Rebuild
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!doc.deleteRefTrack()) return setStatus("Could not remove the reference.");
                    if (followMtc) doc.setSongFlags({...doc.songFlags(),displaySyncMode:0});
                    refreshFromDoc();
                    onDocumentMutated();
                    setStatus("Deleted Slot 5 Sync Reference Track.");
                  }}
                  disabled={!refData || isPlaying}
                  className="notator-btn rounded border-notator-red/60 bg-notator-red/10 px-2 py-0.5 text-[10px] text-notator-red disabled:opacity-40"
                >
                  Delete Ref
                </button>
              </div>
            </div>

            <div className="rounded border border-notator-border bg-notator-surface/50 p-2.5">
              <label className="flex items-center gap-2 text-[12px] font-medium">
                <input type="checkbox" checked={followMtc}
                  disabled={isPlaying || (!indexed && !followMtc)}
                  onChange={event=>setFollow(event.target.checked)}/>
                Follow timecode (ST In or Tape)
              </label>
              <p className="mt-1 text-[11px] leading-relaxed text-notator-text-dim">
                {isPlaying ? "Stop playback to change sync." : !indexed
                  ? "Load or create a reference with increasing timecode positions."
                  : "Send matching quarter frames to start playback. Full-frame locates require SysEx permission. Start plays locally."}
              </p>
            </div>

            {/* Unitor Learn Modes (CR3 0x8e..0x90 -> Slot 5) */}
            <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-notator-text-dim">
                  Unitor Learn Modes (CR3 0x8e..0x90)
                </span>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ["smpteTap", "Learn SMPTE/Tap"],
                      ["smpteMidi", "Learn SMPTE/MIDI"],
                      ["smpteIntern", "Learn SMPTE/intern"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={learnMode === m}
                      disabled={learnArmed}
                      onClick={() => {
                        setLearnMode(m);
                        setLearnAnchors([]);
                        setLearnStartMs(null);
                      }}
                      className={`rounded border px-2 py-0.5 text-[10px] disabled:opacity-50 ${
                        learnMode === m
                          ? "border-notator-cyan bg-notator-cyan/15 text-notator-cyan font-semibold"
                          : "border-notator-border bg-notator-bg text-notator-text-dim"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[10px] text-notator-text-dim">
                {learnMode === "smpteTap"
                  ? "TAP/SMPTE LEARN: tap beats against live elapsed SMPTE time; commit runs 3.21 jitter thinning & quarter-note rebuild."
                  : learnMode === "smpteMidi"
                    ? "MIDI/SMPTE LEARN: pairs Start (0xFA) + every 6th MIDI Clock (1/16) against SMPTE frames and optimizes Slot 5."
                    : "INTERN/SMPTE LEARN: captures the song's internal TempoMap against SMPTE time directly into Slot 5."}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {learnMode !== "smpteIntern" && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (!learnArmed) {
                          setLearnArmed(true);
                          setLearnStartMs(performance.now());
                          setLearnAnchors([]);
                        } else {
                          setLearnArmed(false);
                        }
                      }}
                      className={`notator-btn rounded px-2.5 py-1 text-[10px] font-semibold ${
                        learnArmed
                          ? "border-notator-red bg-notator-red/20 text-notator-red"
                          : "border-notator-cyan text-notator-cyan"
                      }`}
                    >
                      {learnArmed ? "Stop Capture" : "Arm Learn"}
                    </button>
                    <button
                      type="button"
                      disabled={!learnArmed}
                      onClick={handleCaptureUnitorPulse}
                      className="notator-btn rounded border-notator-amber bg-notator-amber/15 px-3 py-1 text-[10px] font-bold text-notator-amber disabled:opacity-40"
                    >
                      {learnMode === "smpteTap" ? "Tap Beat Anchor" : "Capture 1/16 Clock Anchor"}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={isPlaying || (learnMode !== "smpteIntern" && learnAnchors.length === 0)}
                  onClick={handleCommitUnitorLearn}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-2.5 py-1 text-[10px] font-bold text-white disabled:opacity-40"
                >
                  {learnMode === "smpteIntern"
                    ? "Capture Internal Tempo → Slot 5"
                    : `Commit ${learnAnchors.length} Anchors → Slot 5`}
                </button>
                {learnAnchors.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-notator-cyan">
                    {learnAnchors.length} recorded
                  </span>
                )}
              </div>
            </div>

            {/* Create Fixed / Copy Track Tempo */}
            <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-notator-text-dim">
                Build / Replace Sync Reference Track
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1.65fr_1.5fr]">
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Start Tick
                  <input
                    type="number" step={step}
                    min={0}
                    value={fixedStart}
                    onChange={(e) => setFixedStart(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] text-notator-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  End Tick
                  <input
                    type="number" step={step}
                    min={192}
                    value={fixedEnd}
                    onChange={(e) => setFixedEnd(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] text-notator-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Tempo (BPM)
                  <input
                    type="number"
                    step="0.01"
                    min={25}
                    max={250}
                    value={fixedBpm}
                    onChange={(e) => setFixedBpm(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] text-notator-text tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Start timecode
                  <TimecodeInput doc={doc} code={fixedFps} label="Start timecode" value={fixedSmpte}
                    setValue={setFixedSmpte} />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Frame Rate
                  <select
                    value={fixedFps}
                    onChange={(e) => setFixedFps(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] text-notator-text"
                  >
                    {FPS_OPTIONS.map((f) => (
                      <option key={f.code} value={f.code}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {!canBuild && <p className="text-[11px] text-notator-red" role="alert">
                {fixedSmpte < 0 ? "Enter a valid timecode or a subframe count for this frame rate."
                  : "Check the song tick range and tempo (25–250 BPM)."}
              </p>}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!canBuild || isPlaying}
                  id="btn-ref-create-fixed"
                  onClick={handleCreateFixed}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-2.5 py-1 text-[10px] text-white"
                >
                  Create Fixed Ref
                </button>
                <button
                  type="button"
                  onClick={handleCopyTrackTempo}
                  disabled={!canBuild || isPlaying}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2.5 py-1 text-[10px] text-notator-text"
                >
                  Copy Track Tempo (P{patternIndex} T{selectedTrack + 1}) → Ref
                </button>
              </div>
            </div>

            {/* Shift & Converter */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2 space-y-1.5">
                <div className="text-[9px] font-bold uppercase text-notator-text-dim">
                  Shift Sync Reference
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={shiftSmpteDelta}
                    onChange={(e) => setShiftSmpteDelta(Number(e.target.value))}
                    className="w-24 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={!refData || isPlaying}
                    onClick={() => {
                      doc.shiftRefSmpte(shiftSmpteDelta);
                      refreshFromDoc();
                      onDocumentMutated();
                      setStatus(`Shifted Ref SMPTE by ${shiftSmpteDelta} subframes.`);
                    }}
                    className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[10px] disabled:opacity-40"
                  >
                    Shift SMPTE (sf)
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number" step={step}
                    value={shiftTicksDelta}
                    onChange={(e) => setShiftTicksDelta(Number(e.target.value))}
                    className="w-24 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={!refData || isPlaying}
                    onClick={() => {
                      doc.shiftRefTicks(shiftTicksDelta);
                      refreshFromDoc();
                      onDocumentMutated();
                      setStatus(`Shifted Ref ticks by ${shiftTicksDelta} ticks.`);
                    }}
                    className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[10px] disabled:opacity-40"
                  >
                    Shift Ticks
                  </button>
                </div>
              </div>

              <ReferenceLookup key={referenceVersion} doc={doc} code={code}
                reference={refData} currentTick={currentTick} step={step} />
            </div>

            {/* Event list */}
            {refData && refData.events.length > 0 && (
              <ReferenceGrid doc={doc} reference={refData} scale={song.fileTickScale || 1}
                onSeek={onSeek} canSeek={!isPlaying}/>
            )}
          </div>
        )}

        {/* ── Tab 2: Tempo Transform ── */}
        {tab === "transform" && (
          <div className="space-y-3 rounded border border-notator-border/70 bg-notator-surface/40 p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                Target
                <select
                  value={xformTarget}
                  onChange={(e) => setXformTarget(e.target.value as "ref" | "track")}
                  className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] text-notator-text"
                >
                  <option value="ref">Sync Reference Track (Slot 5)</option>
                  <option value="track">
                    Active Track (P{patternIndex} T{selectedTrack + 1})
                  </option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                Start Tick
                <input
                  type="number" step={step}
                  min={0}
                  value={xformStart}
                  onChange={(e) => setXformStart(Number(e.target.value))}
                  className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                End Tick
                <input
                  type="number" step={step}
                  min={0}
                  value={xformEnd}
                  onChange={(e) => setXformEnd(Number(e.target.value))}
                  className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                Operation
                <select
                  value={xformKind}
                  onChange={(e) =>
                    setXformKind(e.target.value as TempoTransformOp["op"])
                  }
                  className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] text-notator-text"
                >
                  <option value="linearRampByTick">Linear Ramp (by Tick)</option>
                  <option value="linearRampByEvent">Linear Ramp (per Event)</option>
                  <option value="scalePercent">Scale Tempo (%)</option>
                  <option value="offset">Offset Tempo (± BPM)</option>
                  <option value="setConstant">Set Constant Tempo</option>
                </select>
              </label>

              {xformKind === "scalePercent" && (
                <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                  Scale Factor (%)
                  <input
                    type="number"
                    step="0.5"
                    min={10}
                    max={400}
                    value={scalePct}
                    onChange={(e) => setScalePct(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                  />
                </label>
              )}

              {xformKind === "offset" && (
                <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                  Delta BPM
                  <input
                    type="number"
                    step="0.5"
                    min={-150}
                    max={150}
                    value={offsetBpm}
                    onChange={(e) => setOffsetBpm(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                  />
                </label>
              )}

              {xformKind === "setConstant" && (
                <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                  Constant BPM
                  <input
                    type="number"
                    step="0.01"
                    min={25}
                    max={250}
                    value={constBpm}
                    onChange={(e) => setConstBpm(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                  />
                </label>
              )}
            </div>

            {(xformKind === "linearRampByTick" ||
              xformKind === "linearRampByEvent") && (
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                  Start BPM
                  <input
                    type="number"
                    step="0.1"
                    min={25}
                    max={250}
                    value={rampStartBpm}
                    onChange={(e) => setRampStartBpm(Number(e.target.value))}
                    className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                  />
                </label>
                {xformKind === "linearRampByTick" ? (
                  <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                    End BPM
                    <input
                      type="number"
                      step="0.1"
                      min={25}
                      max={250}
                      value={rampEndBpm}
                      onChange={(e) => setRampEndBpm(Number(e.target.value))}
                      className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                ) : (
                  <label className="flex flex-col gap-0.5 text-[9px] uppercase text-notator-text-dim">
                    Step per Event (BPM)
                    <input
                      type="number"
                      step="0.1"
                      min={-50}
                      max={50}
                      value={rampStepBpm}
                      onChange={(e) => setRampStepBpm(Number(e.target.value))}
                      className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                )}
              </div>
            )}

            <button
              type="button"
              id="btn-apply-tempo-transform"
              onClick={handleApplyTransform}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1.5 text-[10px] font-bold text-white"
            >
              Apply Tempo Transform
            </button>
          </div>
        )}

        {/* ── Tab 3: Tap Tempo & Tempo Interpreter ── */}
        {tab === "tap" && (
          <div className="space-y-3">
            <div className="flex flex-col items-center gap-2 rounded border border-notator-border bg-notator-surface p-4 sm:flex-row sm:justify-between">
              <div>
                <div className="text-[9px] uppercase tracking-widest text-notator-text-dim">
                  Measured Tap Tempo
                </div>
                <div
                  id="tap-tempo-readout"
                  className="text-2xl font-bold tabular-nums text-notator-cyan"
                >
                  {lastTapBpm !== null ? `${lastTapBpm.toFixed(2)} BPM` : "— BPM"}
                </div>
                <div className="text-[9px] text-notator-text-dim">
                  Taps: {tapCount}
                  {preTapsRemaining > 0
                    ? ` · ${preTapsRemaining} pre-tap${preTapsRemaining === 1 ? "" : "s"} until start`
                    : ""}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  id="btn-tap-tempo"
                  onClick={handleTap}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-6 py-3 text-sm font-bold text-white active:scale-95"
                >
                  TAP
                </button>
                <button
                  type="button"
                  onClick={() => {
                    doc.tapTempoReset();
                    setTapCount(0);
                    setLastTapBpm(null);
                    setPreTapsRemaining(0);
                    setStatus("Tap Tempo state reset.");
                  }}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-2 text-[10px] text-notator-text-dim"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-notator-text-dim">
                Tempo Interpreter
              </div>
              <label className="flex items-center gap-2 text-[12px] font-medium">
                <input type="checkbox" checked={tapSync}
                  onChange={event => setTapSync(event.target.checked)} />
                Use Tap Sync for this song
              </label>
              <p className="text-[11px] leading-relaxed text-notator-text-dim">
                {tapSync && interp.active
                  ? `MIDI notes on ${interp.midiInputLastChannel ? "channels 1–" : "channel "}${interp.midiInputLastChannel+1} set the pulse. ${interp.preTapCount ? "After "+interp.preTapCount+" pre-taps, the next tap starts playback." : "The first tap starts playback."}`
                  : "The Tap button works without MIDI. Enable Tap Sync and MIDI input to follow a keyboard."}
                {" "}Save changes before testing. Trigger settings are stored for Atari audio input.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Tap step
                  <select
                    value={interp.tapStepIndex}
                    onChange={(e) => {
                      const {tapStepTicks,tapStepIndex,windowTicks,debounceTicks} =
                        doc.tapStepConfig(Number(e.target.value));
                      setInterp({ ...interp, tapStepTicks, tapStepIndex, windowTicks, debounceTicks });
                    }}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] text-notator-text"
                  >
                    {STEPS.map((name,i) => <option key={name} value={i}>{name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Pre-Taps
                  <input
                    type="number"
                    min={0}
                    max={16}
                    required
                    value={interp.preTapCount}
                    onChange={(e) =>
                      setInterp({ ...interp, preTapCount: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Window (ticks)
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={interp.windowTicks}
                    onChange={(e) =>
                      setInterp({ ...interp, windowTicks: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Max Step (BPM)
                  <input
                    type="number"
                    min={0}
                    max={9.99}
                    step={0.01}
                    value={interp.maxStepBpm100 / 100}
                    onChange={(e) =>
                      setInterp({
                        ...interp,
                        maxStepBpm100: Math.round(Number(e.target.value) * 100),
                      })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Response (0–8)
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={interp.responseShift}
                    onChange={(e) =>
                      setInterp({ ...interp, responseShift: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  MIDI In through
                  <select value={interp.midiInputLastChannel}
                    onChange={e => setInterp({...interp,midiInputLastChannel:Number(e.target.value)})}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] text-notator-text">
                    {Array.from({length:16},(_,i)=><option key={i} value={i}>Channel {i+1}</option>)}
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap gap-3 text-[10px]">
                {(
                  [
                    ["active", "MIDI input"],
                    ["recordTempo", "Record Tempo"],
                    ["smoothNoSnap", "Smooth (No Snap)"],
                    ["tapClickSound", "Tap click"],
                    ["adjustClickSound", "Adjustment click"],
                    ["windowDisabled", "Window Off"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={interp[key]}
                      onChange={(e) =>
                        setInterp({ ...interp, [key]: e.target.checked })
                      }
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                disabled={!canSaveTap || isPlaying}
                onClick={(e) => {
                  const fields = e.currentTarget.parentElement?.querySelectorAll<HTMLInputElement>("input[type=number]");
                  if (fields && Array.from(fields).some(field => !field.reportValidity()))
                    return;
                  saveTap();
                }}
                className="notator-btn rounded border-notator-cyan/60 bg-notator-cyan/15 px-3 py-1 text-[10px] text-notator-cyan"
              >
                {isPlaying ? "Stop to save settings" : canSaveTap ? "Save settings" : "No interpreter storage in this song"}
              </button>
            </div>
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
