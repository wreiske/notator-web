"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { STAFF_EMPTY, STAFF_VOCAL, STAFF_BRACE, STAFF_BRACKET, STAFF_HIDDEN, STAFF_JOIN, staffSteps } from "@/lib/score/staff-layout";
import { CLEFS, DISPLAY_FORMATS, NOTEHEADS } from "@/lib/score/notation";
import { SymbolInspector, type SymbolSelection } from "@/components/score/ScoreSymbolControls";
import { MarkIcon } from "@/components/score/NoteMarkGlyph";
import { labels as signNames } from "@/lib/score/articulation";
import { NoteheadGlyph } from "@/components/score/NoteheadGlyph";
import { triggerDownload } from "@/lib/notator/download";
import type {
  BeamMode,
  EventInfo,
  FontScale,
  GdosFont,
  GlobalScoreParams,
  PageNumberAlign,
  PrinterAdaptation,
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
import { parseGdosFont, type SonDocument } from "@/lib/son-parser/wasm-adapter";
import { midiNoteName as midiPitchName } from "@/lib/notator/format";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

export type ScoreLayoutTab = "print" | "printer" | "staff" | "fonts" | "notes";

type EscSeqKey = "startPrint" | "startPage" | "startLine" | "endLine" | "endPage" | "exitPrint";

const ESC_SEQUENCES: { key: EscSeqKey; label: string }[] = [
  { key: "startPrint", label: "START PRINT" },
  { key: "startPage", label: "START PAGE" },
  { key: "startLine", label: "START LINE" },
  { key: "endLine", label: "END LINE" },
  { key: "endPage", label: "END PAGE" },
  { key: "exitPrint", label: "EXIT PRINT" },
];

const DEFAULT_NEC_P6_ADAPTATION: PrinterAdaptation = {
  name: "NEC P6 default adaptation (24 pin dot matrix)",
  width: 1440,
  length: 1980,
  printerType: "pin24",
  widthLowHighByte: true,
  horRepeat: 0,
  skipTwoSteps: false,
  reverseDots: false,
  version: 1,
  microFeeds: 0,
  singlePaper: false,
  speeder: true,
  fixedFont: 0,
  startPrint: [13, 27, 51, 24, ...Array(12).fill(-1)],
  startPage: Array(16).fill(-1),
  startLine: [27, 42, 39, ...Array(13).fill(-1)],
  endLine: [13, 10, ...Array(14).fill(-1)],
  endPage: [12, ...Array(15).fill(-1)],
  exitPrint: Array(16).fill(-1),
  slmCopy: 1,
  slmDev: 7,
  slmFmt: 0,
};

function formatEscCell(val: number, fmt: "dec" | "hex" | "ascii"): string {
  if (val < 0) return "--";
  if (fmt === "hex") return val.toString(16).toUpperCase().padStart(2, "0");
  if (fmt === "ascii") return val >= 32 && val <= 126 ? String.fromCharCode(val) : ".";
  return String(val);
}

function parseEscCell(raw: string, fmt: "dec" | "hex" | "ascii"): number | null {
  const t = raw.trim();
  if (!t || t === "--" || t === "-1") return -1;
  if (fmt === "hex") {
    const n = Number.parseInt(t, 16);
    return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
  }
  if (fmt === "ascii") {
    if (t.length === 1) return t.charCodeAt(0) & 0xff;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
  }
  const n = Number(t);
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
}

interface ScoreLayoutDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  initialTab?: ScoreLayoutTab;
  initialEvent?: number;
  localFonts: Record<string,GdosFont>;
  onFontLoaded: (filename: string, font: GdosFont)=>void;
  onDocumentMutated: (change?:"music"|"notation") => void;
  onPrint: (layout: PrintPageLayout, graphics?: GlobalScoreParams) => void;
  onPrintSingleTracks?: (layout: PrintPageLayout, graphics?: GlobalScoreParams) => void;
  onClose: () => void;
}

const REPEAT_SCOPES: { value: ScoreRepeatScope; label: string }[] = [
  { value: "none", label: "None" },
  { value: "firstPage", label: "Start of score" },
  { value: "firstStave", label: "Start of each page" },
  { value: "allStaves", label: "Every system" },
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

function ListPager({ count, page, onPage }: { count: number; page: number; onPage: (page: number) => void }) {
  if (count <= 100) return null;
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between gap-1 bg-notator-surface p-1 text-[10px]">
      <button className="notator-btn px-2" type="button" disabled={!page} onClick={() => onPage(page-1)}>Prev</button>
      <span>{page * 100 + 1}–{Math.min(count, (page + 1) * 100)}</span>
      <button className="notator-btn px-2" type="button" disabled={(page + 1) * 100 >= count} onClick={() => onPage(page+1)}>Next</button>
    </div>
  );
}

