import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { triggerDownload } from "@/lib/notator/download";
import { previewRows, type ImageProfile } from "@/lib/score/img";
import { printerTestSheet, sheetDimensions } from "@/lib/score/print-pdf";
import {
  checkPlacement,
  inkBounds,
  paperStocks,
  paperSize,
  placeOnPaper,
  type PaperSetup,
  type Placement,
  type Stock,
} from "@/lib/score/paper-check";

const field =
  "min-h-10 min-w-0 w-full rounded border border-notator-border bg-notator-panel px-2 text-base text-notator-text tabular-nums focus:border-notator-cyan sm:text-sm";
const button =
  "notator-btn min-h-10 rounded border-notator-border bg-notator-panel px-3 py-2 disabled:opacity-50";
const nominal = {
  across: "100",
  down: "100",
  margin: "0",
  right: "0",
  lower: "0",
};

function mm(value: string) {
  return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value.trim())
    ? Number(value.trim().replace(",", "."))
    : NaN;
}

/** A bounded preview of the score on the physical sheet. Use the same ink
 * reduction as the main preview, independent of any comparison overlay. */
function PaperPreview({
  profile,
  bits,
  area,
  clipped,
}: {
  profile: ImageProfile;
  bits: Uint8Array;
  area: Placement;
  clipped: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = profile.printer;
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const scale = Math.min(1, 640 / width, 640 / height);
    el.width = Math.max(1, Math.floor(width * scale));
    el.height = Math.max(1, Math.floor(height * scale));
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const view = ctx.createImageData(el.width, el.height);
    previewRows(bits, { width, height }, el.width, el.height, 0, view.data);
    ctx.putImageData(view, 0, 0);
  }, [bits, width, height]);
  const xp = (mm: number) => (mm / area.paper.width) * 100 + "%";
  const yp = (mm: number) => (mm / area.paper.height) * 100 + "%";
  return (
    <div className="flex min-h-40 items-center justify-center rounded bg-notator-panel p-3">
      <div
        className="relative w-full overflow-hidden bg-white shadow-sm ring-1 ring-notator-border"
        style={{
          aspectRatio: area.paper.width / area.paper.height,
          maxWidth: Math.min(260, (200 * area.paper.width) / area.paper.height),
        }}
      >
        <canvas
          ref={canvas}
          aria-label="Score on selected paper"
          className="absolute max-w-none"
          style={{
            left: xp(area.x),
            top: yp(area.y),
            width: xp(area.width),
            height: yp(area.height),
          }}
        />
        <span
          aria-hidden="true"
          className="absolute border border-dashed"
          style={{
            inset: yp(area.margin) + " " + xp(area.margin),
            borderColor: clipped ? "#b1420c" : "#128197",
          }}
        />
      </div>
    </div>
  );
}

interface Props {
  profile: ImageProfile;
  bits?: Uint8Array;
  page: number;
  total: number;
  save: (settings: PaperSetup) => Promise<string | undefined>;
}

/** Separate export. Test measurements never change a driver, .IMG, song,
 * reference comparison or the regular PDF. */
