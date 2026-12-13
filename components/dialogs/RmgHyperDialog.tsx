"use client";

import { useEffect, useRef, useState } from "react";
import type {
  LoadSetupFlags,
  RmgConfig,
  SongData,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { SongChange } from "@/lib/playback/engine";
import type { MidiInputMessage } from "@/lib/midi/midi-manager";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

import { LiveFaders, type FaderGuard, type FaderPlayback } from "./LiveFaders";
import { HyperEditor } from "./HyperEditor";

export type RmgHyperTab = "rmg" | "templates" | "hyper" | "loadSetup";

interface RmgHyperDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  cursor: number;
  quantizeMode?: number;
  onUpgrade: () => void;
  initialTab?: RmgHyperTab;
  lastMidiMessage?: MidiInputMessage | null;
  playback?: FaderPlayback;
  onSendMidi: (bytes: number[], port?: number) => boolean | void;
  onDocumentMutated: (change?: SongChange) => void;
  onClose: () => void;
}

const DEFAULT_LOAD_FLAGS: LoadSetupFlags = {
  instrumentNames: true,
  transformPresets: true,
  rmgTemplates: true,
  universalMaps: true,
  drumMap: true,
  notepad: false,
  rmgSnapshots: true,
  hyperEditSets: true,
  scoreFontsAndStyles: true,
  adaptiveGrooves: true,
  extendedSetup: true,
};

const LOAD_FLAG_LABELS: [keyof LoadSetupFlags, string][] = [
  ["instrumentNames", "Instrument Names (Ports A–F)"],
  ["transformPresets", "Transform Presets"],
  ["rmgTemplates", "RMG Banks & Templates (8×16)"],
  ["rmgSnapshots", "RMG Snapshots (16)"],
  ["hyperEditSets", "Hyper Edit Sets (8×16)"],
  ["universalMaps", "Universal Maps"],
  ["drumMap", "Drum Map"],
  ["scoreFontsAndStyles", "Score Fonts & Font Styles"],
  ["adaptiveGrooves", "Adaptive Grooves"],
  ["notepad", "Song Notepad"],
  ["extendedSetup", "Keyboard macros and extended setup"],
];

function hexBytes(bytes: number[]): string {
  return bytes
    .map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, "0"))
    .join(" ");
}

function parseHexBytes(text: string): number[] {
  return text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((tok) => parseInt(tok, 16))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 255);
}

