"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import {
  imageProfile,
  IMG_PROFILES,
  imgName,
  printerTiles,
  type ImageProfile,
  type ImgMode,
} from "@/lib/score/img";
import { imageArchive } from "@/lib/score/image-archive";
import { scorePdf, sheetDimensions } from "@/lib/score/print-pdf";
import { PAPER } from "@/lib/score/pages";
import { encodeGemImg } from "@/lib/son-parser/wasm-adapter";
import type { ImgPrinter } from "@/lib/son-parser/types";
import { triggerDownload } from "@/lib/notator/download";
import { imageSheets, type ScoreOutput } from "./score-output";
import { drawPreview, rasterPage } from "./score-raster";
import { compareInk, matchBracket } from "@/lib/score/print-compare";
import { PrintComparison, openArchive, type ArchivePage, type PreviewMode, type BracketMode } from "./PrintComparison";

interface Props {
  score: ScoreOutput;
  name: string;
  close: () => void;
}

const button =
  "notator-btn rounded border-notator-border bg-notator-bg px-3 py-1.5 disabled:opacity-40";
function message(err: unknown) {
  return err instanceof Error ? err.message : "Unable to prepare this image.";
}

export function ScoreImageDialog({ score, name, close }: Props) {
  const loaded = score.printLayout?.imgPrinter;
  const paper = score.paper ?? "a4";
  const [mode, setMode] = useState<ImgMode>(loaded ? "loaded" : "paper");
  const [dpi, setDpi] = useState<ImgPrinter["dpi"]>(180);
  const [legacyEndBracket, setLegacyEndBracket] = useState(false);
  const [bracket, setBracket] = useState<{ mode: BracketMode; strips?: (0 | 1 | -1)[] }>({ mode: "natural" });
  const [archive, setArchive] = useState<ArchivePage>();
  const [previewMode, setPreviewMode] = useState<PreviewMode>("print");
  const [radius, setRadius] = useState(4);
  const [legacySlurs, setLegacySlurs] = useState(false);
  const [legacyNarrow, setLegacyNarrow] = useState(false);
  const [legacyFontReduction, setLegacyFontReduction] = useState(false);
  const [job, setJob] = useState<{
    profile: ImageProfile;
    sheets: SVGSVGElement[];
    slurPage: number;
    missing: string[];
    reducedPage: number;
  }>();
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<Uint8Array>();
  const [actual, setActual] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const exporting = useRef<AbortController | null>(null);
  const count = job?.sheets.length ?? 0;
  const printer = job?.profile.printer;
  const original = archive?.index === index ? archive : undefined;
  const shown = original && previewMode === "archive" ? original.pixels : preview;
  const diff = useMemo(() =>
    original && preview && printer && previewMode === "changes"
      ? compareInk(printer, preview, original.pixels, radius) : undefined,
    [original, preview, printer, previewMode, radius]);

  useEffect(() => {
    // Build the static React print root outside the dialog's render commit.
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      try {
        const profile = imageProfile(mode, paper, dpi, loaded);
        const sheets = imageSheets(score, {
          ...profile.page,
          legacyEndBracket,
          legacyBracketStrips: bracket.strips,
          legacySlurs,
          legacyNarrow,
          legacyFontReduction,
        });
        const slurPage = sheets.findIndex(s => s.querySelector("[data-legacy-slur]"));
        const missing = new Set<string>();
        for (const sheet of sheets) {
          for (const node of sheet.querySelectorAll("[data-missing-font]")) {
            const filename = node.getAttribute("data-missing-font");
            if (filename) missing.add(filename);
          }
        }
        const reducedPage = sheets.findIndex(s => s.querySelector("[data-reduced-font]"));
        if (!sheets.length) throw new Error("No music in the selected print range.");
        setIndex(current => Math.min(current, sheets.length - 1));
        setJob({ profile, sheets, slurPage, missing: [...missing], reducedPage });
      } catch (error) {
        setJob(undefined);
        setPreview(undefined);
        setError(message(error));
      }
    });
    return () => {
      disposed = true;
    };
  }, [score, mode, paper, dpi, loaded, legacyEndBracket, bracket.strips, legacySlurs, legacyNarrow, legacyFontReduction]);

  useEffect(() => {
    if (!job?.sheets[index]) return;
    const request = new AbortController();
    rasterPage(job.sheets[index], job.profile, request.signal)
      .then((bits) => {
        if (!request.signal.aborted) setPreview(bits);
      })
      .catch((e) => {
        if (!request.signal.aborted) setError(message(e));
      });
    return () => request.abort();
  }, [job, index]);

  useLayoutEffect(() => {
    const sheet = canvas.current;
    const viewport = sheet?.parentElement;
    if (!sheet || !viewport || !printer || !shown) return;
    if (actual) {
      drawPreview(sheet, shown, printer, true, diff);
      return;
    }
    viewport.scrollLeft = viewport.scrollTop = 0;
    const observer = new ResizeObserver(() =>
      drawPreview(sheet, shown, printer, false, diff),
    );
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [printer, shown, actual, diff]);

  useEffect(() => () => exporting.current?.abort(), []);

  function showPage(number: number) {
    setActual(false);
    setPreview(undefined);
    setError("");
    setIndex(number);
  }
  function reset() {
    setJob(undefined);
    setArchive(undefined);
    setBracket({ mode: "natural" });
    setPreviewMode("print");
    setLegacyEndBracket(false);
    setLegacySlurs(false);
    setLegacyNarrow(false);
    setLegacyFontReduction(false);
    showPage(0);
  }

  async function compare(file?: File) {
    if (!printer || exporting.current) return;
    const request = new AbortController();
    exporting.current = request;
    setBusy("Opening reference…");
    setError("");
    try {
      const page = file && await openArchive(file, printer, index);
      if (request.signal.aborted) return;
      if (bracket.mode === "archive") {
        setBracket({ mode: "natural" });
        showPage(index);
      }
      setArchive(page);
      setPreviewMode(page ? "changes" : "print");
    } catch (e) {
      if (!request.signal.aborted) setError(message(e));
    } finally {
      exporting.current = null;
      if (!request.signal.aborted) setBusy("");
    }
  }

  async function chooseBracket(mode: BracketMode) {
    if (!job || !printer || exporting.current) return;
    const request = new AbortController();
    exporting.current = request;
    setBusy("Preparing bracket…");
    setError("");
    try {
      const { columns, rows } = printerTiles(printer);
      const fixed = (side: 1 | -1) => Array<1 | -1>(columns * rows).fill(side);
      const renderSide = async (dir: 1 | -1) => {
        const [sheet] = imageSheets(score, {
          ...job.profile.page, legacyEndBracket: true, legacyBracketStrips: fixed(dir),
          legacySlurs, legacyFontReduction, legacyNarrow,
        });
        return rasterPage(sheet, job.profile, request.signal);
      };
      const strips =
        mode === "archive" && original
          ? matchBracket(printer, original.pixels, await renderSide(1), await renderSide(-1))
          : mode === "above" ? fixed(1) : mode === "below" ? fixed(-1) : undefined;
      if (request.signal.aborted) return;
      setBracket({ mode, strips });
      if (original) setPreviewMode("changes");
      showPage(index);
    } catch (e) {
      if (!request.signal.aborted) setError(message(e));
    } finally {
      exporting.current = null;
      if (!request.signal.aborted) setBusy("");
    }
  }

  async function save(format: "page" | "zip" | "pdf") {
    if (!preview || !job || !printer || exporting.current) return;
    const request = new AbortController();
    exporting.current = request;
    setError("");
    try {
      const readPage = async (i: number) => {
        setBusy("Preparing page " + (i + 1) + " of " + count + "…");
        return i === index ? preview : rasterPage(job.sheets[i], job.profile, request.signal);
      };
      if (format === "pdf") {
        const file = await scorePdf(job.profile, count, readPage, request.signal);
        request.signal.throwIfAborted();
        const title = name.replace(/[^\p{L}\p{N}_.-]+/gu, "_").slice(0, 120);
        triggerDownload(file, (title || "Score") + ".pdf");
        return;
      }
      const all = format === "zip";
      const pages: Uint8Array[] = [];
      let total = 0;
      for (let i = all ? 0 : index; i < (all ? count : index + 1); i++) {
        const bits = await readPage(i);
        const encoded = await encodeGemImg(bits, printer);
        request.signal.throwIfAborted();
        total += encoded.length;
        if (total > 128 * 1024 * 1024)
          throw new Error("Choose a shorter score range for this download.");
        pages.push(encoded);
      }
      if (all && count > 1) {
        triggerDownload(
          imageArchive(name, pages),
          imgName(name, 0, 1).replace(".IMG", ".ZIP"),
        );
      } else {
        triggerDownload(pages[0], imgName(name, index, count));
      }
    } catch (e) {
      if (!request.signal.aborted) setError(message(e));
    } finally {
      exporting.current = null;
      if (!request.signal.aborted) setBusy("");
    }
  }

  const sheet = job?.sheets[0];
  const overflow = sheet?.getAttribute("data-legacy-overflow");
  const hasTie = sheet?.hasAttribute("data-legacy-end-tie");
  const mark = overflow != null ? "print grid" : hasTie ? "end tie" : "end bracket";
  return (
    <NativeDialog
      id="score-image"
      open
      title="Export GEM image or PDF"
      subtitle={score.songTitle || "Notator Score"}
      onClose={() => {
        exporting.current?.abort();
        close();
      }}
      widthClass="w-[620px]"
      footer={
        <>
          <button
            type="button"
            className={button}
            onClick={() => {
              exporting.current?.abort();
              close();
            }}
          >
            {busy ? "Cancel" : "Close"}
          </button>
          {count > 1 && (
            <button
              type="button"
              className={button}
              disabled={!preview || !!busy}
              onClick={() => save("zip")}
            >
              All pages (.ZIP)
            </button>
          )}
          <button
            type="button"
            className={button}
            disabled={!preview || !!busy}
            onClick={() => save("pdf")}
          >
            {count > 1 ? "All pages (.PDF)" : "Save PDF"}
          </button>
          <button
            type="button"
            className="notator-btn rounded border-notator-accent bg-notator-accent/10 px-3 py-1.5 text-notator-accent disabled:opacity-40"
            disabled={!preview || !!busy}
            onClick={() => save("page")}
          >
            Save {count && index < count ? imgName(name, index, count) : ".IMG"}
          </button>
        </>
      }
    >
      <fieldset disabled={!!busy} className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 grow gap-1">
          Page size
          <select
            className="notator-piano-roll-select"
            data-dialog-focus
            value={mode}
            onChange={(e) => {
              reset();
              setMode(e.target.value as ImgMode);
            }}
          >
            <option value="paper">{PAPER[paper].name} · print preview</option>
            {loaded && (
              <option value="loaded">
                Song printer · {loaded.dpi} dpi (.PRT)
              </option>
            )}
            {Object.entries(IMG_PROFILES).map(([id, p]) => (
              <option value={id} key={id}>
                Notator 3.21 · {p.dpi} dpi · {p.width} × {p.height}
              </option>
            ))}
          </select>
        </label>
        {mode === "paper" && (
          <label className="grid gap-1">
            Resolution
            <select
              className="notator-piano-roll-select"
              value={dpi}
              onChange={(e) => {
                reset();
                setDpi(Number(e.target.value) as ImgPrinter["dpi"]);
              }}
            >
              {[72, 180, 300].map((d) => (
                <option key={d} value={d}>
                  {d} dpi
                </option>
              ))}
            </select>
          </label>
        )}
        {(sheet?.hasAttribute("data-legacy-end-bracket") || hasTie || overflow != null) && (
          <label className="flex w-full items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={legacyEndBracket}
              onChange={(e) => {
                showPage(0);
                setLegacyEndBracket(e.target.checked);
                setBracket({ mode: "natural" });
              }}
            />
            <span>
              Match the 3.21 {mark}
              <span className="block text-xs text-notator-text-muted">
                {overflow === "1"
                  ? "The Atari placed the last bar off the page. Leave this off to include all three bars."
                  : overflow === "0"
                  ? "The original display step is longer than a bar. This adds its bracket and spacing."
                  : hasTie
                  ? "The Atari extended the last tie past the page edge."
                  : "The Atari printed an extra 3 below this part."}{" "}
                This mark only affects the image.
              </span>
            </span>
          </label>
        )}
        {sheet?.hasAttribute("data-legacy-narrow") && (
          <label className="flex w-full items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={legacyNarrow}
              onChange={(e) => {
                showPage(0);
                setLegacyNarrow(e.target.checked);
              }}
            />
            <span>
              Match the 3.21 narrow page
              <span className="block text-xs text-notator-text-muted">
                The Atari repeated a beat at this width. This can leave later music
                out of the image. Leave off for a complete score.
              </span>
            </span>
          </label>
        )}
        {job && job.reducedPage >= 0 && (
          <label className="flex w-full items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={legacyFontReduction}
              onChange={(e) => {
                showPage(job.reducedPage);
                setLegacyFontReduction(e.target.checked);
              }}
            />
            <span>
              Match the 3.21 font reduction
              <span className="block text-xs text-notator-text-muted">
                The Atari can cut off strokes in small GDOS lettering. Leave off for clearer text.
              </span>
            </span>
          </label>
        )}
        {job && job.slurPage >= 0 && (
          <label className="flex w-full items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={legacySlurs}
              onChange={(e) => {
                showPage(job.slurPage);
                setLegacySlurs(e.target.checked);
              }}
            />
            <span>
              Match the 3.21 slur
              <span className="block text-xs text-notator-text-muted">
                A short continuation can cross the wrong side of the page on the Atari.
                Check page {job.slurPage + 1} before saving this image.
              </span>
            </span>
          </label>
        )}
        {printer && <PrintComparison
          index={index} archive={original} load={compare}
          mode={previewMode} setMode={setPreviewMode} diff={diff}
          radius={radius} setRadius={setRadius}
          bracket={overflow === "1" && legacyEndBracket ? bracket.mode : undefined}
          setBracket={chooseBracket}
        />}
      </fieldset>
      <div className="my-3 rounded border border-notator-border bg-notator-bg p-2">
        <div
          role="region"
          aria-label="Score preview"
          tabIndex={actual ? 0 : undefined}
          className="flex h-[clamp(130px,100dvh-430px,42dvh)] overflow-auto"
        >
          {preview ? (
            <canvas
              ref={canvas}
              aria-label={diff ? "Printer dot differences" : original && previewMode === "archive" ? "Original Atari image" : "Monochrome score preview"}
              className="m-auto max-w-none shrink-0 bg-white shadow"
              style={{ imageRendering: actual ? "pixelated" : "auto" }}
            />
          ) : (
            !error && (
              <span className="m-auto" role="status">
                Rendering page…
              </span>
            )
          )}
        </div>
        {job && job.missing.length > 0 && (
          <p role="status" className="text-xs text-notator-amber">
            Using substitute lettering for {job.missing.join(", ")}. Attach the matching .FNT in Score settings → Fonts to use the original lettering.
          </p>
        )}
        {error && (
          <p role="alert" className="text-notator-danger">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="min-w-28 flex-1 tabular-nums">
          {busy ||
            (printer &&
              printer.width + " × " + printer.height + " pixels · 1 bit")}
        </span>
        <button
          type="button"
          className={button}
          disabled={!preview || !!busy}
          onClick={() => setActual(!actual)}
        >
          {actual ? "Fit page" : "Actual pixels"}
        </button>
        {count > 1 && (
          <div className="flex items-center gap-2 tabular-nums">
            <button
              type="button"
              disabled={!!busy || !index}
              className={button}
              onClick={() => showPage(index - 1)}
            >
              Previous
            </button>
            <span>
              Page {index + 1} of {count}
            </span>
            <button
              type="button"
              disabled={!!busy || index + 1 >= count}
              className={button}
              onClick={() => showPage(index + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
      {job && <p className="mt-2 text-notator-text-muted">
        PDF pages measure <strong className="text-notator-text">{sheetDimensions(job.profile).label}</strong>.
        {" "}Print at actual size (100%).
        {mode !== "paper" && " GEM images keep the original printer header."}
      </p>}
    </NativeDialog>
  );
}