export function PrintSizeCheck({ profile, bits, page, total, save }: Props) {
  const [open, setOpen] = useState(false);
  const [stock, setStock] = useState<Stock>(profile.paper ?? "a4");
  const [landscape, setLandscape] = useState(false);
  const [values, setValues] = useState(nominal);
  const [error, setError] = useState("");
  const source = sheetDimensions(profile);
  const target = { stock, landscape };
  const sheet = paperSize(target);
  const ink = useMemo(
    () => (open && bits ? inkBounds(bits, profile.printer) : null),
    [open, bits, profile.printer],
  );
  const settings = {
    ...target,
    across: mm(values.across),
    down: mm(values.down),
    margin: mm(values.margin),
    right: mm(values.right),
    lower: mm(values.lower),
  };
  function layout() {
    try {
      return placeOnPaper(source, settings);
    } catch (e) {
      return e instanceof Error ? e.message : "Check the paper measurements.";
    }
  }
  const area = layout();
  const check =
    typeof area === "string"
      ? { warning: area, clearance: undefined }
      : checkPlacement(area, ink);
  function input(key: keyof typeof nominal, label: string) {
    const shift = key === "right" || key === "lower";
    return (
      <label className="grid min-w-0 gap-1">
        {label}
        <input
          inputMode={shift ? "text" : "decimal"}
          autoComplete="off"
          className={field}
          maxLength={8}
          value={values[key]}
          onChange={(e) => {
            setValues({ ...values, [key]: e.target.value });
            setError("");
          }}
        />
      </label>
    );
  }
  function reset() {
    setValues(nominal);
    setError("");
  }
  function downloadTest() {
    try {
      setError("");
      triggerDownload(
        printerTestSheet(target),
        "Notator-" + stock + (landscape ? "-landscape" : "") + "-test.pdf",
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save the test sheet.",
      );
    }
  }
  async function downloadCopy() {
    setError("");
    const issue = await save(settings);
    if (issue) setError(issue);
  }
  return (
    <details
      className="w-full min-w-0 rounded border border-notator-border bg-notator-bg text-sm"
      onToggle={(e) => {
        if (e.currentTarget === e.target) setOpen(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer px-3 py-2.5 font-medium">
        Check printed size
      </summary>
      {open && (
        <div className="grid min-w-0 gap-3 px-3 pb-3 text-xs leading-relaxed">
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <label className="grid min-w-0 gap-1">
              Print copy paper
              <select
                className={field}
                value={stock}
                onChange={(e) => {
                  setStock(e.target.value as Stock);
                  reset();
                }}
              >
                {Object.entries(paperStocks).map(([key, p]) => (
                  <option key={key} value={key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1">
              Orientation
              <select
                className={field}
                value={landscape ? "wide" : "tall"}
                onChange={(e) => {
                  setLandscape(e.target.value === "wide");
                  reset();
                }}
              >
                <option value="tall">Portrait</option>
                <option value="wide">Landscape</option>
              </select>
            </label>
            <button
              type="button"
              className={button + " col-span-2 sm:col-span-1"}
              onClick={downloadTest}
            >
              Test sheet (.PDF)
            </button>
          </div>
          <p className="text-notator-text-muted">
            Print the test sheet at{" "}
            <strong className="text-notator-text">100%</strong>. Measure its
            square and enter both lengths in mm. Use the edge marks to set the
            margin. Changing paper or orientation resets the measurements.
          </p>
          <div className="grid grid-cols-3 gap-2">
            {input("across", "Width (mm)")}
            {input("down", "Height (mm)")}
            {input("margin", "Margin (mm)")}
          </div>
          <div className="grid min-w-0 items-start gap-3 sm:grid-cols-[2fr_3fr]">
            {bits && (
              <div className={typeof area === "string" ? "invisible" : ""}>
                <PaperPreview
                  profile={profile}
                  bits={bits}
                  area={
                    typeof area === "string"
                      ? placeOnPaper(source, {
                          ...target,
                          across: 100,
                          down: 100,
                          right: 0,
                          lower: 0,
                          margin: 0,
                        })
                      : area
                  }
                  clipped={!!check.warning}
                />
              </div>
            )}
            <div className="grid min-w-0 gap-2">
              <div className="tabular-nums">
                <p className="font-medium">
                  Page {page} of {total} · {sheet.width} × {sheet.height} mm
                </p>
                <p className="min-h-[2lh] text-notator-text-muted">
                  {typeof area === "string" ? (
                    "Scale pending"
                  ) : (
                    <>
                      Scale across {(area.scaleX * 100).toFixed(2)}% · down{" "}
                      {(area.scaleY * 100).toFixed(2)}%
                    </>
                  )}
                </p>
              </div>
              <div role="status" className="min-h-[3.75rem] wrap-anywhere">
                {check.warning ? (
                  <span className="text-notator-amber">{check.warning}</span>
                ) : !bits ? (
                  "Preparing page…"
                ) : check.clearance == null ? (
                  "Blank page."
                ) : (
                  <>
                    Nearest ink is{" "}
                    <strong>
                      {Math.max(0, check.clearance).toFixed(1)} mm
                    </strong>{" "}
                    from the edge of the PDF.
                  </>
                )}
              </div>
              <details>
                <summary className="cursor-pointer py-1 text-notator-cyan">
                  Shift the score
                </summary>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {input("right", "Right (mm)")}
                  {input("lower", "Down (mm)")}
                </div>
                <p className="mt-1 text-notator-text-muted">
                  Use negative values to move left or up.
                </p>
              </details>
              <button
                type="button"
                className={button + " text-notator-cyan"}
                onClick={downloadCopy}
                disabled={!bits || !!check.warning}
              >
                Save print copy (.PDF)
              </button>
              <button
                type="button"
                className="min-h-8 text-notator-text-muted underline underline-offset-2"
                onClick={reset}
              >
                Reset measurements
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="text-notator-amber">
              {error}
            </p>
          )}
          <p className="text-notator-text-muted">
            The print copy checks every page against the dashed margin. Print it
            at 100% with the same settings. Regular PDF and GEM exports keep
            their original size.
          </p>
        </div>
      )}
    </details>
  );
}