export function RmgHyperDialog({
  open,
  doc,
  song,
  patternIndex,
  selectedTrack,
  cursor,
  quantizeMode,
  onUpgrade,
  initialTab = "rmg",
  playback,
  lastMidiMessage,
  onSendMidi,
  onDocumentMutated,
  onClose,
}: RmgHyperDialogProps) {
  const consoleRef = useRef<FaderGuard>(null);
  const leave = (action: () => void) => consoleRef.current ? consoleRef.current.leave(action) : action();
  const [tab, setTab] = useState<RmgHyperTab>(initialTab);
  const [status, setStatus] = useState<string | null>(null);

  // RMG state
  const [rmg, setRmg] = useState<RmgConfig | null>(null);
  const [bankIdx, setBankIdx] = useState(0);
  const [selectedFader, setSelectedFader] = useState(0);
  const [faderValues, setFaderValues] = useState<number[]>(() =>
    new Array(16).fill(64),
  );
  const [lastTxHex, setLastTxHex] = useState<string>("—");
  const [learnStage, setLearnStage] = useState<0 | 1 | 2>(0);
  const [learnPass1, setLearnPass1] = useState<number[] | null>(null);
  const [learnHex1, setLearnHex1] = useState("B0 07 20");
  const [learnHex2, setLearnHex2] = useState("B0 07 60");

  // Load Setup state
  const [setupFlags, setSetupFlags] = useState<LoadSetupFlags>(DEFAULT_LOAD_FLAGS);
  const [donorFileName, setDonorFileName] = useState<string | null>(null);
  const [donorBytes, setDonorBytes] = useState<Uint8Array | null>(null);
  const setupFileRef = useRef<HTMLInputElement>(null);

  const loadAll = () => {
    try {
      setRmg(doc.rmgConfig());
    } catch {
      setRmg(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setStatus(null);
    setLearnStage(0);
    setLearnPass1(null);
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  // Live 2-pass Web MIDI Learn capture
  useEffect(() => {
    if (!open || learnStage === 0 || !lastMidiMessage || !rmg) return;
    const raw = lastMidiMessage.data;
    if (!raw || raw.length === 0 || raw[0] > 0xf0) return;
    if (learnStage === 1) {
      setLearnPass1(raw);
      setLearnHex1(hexBytes(raw));
      setLearnStage(2);
      setStatus(`MIDI Learn Pass 1 captured (${hexBytes(raw)}). Move control again for Pass 2…`);
    } else if (learnStage === 2 && learnPass1) {
      setLearnHex2(hexBytes(raw));
      const learned = doc.rmgMidiLearn(learnPass1, raw);
      setLearnStage(0);
      setLearnPass1(null);
      if (learned) {
        const next: RmgConfig = structuredClone(rmg);
        next.banks[bankIdx].templates[selectedFader] = learned;
        setRmg(next);
        doc.setRmgConfig(next);
        onDocumentMutated();
        setStatus(`Learned Fader ${selectedFader + 1}: status 0x${learned.status.toString(16).toUpperCase()}`);
      } else {
        setStatus("MIDI Learn could not determine variable byte (ensure 2 messages differ only in value).");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMidiMessage]);

  const currentBank = rmg?.banks[bankIdx] ?? null;
  const currentTpl = currentBank?.templates[selectedFader] ?? null;

  const handleFaderChange = (ch: number, newVal: number) => {
    const clamped = Math.max(0, Math.min(127, Math.round(newVal)));
    const delta = clamped - faderValues[ch];
    const nextVals = [...faderValues];
    nextVals[ch] = clamped;

    // On Fader banks (0..3), honor bit-7 Group Link mask
    const isLinked =
      bankIdx < 4 && currentBank && ((currentBank.groupLinkMask >> ch) & 1) === 1;
    const targets: number[] = [ch];
    if (isLinked && currentBank) {
      for (let i = 0; i < 16; i++) {
        if (i !== ch && ((currentBank.groupLinkMask >> i) & 1) === 1) {
          nextVals[i] = Math.max(0, Math.min(127, nextVals[i] + delta));
          targets.push(i);
        }
      }
    }
    setFaderValues(nextVals);

    // Evaluate and transmit MIDI for each moved channel
    for (const t of targets) {
      const bytes = doc.rmgEvaluate(bankIdx, t, nextVals[t]);
      if (bytes && bytes.length > 0) {
        onSendMidi(bytes);
        setLastTxHex(hexBytes(bytes));
      }
    }
  };

  const handleRunManualLearn = () => {
    if (!rmg) return;
    const p1 = parseHexBytes(learnHex1);
    const p2 = parseHexBytes(learnHex2);
    const learned = doc.rmgMidiLearn(p1, p2);
    if (learned) {
      const next: RmgConfig = structuredClone(rmg);
      next.banks[bankIdx].templates[selectedFader] = learned;
      setRmg(next);
      doc.setRmgConfig(next);
      onDocumentMutated();
      setStatus(`Learned Fader ${selectedFader + 1} template (0x${learned.status.toString(16).toUpperCase()}).`);
    } else {
      setStatus("2-pass MIDI Learn returned null (bytes must have same length & status <= 0xF0).");
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={() => leave(onClose)}
      onKeyDown={e => consoleRef.current?.key(e)}
      title={tab === "hyper" ? "Hyper Edit" : tab === "loadSetup" ? "Load Setup" : "Realtime MIDI Generator"}
      subtitle={tab === "hyper" ? `Pattern ${patternIndex} · Track ${selectedTrack + 1}` : undefined}
      widthClass={tab === "hyper" ? "w-[1080px]" : tab === "rmg" ? "w-[1000px]" : "w-[740px]"}
      id="rmg-hyper-dialog"
      footer={
        <>
          {status && (
            <span className="mr-auto truncate text-[10px] text-notator-cyan">
              {status}
            </span>
          )}
          <button
            type="button"
            onClick={() => leave(onClose)}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl
          ariaLabel="RMG & Hyper Edit tabs"
          value={tab}
          onChange={(next) => {
            if (next === tab) return;
            leave(() => {
              setStatus(null);
              setLearnStage(0);
              setLearnPass1(null);
              loadAll();
              setTab(next);
            });
          }}
          options={[
            { value: "rmg", label: "Live faders", id: "tab-rmg" },
            { value: "templates", label: "Templates", id: "tab-templates" },
            { value: "hyper", label: "Hyper Edit", id: "tab-hyper" },
            { value: "loadSetup", label: "Load Setup", id: "tab-load-setup" },
          ]}
        />

        {tab === "rmg" && (
          <LiveFaders ref={consoleRef} doc={doc} song={song} pattern={patternIndex}
            track={selectedTrack} cursor={cursor} playback={playback} config={rmg} quantizeMode={quantizeMode}
            onConfig={setRmg} onSend={onSendMidi} onChanged={onDocumentMutated}/>
        )}
        {tab === "templates" && (
          <div className="space-y-3">
            {!rmg || !currentBank ? (
              <div className="rounded border border-notator-border p-4 text-center text-notator-text-dim">
                Slot 7 RMG data is not present in this song.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-notator-border bg-notator-surface p-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {rmg.banks.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setBankIdx(idx)}
                        className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                          bankIdx === idx
                            ? "border-notator-accent bg-notator-accent text-white"
                            : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
                        }`}
                      >
                        {idx < 4 ? `F${idx + 1}` : `K${idx - 3}`}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-1 items-center gap-1.5 min-w-[180px]">
                    <label htmlFor="rmg-bank-title" className="text-[9px] uppercase text-notator-text-dim">
                      Title
                    </label>
                    <input
                      id="rmg-bank-title"
                      type="text"
                      maxLength={62}
                      value={currentBank.title}
                      onChange={(e) => {
                        const next = structuredClone(rmg);
                        next.banks[bankIdx].title = e.target.value;
                        setRmg(next);
                      }}
                      className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-2 py-0.5 text-[10px] text-notator-text"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      doc.setRmgConfig(rmg);
                      onDocumentMutated();
                      setStatus("Saved RMG banks, titles & snapshots to Slot 7.");
                    }}
                    className="notator-btn rounded border-notator-cyan/70 bg-notator-cyan/15 px-2.5 py-0.5 text-[10px] text-notator-cyan"
                  >
                    Save RMG
                  </button>
                </div>

                {/* 16 Faders / Switches */}
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                  {currentBank.templates.map((tpl, ch) => {
                    const val = faderValues[ch];
                    const linked =
                      bankIdx < 4 && ((currentBank.groupLinkMask >> ch) & 1) === 1;
                    const active = selectedFader === ch;
                    return (
                      <div
                        key={ch}
                        onClick={() => setSelectedFader(ch)}
                        className={`flex flex-col items-center gap-1 rounded border p-1.5 cursor-pointer transition-colors ${
                          active
                            ? "border-notator-accent bg-notator-surface-active"
                            : "border-notator-border/60 bg-notator-surface/50 hover:border-notator-border"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between text-[9px]">
                          <span className="font-bold text-notator-text-dim">
                            {ch + 1}
                          </span>
                          <span className="font-mono text-[8px] text-notator-cyan">
                            {tpl.status.toString(16).toUpperCase().padStart(2, "0")}
                          </span>
                        </div>
                        {tpl.switchMode ? (
                          <button
                            type="button"
                            aria-pressed={val >= 64}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleFaderChange(
                                ch,
                                val >= 64 ? tpl.minOrOff : tpl.maxOrOn,
                              );
                            }}
                            className={`my-2 w-full rounded border px-1 py-1 text-[9px] font-bold ${
                              val >= 64
                                ? "border-notator-green bg-notator-green/20 text-notator-green"
                                : "border-notator-border bg-notator-bg text-notator-text-dim"
                            }`}
                          >
                            {val >= 64 ? "ON" : "OFF"}
                          </button>
                        ) : (
                          <input
                            id={`rmg-fader-${ch}`}
                            type="range"
                            min={0}
                            max={127}
                            value={val}
                            aria-label={`RMG ${bankIdx < 4 ? "Fader" : "Knob"} ${ch + 1}`}
                            aria-valuetext={`${val} of 127`}
                            onChange={(e) =>
                              handleFaderChange(ch, Number(e.target.value))
                            }
                            className="w-full accent-notator-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-notator-accent"
                          />
                        )}
                        <div className="flex w-full items-center justify-between text-[9px] tabular-nums">
                          <span className="text-notator-text">{val}</span>
                          {bankIdx < 4 && (
                            <label
                              className="flex items-center gap-0.5 text-[8px] text-notator-text-dim"
                              onClick={(e) => e.stopPropagation()}
                              title="Group Link (Fader banks 1–4)"
                            >
                              <input
                                type="checkbox"
                                checked={linked}
                                onChange={(e) => {
                                  const next = structuredClone(rmg);
                                  const bit = 1 << ch;
                                  if (e.target.checked)
                                    next.banks[bankIdx].groupLinkMask |= bit;
                                  else next.banks[bankIdx].groupLinkMask &= ~bit;
                                  setRmg(next);
                                }}
                              />
                              G
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Live TX + Selected Fader Template & 2-Pass MIDI Learn */}
                {currentTpl && (
                  <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase text-notator-text">
                        Channel {selectedFader + 1} Template &amp; 2-Pass MIDI Learn
                      </span>
                      <span
                        id="rmg-last-tx"
                        className="font-mono text-[10px] text-notator-green"
                      >
                        TX: {lastTxHex}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Status (hex)
                        <input
                          type="text"
                          value={currentTpl.status.toString(16).toUpperCase()}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 16);
                            if (!Number.isFinite(v)) return;
                            const next = structuredClone(rmg);
                            next.banks[bankIdx].templates[selectedFader].status =
                              v & 0xff;
                            setRmg(next);
                          }}
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 font-mono text-[10px]"
                        />
                      </label>
                      <label className="col-span-2 flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Body Bytes (hex, 0xFF = variable)
                        <input
                          type="text"
                          value={hexBytes(currentTpl.body)}
                          onChange={(e) => {
                            const next = structuredClone(rmg);
                            next.banks[bankIdx].templates[selectedFader].body =
                              parseHexBytes(e.target.value).slice(0, 14);
                            setRmg(next);
                          }}
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 font-mono text-[10px]"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Min / Off
                        <input
                          type="number"
                          min={0}
                          max={127}
                          value={currentTpl.minOrOff}
                          onChange={(e) => {
                            const next = structuredClone(rmg);
                            next.banks[bankIdx].templates[selectedFader].minOrOff =
                              Number(e.target.value) & 0x7f;
                            setRmg(next);
                          }}
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Max / On
                        <input
                          type="number"
                          min={0}
                          max={127}
                          value={currentTpl.maxOrOn}
                          onChange={(e) => {
                            const next = structuredClone(rmg);
                            next.banks[bankIdx].templates[selectedFader].maxOrOn =
                              Number(e.target.value) & 0x7f;
                            setRmg(next);
                          }}
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <label className="flex items-center gap-1 text-[10px]">
                        <input
                          type="checkbox"
                          checked={currentTpl.switchMode}
                          onChange={(e) => {
                            const next = structuredClone(rmg);
                            next.banks[bankIdx].templates[selectedFader].switchMode =
                              e.target.checked;
                            setRmg(next);
                          }}
                        />
                        Switch Mode
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          if (learnStage > 0) {
                            setLearnStage(0);
                            setLearnPass1(null);
                            setStatus("Cancelled live MIDI Learn.");
                          } else {
                            setLearnStage(1);
                            setLearnPass1(null);
                            setStatus("Live 2-Pass MIDI Learn active: move hardware fader/knob twice…");
                          }
                        }}
                        className={`notator-btn rounded px-2 py-0.5 text-[10px] ${
                          learnStage > 0
                            ? "border-notator-red bg-notator-red/20 text-notator-red"
                            : "border-notator-accent bg-notator-accent/15 text-notator-accent"
                        }`}
                      >
                        {learnStage > 0
                          ? `Listening (Pass ${learnStage}/2)…`
                          : "Live MIDI Learn"}
                      </button>
                      <input
                        type="text"
                        value={learnHex1}
                        onChange={(e) => setLearnHex1(e.target.value)}
                        aria-label="Learn pass 1 hex"
                        className="w-24 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 font-mono text-[9px]"
                      />
                      <input
                        type="text"
                        value={learnHex2}
                        onChange={(e) => setLearnHex2(e.target.value)}
                        aria-label="Learn pass 2 hex"
                        className="w-24 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 font-mono text-[9px]"
                      />
                      <button
                        type="button"
                        onClick={handleRunManualLearn}
                        className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[10px]"
                      >
                        Learn Hex Pair
                      </button>
                    </div>
                  </div>
                )}

                {/* 16 RMG Snapshots */}
                <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2 space-y-1.5">
                  <div className="text-[9px] font-bold uppercase text-notator-text-dim">
                    16 RMG Snapshots (Click Recall / Shift-Click Store)
                  </div>
                  <div className="grid grid-cols-8 gap-1">
                    {rmg.snapshots.map((snap, sIdx) => {
                      const hasData = snap.values.some((v) => v != null);
                      return (
                        <button
                          key={sIdx}
                          type="button"
                          onClick={(e) => {
                            if (e.shiftKey) {
                              const next = structuredClone(rmg);
                              next.snapshots[sIdx].values = [...faderValues];
                              setRmg(next);
                              doc.setRmgConfig(next);
                              onDocumentMutated();
                              setStatus(`Stored Snapshot ${sIdx + 1}.`);
                            } else {
                              const vals = [...faderValues];
                              snap.values.forEach((v, c) => {
                                if (v != null) {
                                  vals[c] = v;
                                  const bytes = doc.rmgEvaluate(bankIdx, c, v);
                                  if (bytes) onSendMidi(bytes);
                                }
                              });
                              setFaderValues(vals);
                              setStatus(`Recalled Snapshot ${sIdx + 1}.`);
                            }
                          }}
                          className={`rounded border px-1.5 py-1 text-[9px] font-bold ${
                            hasData
                              ? "border-notator-cyan/60 bg-notator-cyan/10 text-notator-cyan"
                              : "border-notator-border bg-notator-bg text-notator-text-dim"
                          }`}
                        >
                          S{sIdx + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === "hyper" && (
          <HyperEditor
            doc={doc}
            pattern={patternIndex}
            track={selectedTrack}
            song={song}
            cursor={cursor}
            onUpgrade={onUpgrade}
            onChanged={onDocumentMutated}
          />
        )}

        {/* ── Tab 3: Load Setup (.SON) ── */}
        {tab === "loadSetup" && (
          <div className="space-y-3 rounded border border-notator-border/70 bg-notator-surface/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px]">
                <span className="font-bold">Donor .SON Song:</span>{" "}
                <span className="text-notator-cyan">
                  {donorFileName ?? "None selected"}
                </span>
              </div>
              <div className="flex gap-1.5">
                <input
                  ref={setupFileRef}
                  type="file"
                  accept=".son,.SON"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    setDonorFileName(f.name);
                    setDonorBytes(new Uint8Array(await f.arrayBuffer()));
                    setStatus(`Loaded donor ${f.name}. Choose sections to import.`);
                  }}
                />
                <button
                  type="button"
                  onClick={() => setupFileRef.current?.click()}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2.5 py-1 text-[10px]"
                >
                  Choose .SON…
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSetupFlags({
                      instrumentNames: true,
                      transformPresets: true,
                      rmgTemplates: true,
                      universalMaps: true,
                      drumMap: true,
                      notepad: true,
                      rmgSnapshots: true,
                      hyperEditSets: true,
                      scoreFontsAndStyles: true,
                      adaptiveGrooves: true,
                      extendedSetup: true,
                    })
                  }
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSetupFlags({
                      instrumentNames: false,
                      transformPresets: false,
                      rmgTemplates: false,
                      universalMaps: false,
                      drumMap: false,
                      notepad: false,
                      rmgSnapshots: false,
                      hyperEditSets: false,
                      scoreFontsAndStyles: false,
                      adaptiveGrooves: false,
                      extendedSetup: false,
                    })
                  }
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
                >
                  None
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {LOAD_FLAG_LABELS.map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 rounded border border-notator-border/40 bg-notator-bg/60 px-2.5 py-1.5 text-[10px]"
                >
                  <input
                    type="checkbox"
                    checked={setupFlags[key]}
                    onChange={(e) =>
                      setSetupFlags({ ...setupFlags, [key]: e.target.checked })
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <button
              type="button"
              disabled={!donorBytes}
              onClick={() => {
                if (!donorBytes) return;
                try {
                  doc.loadSetupFromBytes(donorBytes, setupFlags);
                  loadAll();
                  onDocumentMutated();
                  setStatus(`Imported selected setup sections from ${donorFileName}.`);
                } catch (err) {
                  setStatus(`Load Setup failed: ${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1.5 text-[10px] font-bold text-white disabled:opacity-40"
            >
              Import Selected Setup Sections
            </button>
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
