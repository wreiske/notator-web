"use client";

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ScoreView, type ScoreViewProps } from "./ScoreView";
import type {
  GlobalScoreParams,
  PrintPageLayout,
} from "@/lib/son-parser/types";
import { PAPER, scoreRange } from "@/lib/score/pages";

export type PrintFromLayout = (
  layout: PrintPageLayout,
  graphics?: GlobalScoreParams,
) => void;

export type ScoreOutput = Pick<
  ScoreViewProps,
  | "tracks"
  | "signatures"
  | "totalTicks"
  | "ticksPerMeasure"
  | "options"
  | "trackMetaBySlot"
  | "printLayout"
  | "paper"
  | "imagePage"
  | "songTitle"
  | "theme"
>;

const ns = "http://www.w3.org/2000/svg";

/** Build fresh, static artwork. No cursor, selection, play position, scroll
 * offset or app chrome can leak into the print job. Titles and lyrics are
 * always text nodes, including when supplied by a shared song. */
function renderScore(props: ScoreOutput, paged: boolean) {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <ScoreView
          {...props}
          imagePage={paged ? props.imagePage : undefined}
          pageMode={paged}
          output
          currentTick={0}
          isPlaying={false}
          catchPlayhead={false}
        />,
      ),
    );
    const art = Array.from(
      host.querySelectorAll<SVGSVGElement>(
        paged ? "svg[data-score-page]" : "#notator-score-svg",
      ),
      (svg) => svg.cloneNode(true) as SVGSVGElement,
    );
    if (!art.length) throw new Error("No music within the selected range.");
    for (const svg of art) {
      // React creates a plain xmlns attribute in an HTML document.
      // XMLSerializer supplies the namespace from the SVG element itself.
      svg.removeAttribute("xmlns");
      svg.removeAttribute("class");
      svg.removeAttribute("id");
      for (const el of svg.querySelectorAll<SVGElement>("[style]"))
        el.style.removeProperty("cursor");
    }
    return art;
  } finally {
    root.unmount();
  }
}

export function imageSheets(props: ScoreOutput, page: import('@/lib/score/print-spacing').PrintSurface) {
  return renderScore({ ...props, theme: "atari", imagePage: page }, true);
}

export function downloadScore(
  props: ScoreOutput,
  paged: boolean,
  name: string,
) {
  const art = renderScore(props, paged);
  let svg = art[0];
  if (art.length > 1) {
    const { width, height } = props.imagePage ?? PAPER[props.paper ?? "a4"];
    svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height * art.length));
    svg.setAttribute("viewBox", `0 0 ${width} ${height * art.length}`);
    for (const [i, sheet] of art.entries()) {
      sheet.setAttribute("y", String(i * height));
      svg.append(sheet);
    }
  }
  const bytes = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([bytes], { type: "image/svg+xml;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${name.replace(/[^\p{L}\p{N}_.-]+/gu, "_")}.svg`;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  }
}

export function printScore(props: ScoreOutput, useLimits = true) {
  const paper = PAPER[props.paper ?? "a4"];
  const range = useLimits ? scoreRange(props.printLayout, props.options.fileTickScale) : undefined;
  const sheets = renderScore(
    { ...props, theme: "atari", options: { ...props.options, range } },
    true,
  );
  const frame = document.createElement("iframe");
  frame.title = "Printable score";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;top:0;left:-10000px;width:1px;height:1px;border:0";
  document.body.append(frame);
  const win = frame.contentWindow;
  if (!win) {
    frame.remove();
    throw new Error("The browser could not open print preview.");
  }
  try {
    const doc = win.document;
    doc.title = props.songTitle || "Notator Score";
    const style = doc.createElement("style");
    style.textContent = `@page {size: ${paper.name}; margin:0}
      html,body{margin:0;padding:0;background:white}
      svg[data-score-page]{display:block;width:100%;height:99.9vh;break-inside:avoid}
      svg[data-score-page]+svg[data-score-page]{break-before:page}`;
    doc.head.append(style);
    for (const sheet of sheets) doc.body.append(doc.importNode(sheet, true));
    // Printing is a direct result of the click, with no pop-ups or HTML parsing.
    // Some engines finish asynchronously, so do not tear down on print() return.
    const cleanup = () => frame.remove();
    win.addEventListener("afterprint", cleanup, { once: true });
    window.setTimeout(cleanup, 300_000);
    win.focus();
    win.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}
