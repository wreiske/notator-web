"use client";

import { useEffect, useRef, useState } from "react";
import { triggerDownload } from "@/lib/notator/download";
import type {
  BeamMode,
  EventInfo,
  FontScale,
  GlobalScoreParams,
  PageNumberAlign,
  PrinterType,
  PrintPageLayout,
  ScoreFonts,
  ScoreFontStyles,
  ScoreRepeatScope,
  SingleNoteAttributes,
  SongData,
  StemDirection,
  TrackStaffStyle,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

export type ScoreLayoutTab = "print" | "staff" | "fonts" | "notes";

interface ScoreLayoutDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  initialTab?: ScoreLayoutTab;
  onDocumentMutated: () => void;
  onClose: () => void;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function midiPitchName(midi: number): string {
  const n = NOTE_NAMES[midi % 12] ?? "?";
  const oct = Math.floor(midi / 12) - 1;
  return `${n}${oct}`;
}

const REPEAT_SCOPES: { value: ScoreRepeatScope; label: string }[] = [
  { value: "none", label: "None" },
  { value: "firstPage", label: "First Page" },
  { value: "firstStave", label: "First Stave" },
  { value: "allStaves", label: "All Staves" },
];

const FONT_SCALES: { value: FontScale; label: string }[] = [
  { value: "scale1To1", label: "1:1" },
  { value: "scale3To2", label: "3:2" },
  { value: "scale2To1", label: "2:1" },
  { value: "scale2To3", label: "2:3" },
  { value: "scale1To2", label: "1:2" },
];

const PRINTER_TYPES: { value: PrinterType; label: string }[] = [
  { value: "pin8Or9", label: "8/9-Pin Matrix" },
  { value: "pin24", label: "24-Pin Matrix" },
  { value: "single", label: "Single Pass" },
  { value: "laser", label: "Atari SLM / Laser" },
  { value: "imgFile", label: "GEM .IMG File" },
  { value: "pin48", label: "48-Pin" },
];

const KEY_SIGNATURES: [number, string][] = [
  [-7, "7♭ (Cb / Abm)"],
  [-6, "6♭ (Gb / Ebm)"],
  [-5, "5♭ (Db / Bbm)"],
  [-4, "4♭ (Ab / Fm)"],
  [-3, "3♭ (Eb / Cm)"],
  [-2, "2♭ (Bb / Gm)"],
  [-1, "1♭ (F / Dm)"],
  [0, "0 (C / Am)"],
  [1, "1♯ (G / Em)"],
  [2, "2♯ (D / Bm)"],
  [3, "3♯ (A / F#m)"],
  [4, "4♯ (E / C#m)"],
  [5, "5♯ (B / G#m)"],
  [6, "6♯ (F# / D#m)"],
  [7, "7♯ (C# / A#m)"],
];

export function ScoreLayoutDialog({
  open,
  doc,
  song,
  patternIndex,
  selectedTrack,
  initialTab = "print",
  onDocumentMutated,
  onClose,
}: ScoreLayoutDialogProps) {
  const [tab, setTab] = useState<ScoreLayoutTab>(initialTab);
  const [status, setStatus] = useState<string | null>(null);
  const printerFile = useRef<HTMLInputElement>(null);

  const [layout, setLayout] = useState<PrintPageLayout | null>(null);
  const [globalParams, setGlobalParams] = useState<GlobalScoreParams | null>(null);
  const [staffStyle, setStaffStyle] = useState<TrackStaffStyle | null>(null);
  const [fonts, setFonts] = useState<ScoreFonts | null>(null);
  const [fontStyles, setFontStyles] = useState<ScoreFontStyles | null>(null);

  // Notes & Symbols inspector
  const [noteEvents, setNoteEvents] = useState<EventInfo[]>([]);
  const [selectedEventIdx, setSelectedEventIdx] = useState<number | null>(null);
  const [noteAttrs, setNoteAttrs] = useState<SingleNoteAttributes | null>(null);

  const activePattern = song.patterns.find((p) => p.index === patternIndex);
  const activeTrack = activePattern?.tracks.find(
    (t) => t.trackIndex === selectedTrack,
  );
  // Resolve Ghost Track parent slot (`ghostOf >= 16`) so Single-Note Attributes & Symbols inspect source notes!
  const ghostSlot = activeTrack?.params.ghostOf ?? 0;
  const effectivePat =
    ghostSlot >= 16 ? Math.floor(ghostSlot / 16) - 1 : patternIndex;
  const effectiveTrk = ghostSlot >= 16 ? ghostSlot % 16 : selectedTrack;
  const symbols = activeTrack?.symbols ?? [];

  const reloadAll = () => {
    try {
      setLayout(doc.printPageLayout());
    } catch {
      setLayout(null);
    }
    try {
      setGlobalParams(doc.globalScoreParams());
    } catch {
      setGlobalParams(null);
    }
    try {
      setStaffStyle(doc.trackStaffStyle(patternIndex, selectedTrack));
    } catch {
      setStaffStyle(null);
    }
    try {
      setFonts(doc.scoreFonts());
    } catch {
      setFonts(null);
    }
    try {
      setFontStyles(doc.scoreFontStyles());
    } catch {
      setFontStyles(null);
    }
    try {
      const evs = doc
        .eventList(effectivePat, effectiveTrk)
        .filter((e) => e.status === 9 && e.data2 > 0);
      setNoteEvents(evs);
      if (evs.length > 0) {
        const firstIdx = evs[0].index;
        setSelectedEventIdx(firstIdx);
        setNoteAttrs(doc.noteAttributes(effectivePat, effectiveTrk, firstIdx));
      } else {
        setSelectedEventIdx(null);
        setNoteAttrs(null);
      }
    } catch {
      setNoteEvents([]);
      setSelectedEventIdx(null);
      setNoteAttrs(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setStatus(null);
    reloadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, patternIndex, selectedTrack, effectivePat, effectiveTrk]);

  const importPrinter = async (file: File) => {
    try {
      if (file.size !== 312 && file.size !== 464) {
        throw new Error("Select a 312 or 464 byte Notator printer adaptation (.PRT).");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!printerFile.current) return;
      doc.loadPrt(bytes);
      const { printerAdaptationName, printerType } = doc.printPageLayout();
      setLayout((draft) => draft && { ...draft, printerAdaptationName, printerType });
      onDocumentMutated();
      setStatus(`Loaded ${file.name} into this song.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not load this .PRT file.");
    }
  };

  const exportPrinter = () => {
    if (!layout) return;
    try {
      const base = layout.printerAdaptationName.trim().replace(/[^a-z0-9]+/gi, "_").slice(0, 8);
      triggerDownload(doc.savePrt(layout), `${base || "PRINTER"}.PRT`);
      setStatus("Downloaded the printer adaptation.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not export this printer adaptation.");
    }
  };

  const handleSelectNote = (evIdx: number) => {
    setSelectedEventIdx(evIdx);
    try {
      setNoteAttrs(doc.noteAttributes(effectivePat, effectiveTrk, evIdx));
    } catch {
      setNoteAttrs(null);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Score Layout, Staff Styles, Fonts & Note Attributes"
      subtitle={`P${patternIndex} T${selectedTrack + 1} · CR3.RSC · SUP16.RSC · Slot 6/7`}
      widthClass="w-[740px]"
      id="score-layout-dialog"
      footer={
        <>
          {status && (
            <span role="status" className="mr-auto break-words text-[11px] text-notator-cyan">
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
          ariaLabel="Score Layout sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: "print", label: "Print", id: "tab-score-print" },
            { value: "staff", label: "Staff Style", id: "tab-score-staff" },
            { value: "fonts", label: "Fonts", id: "tab-score-fonts" },
            { value: "notes", label: "Note Attrs", id: "tab-score-notes" },
          ]}
        />

        {/* ── Tab 1: Print & Page Layout ── */}
        {tab === "print" && layout && (
          <div className="space-y-3">
            <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
              <div className="text-[10px] font-bold uppercase text-notator-text-dim">
                Print range, margins &amp; headers
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Range Start Tick
                  <input
                    type="number"
                    value={layout.rangeStart}
                    onChange={(e) =>
                      setLayout({ ...layout, rangeStart: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Range End Tick
                  <input
                    type="number"
                    value={layout.rangeEnd}
                    onChange={(e) =>
                      setLayout({ ...layout, rangeEnd: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Bar Number Step
                  <input
                    type="number"
                    min={0}
                    max={127}
                    value={layout.barNumberStep}
                    onChange={(e) =>
                      setLayout({ ...layout, barNumberStep: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Bar Number Offset
                  <input
                    type="number"
                    value={layout.barNumberOffset}
                    onChange={(e) =>
                      setLayout({
                        ...layout,
                        barNumberOffset: Number(e.target.value),
                      })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Page Num Offset
                  <input
                    type="number"
                    value={layout.pageNumberOffset}
                    onChange={(e) =>
                      setLayout({
                        ...layout,
                        pageNumberOffset: Number(e.target.value),
                      })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Page Num Align
                  <select
                    value={layout.pageNumAlign}
                    onChange={(e) =>
                      setLayout({
                        ...layout,
                        pageNumAlign: e.target.value as PageNumberAlign,
                      })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                  >
                    <option value="center">Center</option>
                    <option value="leftRight">Alternating L/R</option>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Margin A
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={layout.marginA}
                    onChange={(e) =>
                      setLayout({ ...layout, marginA: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Margin B
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={layout.marginB}
                    onChange={(e) =>
                      setLayout({ ...layout, marginB: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    ["printClef", "Print Clefs"],
                    ["printKey", "Print Key Sig"],
                    ["printSignature", "Print Time Sig"],
                  ] as const
                ).map(([field, label]) => (
                  <label
                    key={field}
                    className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim"
                  >
                    {label}
                    <select
                      value={layout[field]}
                      onChange={(e) =>
                        setLayout({
                          ...layout,
                          [field]: e.target.value as ScoreRepeatScope,
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                    >
                      {REPEAT_SCOPES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex flex-col gap-0.5 text-[10px] text-notator-text-dim sm:col-span-2">
                  Printer adaptation name
                  <input
                    type="text"
                    maxLength={60}
                    value={layout.printerAdaptationName}
                    onChange={(e) =>
                      setLayout({
                        ...layout,
                        printerAdaptationName: e.target.value,
                      })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 font-mono text-[10px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Printer Type
                  <select
                    value={layout.printerType ?? ""}
                    onChange={(e) =>
                      setLayout({
                        ...layout,
                        printerType:
                          e.target.value === ""
                            ? null
                            : (e.target.value as PrinterType),
                      })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                  >
                    <option value="" disabled={layout.printerType != null}>No adaptation</option>
                    {PRINTER_TYPES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap items-center gap-2 text-[11px] sm:col-span-3">
                  <input
                    hidden
                    type="file"
                    accept=".prt,.PRT"
                    aria-label="Printer adaptation file"
                    ref={printerFile}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void importPrinter(file);
                    }}
                  />
                  <button className="notator-btn px-3 py-1" type="button" onClick={() => printerFile.current?.click()}>
                    Load .PRT…
                  </button>
                  <button
                    className="notator-btn px-3 py-1"
                    type="button"
                    disabled={layout.printerType == null && !layout.printerAdaptationName.trim()}
                    onClick={exportPrinter}
                  >
                    Save .PRT
                  </button>
                  <label className="ml-auto flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={layout.pageNumbersOn}
                      onChange={(e) =>
                        setLayout({ ...layout, pageNumbersOn: e.target.checked })
                      }
                    />
                    Page Numbers
                  </label>
                </div>
              </div>

              {globalParams && (
                <div className="grid grid-cols-2 gap-2 border-t border-notator-border/40 pt-2 sm:grid-cols-4">
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Global Score Scale
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={globalParams.scale}
                      onChange={(e) =>
                        setGlobalParams({
                          ...globalParams,
                          scale: Number(e.target.value),
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 pt-3 text-[10px]">
                    <input
                      type="checkbox"
                      checked={globalParams.flag0}
                      onChange={(e) =>
                        setGlobalParams({ ...globalParams, flag0: e.target.checked })
                      }
                    />
                    Page Mode
                  </label>
                  <label className="flex items-center gap-1.5 pt-3 text-[10px]">
                    <input
                      type="checkbox"
                      checked={globalParams.flag1}
                      onChange={(e) =>
                        setGlobalParams({ ...globalParams, flag1: e.target.checked })
                      }
                    />
                    Show Bar Guides
                  </label>
                  <label className="flex items-center gap-1.5 pt-3 text-[10px]">
                    <input
                      type="checkbox"
                      checked={globalParams.flag4}
                      onChange={(e) =>
                        setGlobalParams({ ...globalParams, flag4: e.target.checked })
                      }
                    />
                    Auto Layout
                  </label>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  id="btn-save-print-layout"
                  onClick={() => {
                    doc.setPrintPageLayout(layout);
                    if (globalParams) doc.setGlobalScoreParams(globalParams);
                    onDocumentMutated();
                    setStatus("Saved Print/Page Layout & Global Score Parameters.");
                  }}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                >
                  Save Print &amp; Page Layout
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px]"
                >
                  Print Score…
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Tab 2: Track Staff Style & 4 Polyphonic Voices ── */}
        {tab === "staff" && (
          <div className="space-y-3">
            {!staffStyle ? (
              <div className="rounded border border-notator-border p-4 text-center text-notator-text-dim">
                Select an occupied track to edit its Staff Style &amp; 4-Voice assignment.
              </div>
            ) : (
              <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2.5">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Upper Key Sig
                    <select
                      value={staffStyle.upperKey}
                      onChange={(e) =>
                        setStaffStyle({
                          ...staffStyle,
                          upperKey: Number(e.target.value),
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                    >
                      {KEY_SIGNATURES.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Lower Key Sig
                    <select
                      value={staffStyle.lowerKey}
                      onChange={(e) =>
                        setStaffStyle({
                          ...staffStyle,
                          lowerKey: Number(e.target.value),
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                    >
                      {KEY_SIGNATURES.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Split Point ({midiPitchName(staffStyle.splitPointMidi)})
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={staffStyle.splitPointMidi}
                      onChange={(e) =>
                        setStaffStyle({
                          ...staffStyle,
                          splitPointMidi: Number(e.target.value) & 0x7f,
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Display Quantize
                    <input
                      type="number"
                      min={0}
                      max={31}
                      value={staffStyle.displayQuantize}
                      onChange={(e) =>
                        setStaffStyle({
                          ...staffStyle,
                          displayQuantize: Number(e.target.value),
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-3 text-[10px]">
                  {(
                    [
                      ["splitEnabled", "Piano Split Staff"],
                      ["drumStaff", "Drum Staff"],
                      ["interpretation", "Interpretation"],
                      ["showRests", "Show Rests"],
                      ["noOverlap", "No Overlap"],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={staffStyle[k]}
                        onChange={(e) =>
                          setStaffStyle({ ...staffStyle, [k]: e.target.checked })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-1.5 border-t border-notator-border/40 pt-2">
                  <div className="text-[9px] font-bold uppercase text-notator-text-dim">
                    4 Polyphonic Voices (CR3.RSC Tree 9)
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {staffStyle.voices.map((v, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center gap-2 rounded border border-notator-border/50 bg-notator-bg/70 px-2 py-1.5 text-[10px]"
                      >
                        <label className="flex items-center gap-1 font-bold text-notator-cyan">
                          <input
                            type="checkbox"
                            checked={v.enabled}
                            onChange={(e) => {
                              const next = structuredClone(staffStyle);
                              next.voices[idx].enabled = e.target.checked;
                              setStaffStyle(next);
                            }}
                          />
                          V{idx + 1}
                        </label>
                        <label className="flex items-center gap-1 text-[9px] text-notator-text-dim">
                          Ch
                          <input
                            type="number"
                            min={0}
                            max={16}
                            value={v.channel}
                            onChange={(e) => {
                              const next = structuredClone(staffStyle);
                              next.voices[idx].channel = Number(e.target.value);
                              setStaffStyle(next);
                            }}
                            className="w-11 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[10px] tabular-nums"
                          />
                        </label>
                        <select
                          aria-label={`Stem direction for voice ${idx + 1}`}
                          value={v.stemDir}
                          onChange={(e) => {
                            const next = structuredClone(staffStyle);
                            next.voices[idx].stemDir = e.target
                              .value as StemDirection;
                            setStaffStyle(next);
                          }}
                          className="rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px]"
                        >
                          <option value="auto">Stem Auto</option>
                          <option value="up">Stem Up</option>
                          <option value="down">Stem Down</option>
                          <option value="hide">Hide Stem</option>
                        </select>
                        <label className="flex items-center gap-1 text-[9px]">
                          <input
                            type="checkbox"
                            checked={v.showRests}
                            onChange={(e) => {
                              const next = structuredClone(staffStyle);
                              next.voices[idx].showRests = e.target.checked;
                              setStaffStyle(next);
                            }}
                          />
                          Rests
                        </label>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  id="btn-save-staff-style"
                  onClick={() => {
                    doc.setTrackStaffStyle(patternIndex, selectedTrack, staffStyle);
                    onDocumentMutated();
                    setStatus(`Saved Staff Style & 4 Voices for P${patternIndex} T${selectedTrack + 1}.`);
                  }}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                >
                  Apply Staff Style
                </button>
              </div>
            )}
          </div>
        )}

        {/* ── Tab 3: Score Fonts & Font Styles ── */}
        {tab === "fonts" && (
          <div className="space-y-3">
            {!fonts || !fontStyles ? (
              <div className="rounded border border-notator-border p-4 text-center text-notator-text-dim">
                Slot 7 Score Fonts &amp; Styles are not present in this song.
              </div>
            ) : (
              <>
                <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
                  <div className="flex items-center gap-2">
                    <label className="text-[9px] uppercase text-notator-text-dim shrink-0">
                      Font Directory
                    </label>
                    <input
                      type="text"
                      value={fonts.directory}
                      onChange={(e) =>
                        setFonts({ ...fonts, directory: e.target.value })
                      }
                      className="flex-1 rounded border border-notator-border bg-notator-bg px-2 py-0.5 font-mono text-[10px]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {fonts.slots.map((slot, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-1 rounded border border-notator-border/40 bg-notator-bg/60 p-1"
                      >
                        <input
                          type="checkbox"
                          checked={slot.active}
                          onChange={(e) => {
                            const next = structuredClone(fonts);
                            next.slots[i].active = e.target.checked;
                            setFonts(next);
                          }}
                        />
                        <input
                          type="text"
                          value={slot.filename}
                          onChange={(e) => {
                            const next = structuredClone(fonts);
                            next.slots[i].filename = e.target.value;
                            setFonts(next);
                          }}
                          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-notator-text outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="max-h-48 overflow-y-auto rounded border border-notator-border bg-notator-bg">
                  <table className="w-full text-left text-[10px]">
                    <thead className="sticky top-0 bg-notator-surface text-[9px] uppercase text-notator-text-dim">
                      <tr>
                        <th className="px-2 py-1">Style</th>
                        <th className="px-2 py-1">Screen Font / Scale</th>
                        <th className="px-2 py-1">Print Font / Scale</th>
                        <th className="px-2 py-1">Alt Font / Scale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fontStyles.styles.map((st, idx) => (
                        <tr
                          key={idx}
                          className="border-t border-notator-border/30"
                        >
                          <td className="px-2 py-0.5 font-bold text-notator-cyan">
                            #{idx}
                          </td>
                          {([0, 1, 2] as const).map((tier) => (
                            <td key={tier} className="px-2 py-0.5">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={7}
                                  value={st.fontSlots[tier]}
                                  onChange={(e) => {
                                    const next = structuredClone(fontStyles);
                                    next.styles[idx].fontSlots[tier] =
                                      Number(e.target.value) & 7;
                                    setFontStyles(next);
                                  }}
                                  className="w-10 rounded border border-notator-border bg-notator-surface px-1 text-[9px] tabular-nums"
                                />
                                <select
                                  aria-label={`Font scale for style ${idx + 1}, tier ${tier + 1}`}
                                  value={st.scales[tier]}
                                  onChange={(e) => {
                                    const next = structuredClone(fontStyles);
                                    next.styles[idx].scales[tier] = e.target
                                      .value as FontScale;
                                    setFontStyles(next);
                                  }}
                                  className="rounded border border-notator-border bg-notator-surface px-1 text-[9px]"
                                >
                                  {FONT_SCALES.map((sc) => (
                                    <option key={sc.value} value={sc.value}>
                                      {sc.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    doc.setScoreFonts(fonts);
                    doc.setScoreFontStyles(fontStyles);
                    onDocumentMutated();
                    setStatus("Saved Score Fonts & 16 Font Styles to Slot 7.");
                  }}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                >
                  Save Fonts &amp; Styles
                </button>
              </>
            )}
          </div>
        )}

        {/* ── Tab 4: Single-Note Attributes (SUP16.RSC) & Symbol Offsets ── */}
        {tab === "notes" && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="max-h-56 overflow-y-auto rounded border border-notator-border bg-notator-bg p-1 space-y-0.5">
                <div className="px-1.5 py-0.5 text-[9px] font-bold uppercase text-notator-text-dim">
                  Track Notes ({noteEvents.length})
                </div>
                {noteEvents.slice(0, 150).map((ev) => (
                  <button
                    key={ev.index}
                    type="button"
                    onClick={() => handleSelectNote(ev.index)}
                    className={`flex w-full items-center justify-between rounded px-2 py-0.5 text-left text-[10px] tabular-nums ${
                      selectedEventIdx === ev.index
                        ? "bg-notator-accent text-white"
                        : "text-notator-text hover:bg-notator-surface"
                    }`}
                  >
                    <span>
                      #{ev.index} {midiPitchName(ev.data1)}
                    </span>
                    <span className="text-[9px] opacity-80">t:{ev.tick}</span>
                  </button>
                ))}
                {noteEvents.length === 0 && (
                  <div className="p-2 text-[10px] text-notator-text-dim">
                    No NoteOn events in track.
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
                {!noteAttrs || selectedEventIdx === null ? (
                  <div className="p-4 text-center text-notator-text-dim">
                    Select a note on the left to inspect its Notator Single-Note Attributes &amp; N-Tuplet fields.
                  </div>
                ) : (
                  <>
                    <div className="text-[10px] font-bold uppercase text-notator-cyan">
                      Note Event #{selectedEventIdx} — SUP16.RSC Tree 30
                      {ghostSlot >= 16 && (
                        <span className="ml-1.5 text-[9px] text-notator-amber">
                          (Ghost → P{effectivePat} T{effectiveTrk + 1})
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Enharmonic Shift
                        <select
                          value={
                            noteAttrs.enharmonicShift == null
                              ? "auto"
                              : String(noteAttrs.enharmonicShift)
                          }
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              enharmonicShift:
                                e.target.value === "auto"
                                  ? null
                                  : Number(e.target.value),
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="auto">Auto</option>
                          <option value="-2">-2 (Double Flat)</option>
                          <option value="-1">-1 (Flat)</option>
                          <option value="0">0 (Natural)</option>
                          <option value="1">+1 (Sharp)</option>
                          <option value="2">+2 (Double Sharp)</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Stem Dir
                        <select
                          value={noteAttrs.stemDir}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              stemDir: e.target.value as StemDirection,
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="auto">Auto</option>
                          <option value="up">Up</option>
                          <option value="down">Down</option>
                          <option value="hide">Hide</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Beam Mode
                        <select
                          value={noteAttrs.beamMode}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              beamMode: e.target.value as BeamMode,
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="auto">Auto</option>
                          <option value="beamOn">Beam On</option>
                          <option value="breakBeam">Break Beam</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Notehead (0–15)
                        <input
                          type="number"
                          min={0}
                          max={15}
                          value={noteAttrs.notehead}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              notehead: Number(e.target.value) & 0x0f,
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Gate Artic (0–3)
                        <input
                          type="number"
                          min={0}
                          max={3}
                          value={noteAttrs.gateArticulation}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              gateArticulation: Number(e.target.value) & 3,
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        X Offset
                        <input
                          type="number"
                          min={-64}
                          max={63}
                          value={noteAttrs.xOffset ?? 0}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              xOffset: Number(e.target.value),
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                    </div>

                    {/* N-Tuplet + flags */}
                    <div className="flex flex-wrap items-center gap-3 border-t border-notator-border/40 pt-1.5 text-[10px]">
                      <label className="flex items-center gap-1 font-bold text-notator-amber">
                        <input
                          type="checkbox"
                          checked={noteAttrs.ntupletEnabled}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              ntupletEnabled: e.target.checked,
                            })
                          }
                        />
                        N-Tuplet
                      </label>
                      <label className="flex items-center gap-1 text-[9px]">
                        Count
                        <input
                          type="number"
                          min={0}
                          max={15}
                          value={noteAttrs.ntupletCount}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              ntupletCount: Number(e.target.value) & 15,
                            })
                          }
                          className="w-11 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[9px]">
                        Base Dur
                        <input
                          type="number"
                          min={0}
                          max={15}
                          value={noteAttrs.ntupletBaseDur}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              ntupletBaseDur: Number(e.target.value) & 15,
                            })
                          }
                          className="w-11 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={noteAttrs.syncopation}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              syncopation: e.target.checked,
                            })
                          }
                        />
                        Syncopation
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={noteAttrs.courtesyFlag}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              courtesyFlag: e.target.checked,
                            })
                          }
                        />
                        Courtesy Acc.
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={noteAttrs.miniatureSize}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              miniatureSize: e.target.checked,
                            })
                          }
                        />
                        Cue Size
                      </label>
                    </div>

                    <button
                      type="button"
                      id="btn-save-note-attrs"
                      onClick={() => {
                        doc.setNoteAttributes(
                          effectivePat,
                          effectiveTrk,
                          selectedEventIdx,
                          noteAttrs,
                        );
                        onDocumentMutated();
                        setStatus(`Saved Single-Note Attributes for event #${selectedEventIdx}.`);
                      }}
                      className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                    >
                      Save Note Attributes
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Score Symbols Offset & Font Style Editor */}
            {symbols.length > 0 && (
              <div className="rounded border border-notator-border bg-notator-bg">
                <div className="border-b border-notator-border bg-notator-surface px-2.5 py-1 text-[9px] font-bold uppercase text-notator-text-dim">
                  Track Graphic Symbols ({symbols.length}) — X/Y Offsets &amp; Font Style
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-notator-border/30">
                  {symbols.slice(0, 50).map((sym) => (
                    <div
                      key={sym.index}
                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 text-[10px]"
                    >
                      <span className="truncate font-mono text-[9px]">
                        t:{sym.tick} {sym.kind}
                        {sym.text ? ` "${sym.text}"` : ""}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <label className="flex items-center gap-1 text-[9px] text-notator-text-dim">
                          X
                          <input
                            type="number"
                            min={-64}
                            max={63}
                            defaultValue={sym.xOffset ?? 0}
                            onBlur={(e) => {
                              doc.setSymbolOffset(
                                effectivePat,
                                effectiveTrk,
                                sym.index,
                                Number(e.target.value),
                                sym.yOffset ?? 0,
                              );
                              onDocumentMutated();
                              setStatus(`Updated symbol #${sym.index} offset.`);
                            }}
                            className="w-12 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px] tabular-nums"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-[9px] text-notator-text-dim">
                          Y
                          <input
                            type="number"
                            min={-64}
                            max={63}
                            defaultValue={sym.yOffset ?? 0}
                            onBlur={(e) => {
                              doc.setSymbolOffset(
                                effectivePat,
                                effectiveTrk,
                                sym.index,
                                sym.xOffset ?? 0,
                                Number(e.target.value),
                              );
                              onDocumentMutated();
                              setStatus(`Updated symbol #${sym.index} offset.`);
                            }}
                            className="w-12 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px] tabular-nums"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-[9px] text-notator-text-dim">
                          Font
                          <input
                            type="number"
                            min={0}
                            max={15}
                            defaultValue={sym.fontStyle ?? 0}
                            onBlur={(e) => {
                              doc.setSymbolFontStyle(
                                effectivePat,
                                effectiveTrk,
                                sym.index,
                                Number(e.target.value) & 0x0f,
                              );
                              onDocumentMutated();
                              setStatus(`Updated symbol #${sym.index} font style.`);
                            }}
                            className="w-10 rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-[9px] tabular-nums"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
