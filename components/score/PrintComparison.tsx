import { useRef } from "react";
import type { InkComparison } from "@/lib/score/print-compare";
import type { ImgPrinter } from "@/lib/son-parser/types";
import { applyPrinterFeed, type ImageProfile } from "@/lib/score/img";
import { decodeGemImg, decodePrinterJob } from "@/lib/son-parser/wasm-adapter";

export type ArchivePage = {
  index: number;
  name: string;
  pixels: Uint8Array;
  differentHeader: boolean;
  device?: boolean;
  job?: { pages: Uint8Array[]; selected: number };
};

/** Follow the score page by default. One loose image remains associated
 * with the page it was opened on. A complete job can also be re-paired
 * by hand, e.g. when the old range started one sheet earlier. */
export function archivePage(
  archive: ArchivePage | undefined,
  index: number,
  selected?: number,
): ArchivePage | undefined {
  if (!archive?.job) return archive?.index === index ? archive : undefined;
  if (selected === undefined && archive.index === index) return archive;
  const pages = archive.job.pages;
  const page = selected ?? Math.min(index, pages.length - 1);
  if (!pages[page]) return;
  return { ...archive, index, pixels: pages[page], job: { pages, selected: page } };
}
export type PreviewMode = "print" | "archive" | "changes";
export type BracketMode = "natural" | "above" | "below" | "archive";

export async function openArchive(
  file: File,
  printer: ImgPrinter,
  index: number,
  driver?: Uint8Array,
  feed?: ImageProfile["feed"],
): Promise<ArchivePage> {
  if (file.size > 16 * 1024 * 1024)
    throw new Error(
      driver
        ? "Choose a printer capture up to 16 MiB."
        : "Choose a GEM .IMG page up to 16 MiB.",
    );
  const data = new Uint8Array(await file.arrayBuffer());
  if (driver && !/\.img$/i.test(file.name)) {
    const pages = (await decodePrinterJob(driver, data)).map((page) => {
      const pixels = applyPrinterFeed(page, feed);
      if (pixels.length !== Math.ceil(printer.width / 8) * printer.height)
        throw new Error("Choose the song printer for this page.");
      return pixels;
    });
    const selected = pages.length > 1 ? Math.min(index, pages.length - 1) : 0;
    return {
      index,
      name: file.name,
      pixels: pages[selected],
      differentHeader: false,
      device: true,
      ...(pages.length > 1 ? { job: { pages, selected } } : {}),
    };
  }
  const page = await decodeGemImg(data);
  if (page.width !== printer.width || page.height !== printer.height) {
    throw new Error(
      `The file is ${page.width} × ${page.height}. Choose a matching page size to compare with this ${printer.width} × ${printer.height} print.`,
    );
  }
  return {
    index,
    name: file.name,
    pixels: page.pixels,
    differentHeader:
      page.pixelWidth !== printer.pixelWord ||
      page.pixelHeight !== (printer.pixelHeight ?? printer.pixelWord),
  };
}

type Props = {
  index: number;
  device?: boolean;
  archive?: ArchivePage;
  selectCapture?: (page: number) => void;
  load: (file?: File) => void;
  mode: PreviewMode;
  setMode: (mode: PreviewMode) => void;
  radius: number;
  setRadius: (r: number) => void;
  diff?: InkComparison;
  bracket?: BracketMode;
  setBracket: (mode: BracketMode) => void;
};
const button =
  "notator-btn rounded border-notator-border bg-notator-bg px-2 py-1 disabled:opacity-50";