export function ScoreLayoutDialog({
  open,
  doc,
  song,
  patternIndex,
  selectedTrack,
  initialTab = "print",
  initialEvent,
  localFonts,onFontLoaded,
  onDocumentMutated,
  onPrint,
  onPrintSingleTracks,
  onClose,
}: ScoreLayoutDialogProps) {
  const [tab, setTab] = useState<ScoreLayoutTab>(initialTab);
  const [status, setStatus] = useState<string | null>(null);
  const printerFile = useRef<HTMLInputElement>(null);
  const fontFile = useRef<HTMLInputElement>(null);
  const fontSlot = useRef(0);
  const [detectFontOrder, setDetectFontOrder] = useState(false);
  const attachFont = async (file: File, index: number) => {
    try {
      const filename=file.name.toUpperCase();
      if(!/^[^\\/:]{1,8}\.FNT$/i.test(filename)) throw new Error("Choose a GDOS font with an Atari 8.3 filename.");
      if(file.size>1052672) throw new Error("Select a GDOS font up to 1 MiB.");
      const data=await parseGdosFont(new Uint8Array(await file.arrayBuffer()),!detectFontOrder);
      if(!fontFile.current)return;
      onFontLoaded(filename,data);
      setFonts(current=>{
        if(!current)return current;
        const next=structuredClone(current);
        next.slots[index].active=true;
        next.slots[index].filename=filename;
        return next;
      });
      setStatus(`Loaded ${data.name||filename}, ${data.points} pt. Save to keep this slot assignment in the song.`);
    }catch(err) {
      setStatus(err instanceof Error?err.message:"Could not decode this GDOS font.");
    }
  };

  const [layout, setLayout] = useState<PrintPageLayout | null>(null);
  const [adaptation, setAdaptation] = useState<PrinterAdaptation>(DEFAULT_NEC_P6_ADAPTATION);
  const [escFmt, setEscFmt] = useState<"dec" | "hex" | "ascii">("hex");
  const [activeEscCell, setActiveEscCell] = useState<number>(-1);
  const scoreDpi = layout?.imgPrinter?.dpi ?? layout?.pagePrinter?.dpi ?? 180;
  const [globalParams, setGlobalParams] = useState<GlobalScoreParams | null>(null);
  const [staffStyle, setStaffStyle] = useState<TrackStaffStyle | null>(null);
  const [fonts, setFonts] = useState<ScoreFonts | null>(null);
  const [fontStyles, setFontStyles] = useState<ScoreFontStyles | null>(null);

  // Notes & Symbols inspector
  const [notePage, setNotePage] = useState(0);
  const [selection,setSelection]=useState<SymbolSelection|null>(null);
  const [symbolPage, setSymbolPage] = useState(0);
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
  const symbols = useMemo(()=>{
    const repeats=doc.trackScoreMetadata(patternIndex,selectedTrack)?.repeats??[];
    return [...(activeTrack?.symbols ?? []), ...repeats.map(s=>({...s,global:true}))].sort((a,b)=>a.tick-b.tick);
  },[activeTrack,doc,patternIndex,selectedTrack]);

  const reloadAll = () => {
    try {
      setLayout(doc.printPageLayout());
    } catch {
      setLayout(null);
    }
    try {
      setAdaptation(doc.printerAdaptation());
    } catch {
      setAdaptation(DEFAULT_NEC_P6_ADAPTATION);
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
        const firstIdx = evs.find((ev) => ev.index === initialEvent)?.index ?? evs[0].index;
        setNotePage(Math.floor(evs.findIndex(ev => ev.index === firstIdx) / 100));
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
  }, [open, initialTab, initialEvent, patternIndex, selectedTrack, effectivePat, effectiveTrk]);

  const importPrinter = async (file: File) => {
    try {
      if (file.size !== 312 && file.size !== 464) {
        throw new Error("Select a 312 or 464 byte Notator printer adaptation (.PRT).");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!printerFile.current) return;
      doc.loadPrt(bytes);
      const { printerAdaptationName, printerType, imgPrinter, pagePrinter } = doc.printPageLayout();
      setLayout((draft) => draft && { ...draft, printerAdaptationName, printerType, imgPrinter, pagePrinter });
      try {
        setAdaptation(doc.printerAdaptation());
      } catch {
        // Keep previous if unavailable.
      }
      onDocumentMutated("notation");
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
      title="Score settings"
      subtitle={`Pattern ${patternIndex} · Track ${selectedTrack + 1}${activeTrack?.name ? " · " + activeTrack.name : ""}`}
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
            { value: "printer", label: "Printer Adapt.", id: "tab-score-printer" },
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
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px]">
                {([
                  ["flag3e8","Use right limit"],["flag3e9","Print header"],["flag3efBit6","First track header"],
                  ["barNumbersOn","Bar numbers"],["pageNumbersOn","Page numbers"],
                  ["flag3efBit0On","Track names"],["flag3efBit1","Justify last line"],
                ] as const).map(([field,label])=>
                  <label key={field} className="flex items-center gap-1">
                    <input type="checkbox" checked={layout[field]}
                      onChange={e=>setLayout({...layout,[field]:e.target.checked})}/>
                    {label}
                  </label>)}
                <label className="flex items-center gap-1">
                  Bars per line
                  <select className="rounded border border-notator-border bg-notator-bg p-1" value={layout.barsOrSize3ef}
                    onChange={e=>setLayout({...layout,barsOrSize3ef:Number(e.target.value)})}>
                    <option value={0}>Automatic</option>
                    {Array.from({length:15},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Start (file ticks)
                  <input
                    type="number"
                    min={-7680} max={1040880}
                    value={layout.rangeStart}
                    onChange={(e) =>
                      setLayout({ ...layout, rangeStart: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  End (file ticks)
                  <input
                    type="number"
                    min={-7680} max={1040880}
                    value={layout.rangeEnd}
                    onChange={(e) =>
                      setLayout({ ...layout, rangeEnd: Number(e.target.value) })
                    }
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                  Bar step (0 = line starts)
                  <input
                    type="number"
                    min={0}
                    max={100}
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
                    min={-9999} max={9999}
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
                    min={0} max={127}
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
                  Left margin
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
                  Right margin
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
                  <button
                    className="notator-btn border-notator-cyan/60 bg-notator-cyan/10 px-3 py-1 text-notator-cyan"
                    type="button"
                    onClick={() => setTab("printer")}
                  >
                    Edit Printer Adaptation…
                  </button>
                  {layout.pagePrinter && (
                    <span className="text-notator-text-muted">
                      {layout.pagePrinter.width} × {layout.pagePrinter.height} dots.
                      {" "}Use IMG / PDF → Song printer for this layout.
                    </span>
                  )}
                </div>
              </div>

              {globalParams && (
                <div className="grid grid-cols-2 gap-2 border-t border-notator-border/40 pt-2 sm:grid-cols-4">
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Minimum note distance
                    <input
                      type="number"
                      min={1}
                      max={2000}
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
                    Common time (4/4)
                  </label>
                  <label className="flex items-center gap-1.5 pt-3 text-[10px]">
                    <input
                      type="checkbox"
                      checked={globalParams.flag1}
                      onChange={(e) =>
                        setGlobalParams({ ...globalParams, flag1: e.target.checked })
                      }
                    />
                    Cut time (2/2)
                  </label>
                  <label className="flex items-center gap-1.5 pt-3 text-[10px]">
                    <input
                      type="checkbox"
                      checked={globalParams.flag4}
                      onChange={(e) =>
                        setGlobalParams({ ...globalParams, flag4: e.target.checked })
                      }
                    />
                    Alternate repeat sign
                  </label>
                  {([["nibbleA","Slur thickness"],["nibbleB","Slope factor"],["nibbleC","Minimum slope"],["nibbleD","Maximum slope"]] as const)
                    .map(([field,label])=><label key={field} className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                      {label}
                      <input type="number" min={field==="nibbleB"?1:0} max={15} value={globalParams[field]}
                        onChange={e=>setGlobalParams({...globalParams,[field]:Math.max(field==="nibbleB"?1:0,Math.min(15,Number(e.target.value)))})}
                        className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"/>
                    </label>)}
                  <p className="col-span-full text-[10px] leading-relaxed text-notator-text-dim">
                    Beams stay level below the minimum slope. Increase the factor for steeper beams or set the maximum to zero for flat beams.
                  </p>

                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  id="btn-save-print-layout"
                  onClick={() => {
                    // The legacy global block overlaps rangeEnd and page flags.
                    if (globalParams) doc.setGlobalScoreParams(globalParams);
                    doc.setPrintPageLayout(layout);
                    onDocumentMutated("notation");
                    setStatus("Saved Print/Page Layout & Global Score Parameters.");
                  }}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                >
                  Save Print &amp; Page Layout
                </button>
                <button
                  type="button"
                  id="btn-print-layout-draft"
                  onClick={() => {
                    try {
                      if (layout.flag3e8 && layout.rangeEnd<=layout.rangeStart) {
                        throw new Error("The right limit must be after the left limit.");
                      }
                      onPrint(layout, globalParams ?? undefined);
                    } catch (err) {
                      setStatus(err instanceof Error ? err.message : "Could not prepare the score.");
                    }
                  }}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px]"
                >
                  Print Score…
                </button>
                {onPrintSingleTracks && (
                  <button
                    type="button"
                    id="btn-print-layout-single-tracks"
                    onClick={() => {
                      try {
                        if (layout.flag3e8 && layout.rangeEnd <= layout.rangeStart) {
                          throw new Error("The right limit must be after the left limit.");
                        }
                        onPrintSingleTracks(layout, globalParams ?? undefined);
                      } catch (err) {
                        setStatus(err instanceof Error ? err.message : "Could not print single tracks.");
                      }
                    }}
                    className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px]"
                  >
                    Print Single Tracks…
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── Tab 1b: Slot 6 Printer Adaptation Editor (CR3 Tree 3) ── */}
        {tab === "printer" && (
          <div className="space-y-3 rounded border border-notator-border/70 bg-notator-surface/40 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px] font-bold uppercase text-notator-text-dim">
                Printer Adaptation Page (Slot 6 · CR3 Tree 3)
              </div>
              <div className="flex items-center gap-1.5 text-[10px]">
                <span>Display:</span>
                {(["dec", "hex", "ascii"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={escFmt === f}
                    onClick={() => setEscFmt(f)}
                    className={`rounded border px-2 py-0.5 font-mono uppercase ${
                      escFmt === f
                        ? "border-notator-cyan bg-notator-cyan/15 text-notator-cyan font-bold"
                        : "border-notator-border bg-notator-bg text-notator-text-dim"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="col-span-2 flex flex-col gap-0.5 text-[9px] text-notator-text-dim sm:col-span-3">
                Adaptation Name (60 chars)
                <input
                  type="text"
                  maxLength={60}
                  value={adaptation.name}
                  onChange={(e) => setAdaptation({ ...adaptation, name: e.target.value })}
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 font-mono text-[10px]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                DOTS / Type
                <select
                  value={adaptation.printerType}
                  onChange={(e) =>
                    setAdaptation({ ...adaptation, printerType: e.target.value as PrinterType })
                  }
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                >
                  {PRINTER_TYPES.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                WIDTH (dots)
                <input
                  type="number"
                  min={0}
                  max={30000}
                  value={adaptation.width}
                  onChange={(e) => setAdaptation({ ...adaptation, width: Number(e.target.value) || 0 })}
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                LENGTH (dots)
                <input
                  type="number"
                  min={0}
                  max={9999}
                  value={adaptation.length}
                  onChange={(e) => setAdaptation({ ...adaptation, length: Number(e.target.value) || 0 })}
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                HOR. REPEAT (1..4x)
                <select
                  value={adaptation.horRepeat}
                  onChange={(e) => setAdaptation({ ...adaptation, horRepeat: Number(e.target.value) })}
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                >
                  {[0, 1, 2, 3].map((v) => (
                    <option key={v} value={v}>
                      {v} ({v + 1}x)
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                MICRO-FEEDS (passes)
                <select
                  value={adaptation.microFeeds}
                  onChange={(e) => setAdaptation({ ...adaptation, microFeeds: Number(e.target.value) })}
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                >
                  {[0, 1, 2, 3].map((v) => (
                    <option key={v} value={v}>
                      {v} ({v + 1} pass)
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                FIXED FONT (grid dpi)
                <select
                  value={adaptation.fixedFont}
                  onChange={(e) => setAdaptation({ ...adaptation, fixedFont: Number(e.target.value) })}
                  className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                >
                  <option value={0}>Auto</option>
                  <option value={1}>72 dpi</option>
                  <option value={2}>180 dpi</option>
                  <option value={3}>300 dpi</option>
                </select>
              </label>

              <div className="col-span-2 flex flex-wrap items-center gap-3 text-[10px] sm:col-span-3">
                {(
                  [
                    ["speeder", "SPEEDER"],
                    ["skipTwoSteps", "SKIP 2.STEPS"],
                    ["reverseDots", "REVERSE DOTS"],
                    ["singlePaper", "SINGLE PAPER"],
                    ["widthLowHighByte", "+ WIDTH LO/HI"],
                  ] as const
                ).map(([k, lbl]) => (
                  <label key={k} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={adaptation[k]}
                      onChange={(e) => setAdaptation({ ...adaptation, [k]: e.target.checked })}
                    />
                    {lbl}
                  </label>
                ))}
              </div>
            </div>

            {adaptation.printerType === "laser" && (
              <div className="grid grid-cols-3 gap-2 rounded border border-notator-border/50 bg-notator-bg/40 p-2 text-[9px] text-notator-text-dim">
                <label className="flex flex-col gap-0.5">
                  SLM COPY
                  <input
                    type="number"
                    min={1}
                    max={255}
                    value={adaptation.slmCopy}
                    onChange={(e) => setAdaptation({ ...adaptation, slmCopy: Number(e.target.value) || 1 })}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  SLM DEV (ACSI)
                  <input
                    type="number"
                    min={0}
                    max={7}
                    value={adaptation.slmDev}
                    onChange={(e) => setAdaptation({ ...adaptation, slmDev: Number(e.target.value) || 0 })}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  SLM FMT
                  <select
                    value={adaptation.slmFmt}
                    onChange={(e) => setAdaptation({ ...adaptation, slmFmt: Number(e.target.value) })}
                    className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px]"
                  >
                    <option value={0}>0: A4 (2336x3386)</option>
                    <option value={1}>1: STD (2400x4080)</option>
                    <option value={2}>2: LETTER (2400x3180)</option>
                  </select>
                </label>
              </div>
            )}

            <div
              tabIndex={0}
              role="region"
              aria-label="Printer command sequences"
              className="overflow-x-auto rounded border border-notator-border/60 bg-notator-bg p-2"
            >
              <table className="w-full font-mono text-[10px] tabular-nums">
                <thead>
                  <tr className="text-left text-[9px] text-notator-text-dim">
                    <th className="pr-2 py-0.5">Sequence</th>
                    {Array.from({ length: 16 }, (_, c) => (
                      <th key={c} className="px-0.5 py-0.5 text-center">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ESC_SEQUENCES.map(({ key, label: rowLabel }) => (
                    <tr key={key} className="border-t border-notator-border/20">
                      <td className="pr-2 py-0.5 whitespace-nowrap font-bold text-notator-cyan">
                        {rowLabel}
                      </td>
                      {adaptation[key].map((val, colIdx) => (
                        <td key={colIdx} className="p-0.5">
                          <input
                            type="text"
                            aria-label={`${rowLabel} byte ${colIdx}`}
                            defaultValue={formatEscCell(val, escFmt)}
                            key={`${key}-${colIdx}-${escFmt}-${val}`}
                            onFocus={() => setActiveEscCell(val)}
                            onBlur={(e) => {
                              const parsed = parseEscCell(e.target.value, escFmt);
                              if (parsed === null || parsed === val) {
                                e.target.value = formatEscCell(val, escFmt);
                                return;
                              }
                              const nextSeq = [...adaptation[key]];
                              nextSeq[colIdx] = parsed;
                              setAdaptation({ ...adaptation, [key]: nextSeq });
                              setActiveEscCell(parsed);
                            }}
                            className="w-7 rounded border border-notator-border/60 bg-notator-surface px-0.5 py-0.5 text-center text-[10px] text-notator-text focus:border-notator-cyan"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <span className="font-mono text-notator-text-dim">
                {activeEscCell < 0
                  ? "VALUE: empty (-- / 0xFFFF)"
                  : `DEC ${String(activeEscCell).padStart(3, " ")} · HEX $${activeEscCell.toString(16).toUpperCase().padStart(2, "0")} · ASCII '${activeEscCell >= 32 && activeEscCell <= 126 ? String.fromCharCode(activeEscCell) : "."}'`}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAdaptation(DEFAULT_NEC_P6_ADAPTATION);
                    setStatus("Loaded NEC P6 default into adaptation draft.");
                  }}
                  className="notator-btn rounded border-notator-border bg-notator-bg px-2.5 py-1 text-[10px]"
                >
                  Reset NEC P6
                </button>
                <button
                  type="button"
                  onClick={() => {
                    doc.setPrinterAdaptation(adaptation);
                    reloadAll();
                    onDocumentMutated("notation");
                    setStatus(`Saved Slot 6 Printer Adaptation ("${adaptation.name}").`);
                  }}
                  className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
                >
                  Apply Printer Adaptation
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
                        <option key={v} value={v + 7}>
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
                        <option key={v} value={v + 7}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Split Point ({midiPitchName(staffStyle.splitPointMidi)})
                    <input
                      type="number"
                      min={32}
                      max={95}
                      value={staffStyle.splitPointMidi}
                      onChange={(e) =>
                        setStaffStyle({
                          ...staffStyle,
                          splitPointMidi: Math.min(95, Math.max(32, Number(e.target.value))),
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                    Display quantize
                    <select
                      value={staffStyle.displayQuantize}
                      onChange={(e) => setStaffStyle({ ...staffStyle, displayQuantize: Number(e.target.value) })}
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px]"
                    >
                      {DISPLAY_FORMATS.map((label, i) => <option key={i} value={i}>{label}</option>)}
                    </select>
                  </label>
                  {(["upper", "lower"] as const).map(part => {
                    const clef = part === "upper" ? "upperClef" : "lowerClef";
                    const transpose = part === "upper" ? "upperTranspose" : "lowerTranspose";
                    const name = part === "upper" ? "Upper" : "Lower";
                    return (
                      <div key={part} className="col-span-2 grid grid-cols-2 gap-2 text-[10px] text-notator-text-dim">
                        <label className="flex flex-col">
                          {name} clef
                          <select value={staffStyle[clef]}
                            onChange={e => setStaffStyle({ ...staffStyle, [clef]: Number(e.target.value) })}
                            className="rounded border border-notator-border bg-notator-bg px-1.5 py-1"
                          >
                            {CLEFS.map((def,i) => <option key={i} value={i}>{def.label}</option>)}
                          </select>
                        </label>
                        <label className="flex flex-col">
                          {name} transpose
                          <input type="number" min={-96} max={96} value={staffStyle[transpose]}
                            onChange={e => setStaffStyle({ ...staffStyle, [transpose]: Math.max(-96, Math.min(96, Number(e.target.value))) })}
                            className="rounded border border-notator-border bg-notator-bg px-1.5 py-1" />
                        </label>
                      </div>
                    );
                  })}
                </div>

                <fieldset className="space-y-2 border-y border-notator-border/60 py-2 text-[11px]">
                  <legend className="pr-2 font-semibold">Staff size and spacing</legend>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="flex flex-col gap-1">
                      Size
                      <select value={staffStyle.raw25 & 3}
                        className="notator-piano-roll-select"
                        onChange={e=>setStaffStyle({...staffStyle,raw25:(staffStyle.raw25 & ~3)|Number(e.target.value)})}>
                        {staffSteps(scoreDpi).map((step,i)=>
                          <option key={i} value={i}>{i===0?"Standard":i===1?"Small":"Size "+(i+1)} · {step} dots</option>
                        )}
                      </select>
                    </label>
                    {(["upperGap","lowerGap"] as const).map(field=>
                      <label key={field} className="flex flex-col gap-1">
                        {field==="upperGap"?"Space above":"Split staff gap"}
                        <input type="number" min={0} max={255} step={1}
                          disabled={field==="lowerGap"&&!staffStyle.splitEnabled}
                          className="w-24 rounded border border-notator-border bg-notator-bg px-2 py-1 font-mono tabular-nums disabled:opacity-50"
                          value={staffStyle[field]??(field==="upperGap"?34:32)}
                          onChange={e=>setStaffStyle({...staffStyle,[field]:Math.min(255,Math.max(0,Math.trunc(Number(e.target.value))))})}/>
                      </label>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {([[STAFF_VOCAL,"Vocal"],[STAFF_EMPTY,"Empty staff"],[STAFF_BRACE,"Brace"],[STAFF_BRACKET,"Bracket"],[STAFF_JOIN,"Join barlines"],[STAFF_HIDDEN,"Hide in full score"]] as const).map(([mask,label])=>
                      <label key={mask} className="flex items-center gap-1.5">
                        <input type="checkbox" checked={!!(staffStyle.raw25 & mask)}
                          onChange={e=>setStaffStyle({...staffStyle,raw25:e.target.checked?staffStyle.raw25|mask:staffStyle.raw25&~mask})}/>
                        {label}
                      </label>
                    )}
                  </div>
                  <p className="text-notator-text-dim">The brace, bracket and barlines connect this part to the one above. Six spacing units equal one staff space. Sizes use the {scoreDpi} dpi score grid.</p>
                </fieldset>
                <div className="flex flex-wrap gap-3 text-[10px]">
                  {(
                    [
                      ["splitEnabled", "Piano Split Staff"],
                      ["drumStaff", "Mapped drums"],
                      ["flag0bBit5", "Single line"],
                      ["upperMinor", "Upper minor"],
                      ["lowerMinor", "Lower minor"],
                      ["interpretation", "Interpretation"],
                      ["showRests", "Rest correction"],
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
                    Polyphonic voices
                  </div>
                  <label className="flex items-center gap-1.5 text-[10px]">
                    <input type="checkbox" checked={staffStyle.voices[0].enabled}
                      onChange={e=>{
                        const next = structuredClone(staffStyle);
                        next.voices[0].enabled=e.target.checked;
                        setStaffStyle(next);
                      }}/>
                    Match voices by original MIDI channel
                  </label>
                  {staffStyle.voices[0].enabled && <p className="text-[10px] text-notator-text-dim">
                    Unmatched channels still play. {staffStyle.splitEnabled
                      ? "Voices 1 and 2 use the upper staff. Voices 3 and 4 use the lower staff."
                      : "The single staff uses voices 1, 2 and 4."}
                  </p>}
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {staffStyle.voices.map((v, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center gap-2 rounded border border-notator-border/50 bg-notator-bg/70 px-2 py-1.5 text-[10px]"
                      >
                        <label className="flex items-center gap-1 font-bold text-notator-cyan">
                          <input
                            type="checkbox"
                            disabled={idx===0 || idx===2 || !staffStyle.voices[0].enabled}
                            checked={idx===0 || (idx===2 ? staffStyle.splitEnabled : v.enabled && staffStyle.voices[0].enabled)}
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
                            min={1}
                            max={16}
                            value={v.channel + 1}
                            onChange={(e) => {
                              const next = structuredClone(staffStyle);
                              next.voices[idx].channel = Math.min(15, Math.max(0, Number(e.target.value) - 1));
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
                    onDocumentMutated("notation");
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
                  <input ref={fontFile} type="file" className="hidden" accept=".fnt,.FNT"
                    onChange={e=>{const file=e.target.files?.[0];if(file)void attachFont(file,fontSlot.current);e.target.value="";}}/>
                  <p className="text-[10px] text-notator-text-dim">
                    Slots 1–3 are built in. Attach a GDOS .FNT to any other slot for this session. The song saves its filename and settings. A disabled or missing font prints in the small built-in face.
                  </p>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={detectFontOrder} onChange={e=>setDetectFontOrder(e.target.checked)}/>
                    Try GDOS byte-order detection on import if letters look scrambled. Leave off for Notator 3.21.
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {fonts.slots.map((slot, i) => i < 3 ? (
                      <div key={i} className="rounded border border-notator-border/40 px-2 py-1 text-[10px] text-notator-text-muted">
                        #{i+1} · Built-in {["large", "medium", "small"][i]}
                      </div>
                    ) : (
                      <div
                        key={i}
                        className="flex items-center gap-1 rounded border border-notator-border/40 bg-notator-bg/60 p-1"
                      >
                        <input
                          type="checkbox"
                          aria-label={`Enable font slot ${i+1}`}
                          checked={slot.active}
                          disabled={!slot.filename}
                          onChange={(e) => {
                            const next = structuredClone(fonts);
                            next.slots[i].active = e.target.checked;
                            setFonts(next);
                          }}
                        />
                        <input
                          type="text"
                          aria-label={`Font slot ${i+1} filename`} maxLength={12}
                          placeholder={`Slot ${i+1}`}
                          value={slot.filename}
                          onChange={(e) => {
                            const next = structuredClone(fonts);
                            next.slots[i].filename = e.target.value;
                            if (!slot.filename || !e.target.value) next.slots[i].active = !!e.target.value;
                            setFonts(next);
                          }}
                          className="min-w-0 flex-1 bg-transparent font-mono text-[9px] text-notator-text outline-none"
                        />
                        {i>=3 && <button type="button" className="notator-btn px-1 text-[10px] text-notator-cyan"
                          aria-label={`Load local font in slot ${i+1}`} title={localFonts[slot.filename.toUpperCase()]?.name??"Choose a local .FNT file"}
                          onClick={()=>{fontSlot.current=i; fontFile.current?.click()}}>
                          {localFonts[slot.filename.toUpperCase()]?"✓":"+"}{i+1}
                        </button>}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="max-h-48 overflow-y-auto rounded border border-notator-border bg-notator-bg">
                  <table className="w-full text-left text-[10px]">
                    <thead className="sticky top-0 bg-notator-surface text-[9px] uppercase text-notator-text-dim">
                      <tr>
                        <th className="px-2 py-1">Style</th>
                        <th className="px-2 py-1">Screen · 72 dpi</th>
                        <th className="px-2 py-1">Matrix · 180 dpi</th>
                        <th className="px-2 py-1">Laser · 300 dpi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fontStyles.styles.map((st, idx) => (
                        <tr
                          key={idx}
                          className="border-t border-notator-border/30"
                        >
                          <td className="px-2 py-0.5 font-bold text-notator-cyan">
                            #{idx+1}
                          </td>
                          {([0, 1, 2] as const).map((tier) => (
                            <td key={tier} className="px-2 py-0.5">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={16}
                                  aria-label={`Font slot for style ${idx+1}, tier ${tier+1}`}
                                  value={st.fontSlots[tier]}
                                  onChange={(e) => {
                                    const next = structuredClone(fontStyles);
                                    next.styles[idx].fontSlots[tier] =
                                      Math.max(0,Math.min(16,Number(e.target.value)));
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

                <div className="grid grid-cols-2 gap-2">
                  {(["Chord root", "Chord suffix"] as const).map((label, i) => (
                    <label key={label} className="grid gap-1 text-xs">
                      {label}
                      <select
                        className="notator-piano-roll-select"
                        value={fontStyles.textStyleA[i+2]}
                        onChange={e => {
                          const next = structuredClone(fontStyles);
                          next.textStyleA[i+2] = Number(e.target.value);
                          setFontStyles(next);
                        }}
                      >
                        {fontStyles.styles.map((_, index) => (
                          <option key={index} value={index}>Style {index+1}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    doc.setScoreFonts(fonts);
                    doc.setScoreFontStyles(fontStyles);
                    onDocumentMutated("notation");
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
                <ListPager count={noteEvents.length} page={notePage} onPage={setNotePage} />
                {noteEvents.slice(notePage * 100, (notePage + 1) * 100).map((ev) => (
                  <button
                    key={ev.index}
                    aria-pressed={selectedEventIdx === ev.index}
                    ref={ev.index === selectedEventIdx ? (el) => { el?.scrollIntoView({ block: "nearest" }); } : undefined}
                    type="button"
                    onClick={() => handleSelectNote(ev.index)}
                    className={`flex w-full items-center justify-between rounded px-2 py-0.5 text-left text-[10px] tabular-nums ${
                      selectedEventIdx === ev.index
                        ? "bg-notator-accent text-white"
                        : "text-notator-text hover:bg-notator-surface"
                    }`}
                  >
                    <span>
                      #{ev.index} {ev.data1 === 0 || ev.data1 === 127 ? "Rest" : midiPitchName(ev.data1)}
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
                      Note #{selectedEventIdx}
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
                        Beam after note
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
                          <option value="beamOn">Join next</option>
                          <option value="breakBeam">Break here</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        Notehead
                        <span className="flex items-center gap-1">
                          <svg viewBox="-9 -8 18 16" width="22" height="19" aria-hidden="true">
                            <NoteheadGlyph style={NOTEHEADS[noteAttrs.notehead][0]} open={false} whole={false} background="none" />
                          </svg>
                          <select
                            value={noteAttrs.notehead}
                            onChange={(e) => setNoteAttrs({ ...noteAttrs, notehead: Number(e.target.value) })}
                            className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px]"
                          >
                            {NOTEHEADS.map(([,label], i) => <option key={i} value={i}>{label}</option>)}
                          </select>
                        </span>
                      </label>
                      <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim">
                        X Offset
                        <input
                          type="number"
                          min={-15}
                          max={15}
                          placeholder="Auto"
                          value={noteAttrs.xOffset ?? ""}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              xOffset: e.target.value === "" ? null : Math.min(15, Math.max(-15, Number(e.target.value))),
                            })
                          }
                          className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {([["tieDir","Tie",2],["accidentalDistance","Accidental gap",3]] as const).map(([key,label,max]) =>
                        <label key={key} className="flex flex-col gap-1 text-[10px] text-notator-text-dim">
                          {label}
                          <select className="rounded border border-notator-border bg-notator-bg p-1"
                            value={noteAttrs[key]}
                            onChange={e => setNoteAttrs({ ...noteAttrs, [key]: Number(e.target.value) })}>
                            {Array.from({length:max+1}, (_,i) => <option key={i} value={i}>
                              {key === "tieDir" ? ["Auto","Up","Down"][i] : i || "Default"}
                            </option>)}
                          </select>
                        </label>
                      )}
                      <label className="flex flex-col gap-1 text-[10px] text-notator-text-dim">
                        Tuplet direction
                        <select className="rounded border border-notator-border bg-notator-bg p-1"
                          value={noteAttrs.ntupletDir}
                          onChange={e => setNoteAttrs({ ...noteAttrs, ntupletDir: e.target.value as StemDirection })}>
                          <option value="auto">Auto</option>
                          <option value="up">Up</option>
                          <option value="down">Down</option>
                          <option value="hide">Hide</option>
                        </select>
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
                              ntupletCount: noteAttrs.ntupletCount || 3,
                              ntupletBaseDur: noteAttrs.ntupletCount ? noteAttrs.ntupletBaseDur : 2,
                            })
                          }
                        />
                        N-Tuplet
                      </label>
                      <label className="flex items-center gap-1 text-[9px]">
                        Count
                        <input
                          type="number"
                          min={2}
                          max={15}
                          disabled={!noteAttrs.ntupletEnabled}
                          value={noteAttrs.ntupletCount || 3}
                          onChange={(e) =>
                            setNoteAttrs({
                              ...noteAttrs,
                              ntupletCount: Math.max(2, Math.min(15, Number(e.target.value))),
                            })
                          }
                          className="w-11 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-[10px] tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[9px]">
                        Span
                        <select
                          className="rounded border border-notator-border bg-notator-bg p-1"
                          disabled={!noteAttrs.ntupletEnabled}
                          value={noteAttrs.ntupletCount ? noteAttrs.ntupletBaseDur : 2}
                          onChange={e => setNoteAttrs({ ...noteAttrs, ntupletBaseDur: Number(e.target.value) })}
                        >
                          {Array.from({length: noteAttrs.independentNote ? 7 : 5}, (_, i) =>
                            <option key={i} value={i}>1/{1 << i}</option>)}
                        </select>
                      </label>
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={noteAttrs.independentNote}
                          onChange={e => setNoteAttrs({
                            ...noteAttrs, independentNote: e.target.checked,
                            ntupletBaseDur: e.target.checked ? noteAttrs.ntupletBaseDur : Math.min(4, noteAttrs.ntupletBaseDur),
                          })} />
                        Independent
                      </label>
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={noteAttrs.disableInterpretation}
                          onChange={e => setNoteAttrs({ ...noteAttrs, disableInterpretation: e.target.checked })} />
                        Disable interpretation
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

                    <fieldset className="grid grid-cols-2 gap-2">
                      <legend className="mb-1 text-[11px] font-semibold">Attached signs</legend>
                      {([
                        ["velArticulation","accent","Accent",1],
                        ["gateArticulation","gate","Gate",1],
                        ["e2Hi","fermata","Fermata",64],
                        ["e3Hi","hand","Handgrip",64],
                      ] as const).map(([field,kind,title,factor])=>{
                        const value=(noteAttrs[field]??0)/factor;
                        return <label key={kind} className="min-w-0 space-y-1 text-[10px] text-notator-text-dim">
                          {title}
                          <span className="flex min-w-0 items-center gap-1 text-notator-text">
                            <MarkIcon mark={{kind,value}}/>
                            <select value={value} aria-label={title}
                              onChange={e=>setNoteAttrs({...noteAttrs,[field]:Number(e.target.value)*factor})}
                              className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg p-1">
                              {signNames[kind].map((label,i)=><option key={i} value={i}>{label}</option>)}
                              {value>=signNames[kind].length && <option value={value}>Stored sign {value}</option>}
                            </select>
                          </span>
                        </label>;
                      })}
                      <p className="col-span-2 text-[10px] text-notator-text-dim">
                        {(doc.midiMeaning()?.flags??0)&1
                          ? "MIDI Meaning is on. Changing an accent or staccato mark also edits this note’s MIDI."
                          : "Notation only. Enable MIDI Meaning in MIDI Options to affect velocity and length."}
                      </p>
                    </fieldset>
                    <button
                      type="button"
                      id="btn-save-note-attrs"
                      onClick={() => {
                        const source=noteEvents.find(e=>e.index===selectedEventIdx);
                        const current=doc.eventList(effectivePat,effectiveTrk)[selectedEventIdx];
                        if (!source || !current || current.status!==9 || current.data1!==source.data1 ||
                          current.data2!==source.data2 || source.fileTick!==current.fileTick || source.channel!==current.channel ||
                          !doc.setNoteAttributes(effectivePat,effectiveTrk,selectedEventIdx,noteAttrs)) {
                          setStatus("This note changed or the edit would move another note’s release. Select it again.");
                          reloadAll();
                          return;
                        }
                        setNoteEvents(doc.eventList(effectivePat,effectiveTrk).filter(e=>e.status===9 && e.data2>0));
                        setNoteAttrs(doc.noteAttributes(effectivePat,effectiveTrk,selectedEventIdx));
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

            {selection&&<SymbolInspector scale={song.fileTickScale??1} selection={selection} onClose={()=>setSelection(null)}/>}
            {symbols.length > 0 && (
              <div className="rounded border border-notator-border bg-notator-bg">
                <h3 className="border-b border-notator-border bg-notator-surface px-2.5 py-1 text-[10px] font-bold">Score symbols ({symbols.length})</h3>
                <div className="max-h-48 overflow-y-auto divide-y divide-notator-border/30">
                  <ListPager count={symbols.length} page={symbolPage} onPage={setSymbolPage} />
                  {symbols.slice(symbolPage * 100, (symbolPage + 1) * 100).map((symbol) => (
                    <button type="button" key={symbol.subtype+"-"+symbol.index} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-notator-panel"
                      onClick={()=>setSelection({symbol,apply:change=>{
                        if(doc.editScoreSymbol(patternIndex,selectedTrack,change)<0)return false;
                        onDocumentMutated();reloadAll();
                        setStatus(change.delete?"Removed the mark.":"Saved the mark.");
                        return true;
                      }})}>
                      <span className="w-14 shrink-0 font-mono text-notator-text-muted">{(symbol.fileTick??symbol.tick)/(song.fileTickScale??1)}</span>
                      <span className="flex-1 truncate">{symbol.kind} {symbol.text??symbol.value}</span>
                      <span className="text-notator-accent">Edit</span>
                    </button>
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