export function PrintComparison({
  index,
  device,
  archive,
  selectCapture,
  load,
  mode,
  setMode,
  radius,
  setRadius,
  diff,
  bracket,
  setBracket,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex w-full min-w-0 flex-col gap-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <input
          hidden
          ref={input}
          type="file"
          accept={device ? ".img,.prn,.bin" : ".img"}
          aria-label={
            device
              ? "Reference printer capture or GEM image"
              : "Reference GEM image"
          }
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) load(file);
          }}
        />
        <button
          type="button"
          className={button}
          onClick={() => input.current?.click()}
        >
          {device
            ? archive
              ? "Change print"
              : "Compare print…"
            : archive
              ? "Change .IMG"
              : "Compare .IMG…"}
        </button>
        {!archive ? (
          <span className="text-notator-text-muted">
            {device
              ? "Open a .PRN or .BIN job from this printer, or a matching .IMG. Files stay on this device."
              : "Check an old Atari print on this device."}
          </span>
        ) : (
          <>
            <span
              className="min-w-0 flex-1 truncate font-medium"
              title={archive.name}
            >
              {archive.name}
            </span>
            <button className={button} type="button" onClick={() => load()}>
              Remove
            </button>
          </>
        )}
      </div>
      {archive && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            {archive.job && selectCapture && (
              <label className="grid grow gap-1">
                Capture page
                <select
                  className="notator-piano-roll-select"
                  value={archive.job.selected}
                  onChange={(e) => selectCapture(Number(e.target.value))}
                >
                  {archive.job.pages.map((_, page, pages) => (
                    <option key={page} value={page}>
                      {page + 1} of {pages.length}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="grid grow gap-1">
              Preview
              <select
                className="notator-piano-roll-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as PreviewMode)}
              >
                <option value="changes">Differences</option>
                <option value="archive">
                  {archive.device ? "Printer capture" : "Original .IMG"}
                </option>
                <option value="print">New print</option>
              </select>
            </label>
            {mode === "changes" && (
              <label className="grid grow gap-1">
                Tolerance
                <select
                  className="notator-piano-roll-select"
                  value={radius}
                  onChange={(e) => setRadius(Number(e.target.value))}
                >
                  <option value={0}>Exact dots</option>
                  {[1, 4, 8].map((v) => (
                    <option key={v} value={v}>
                      Within {v} {v === 1 ? "dot" : "dots"}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {diff && mode === "changes" && (
            <div
              className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums"
              role="status"
            >
              <span>
                <span
                  aria-hidden
                  className="mr-1 inline-block size-2 rounded-full bg-[#005ad2] ring-1 ring-current"
                />
                New print only · {diff.onlyPrint.toLocaleString()} dots
              </span>
              <span>
                <span
                  aria-hidden
                  className="mr-1 inline-block size-2 rounded-full bg-[#c04100] ring-1 ring-current"
                />
                Original only · {diff.onlyArchive.toLocaleString()} dots
              </span>
            </div>
          )}
          <p className="text-notator-text-muted">
            {archive.differentHeader &&
              "The header specifies a different pixel size. "}
            {archive.job ? (
              <span className={archive.job.selected !== index ? "font-semibold text-notator-amber" : undefined}>
                Comparing print page {index + 1} with capture page {archive.job.selected + 1}.{" "}
              </span>
            ) : (
              <>Comparing page {index + 1} at the same dot positions.{" "}</>
            )}
            Only the new print is exported.
          </p>
        </>
      )}
      {bracket && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="grid grow gap-1">
            End bracket
            <select
              className="notator-piano-roll-select"
              value={bracket}
              onChange={(e) => setBracket(e.target.value as BracketMode)}
            >
              <option value="natural">Last note’s stem</option>
              <option value="above">Above</option>
              <option value="below">Below</option>
              {archive && (
                <option value="archive">
                  {archive.device
                    ? "Match printer capture"
                    : "Match original .IMG"}
                </option>
              )}
            </select>
          </label>
          <span className="min-w-44 flex-1 text-notator-text-muted">
            The Atari could switch sides between strips.{" "}
            {archive
              ? "Match original uses only the bracket position from this page."
              : device
                ? "Open a print to match a split bracket."
                : "Compare an original .IMG to match a split bracket."}
          </span>
        </div>
      )}
    </div>
  );
}
