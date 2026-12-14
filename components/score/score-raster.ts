import {
  applyPrinterDraft,
  applyPrinterFeed,
  packMonochrome,
  previewRows,
  type ImageProfile,
} from "@/lib/score/img";
import type { InkComparison } from "@/lib/score/print-compare";

// Keep a small border around the visible area. An entire A3 bitmap can
// exceed a mobile browser's canvas limit even though the data fits easily
// as a packed mask. Keep every visible dot at 1:1 when scrolling.
export function previewWindow(size: number, visible: number, scroll: number) {
  const span = Math.min(size, visible + 512);
  const start = Math.max(
    0,
    Math.min(size - span, Math.floor(scroll / 256) * 256 - 128),
  );
  return { start, span };
}

export function watchPreview(
  canvas: HTMLCanvasElement,
  bits: Uint8Array,
  printer: ImageProfile["printer"],
  actual: boolean,
  changes?: InkComparison,
) {
  const backing = canvas.parentElement!;
  const viewport = backing.parentElement!;
  let drawn = "";
  function paint() {
    // Fit shows the shape on paper. Actual dots preserves one screen pixel
    // per source dot for inspecting the two masks.
    const aspect =
      printer.pitch && !actual ? printer.pitch[1] / printer.pitch[0] : 1;
    const paperWidth = printer.width * aspect;
    const scale = actual
      ? 1
      : Math.min(
          1,
          viewport.clientWidth / paperWidth,
          viewport.clientHeight / printer.height,
        );
    if (!scale) return;
    const density = actual ? 1 : Math.max(1, window.devicePixelRatio);
    const factor = Math.min(1, scale * density);
    const width = Math.max(
      1,
      Math.floor(Math.min(printer.width, paperWidth * factor)),
    );
    const height = Math.max(1, Math.floor(printer.height * factor));
    const across = actual
      ? previewWindow(width, viewport.clientWidth, viewport.scrollLeft)
      : { start: 0, span: width };
    const down = actual
      ? previewWindow(height, viewport.clientHeight, viewport.scrollTop)
      : { start: 0, span: height };
    const w = Math.max(1, Math.floor(paperWidth * scale));
    const h = Math.max(1, Math.floor(printer.height * scale));
    const key = [w, h, across.start, across.span, down.start, down.span].join(
      "/",
    );
    if (key === drawn) return;
    backing.style.width = w + "px";
    backing.style.height = h + "px";
    canvas.width = across.span;
    canvas.height = down.span;
    canvas.style.left = across.start + "px";
    canvas.style.top = down.start + "px";
    canvas.style.width = actual ? across.span + "px" : "100%";
    canvas.style.height = actual ? down.span + "px" : "100%";
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    for (let y = 0; y < down.span; y += 64) {
      const block = ctx.createImageData(
        across.span,
        Math.min(64, down.span - y),
      );
      previewRows(
        bits,
        printer,
        width,
        height,
        down.start + y,
        block.data,
        changes,
        across.start,
        across.span,
      );
      ctx.putImageData(block, 0, y);
    }
    drawn = key;
  }
  if (!actual) viewport.scrollLeft = viewport.scrollTop = 0;
  paint();
  const observer = new ResizeObserver(paint);
  observer.observe(viewport);
  if (actual) viewport.addEventListener("scroll", paint, { passive: true });
  return () => {
    observer.disconnect();
    viewport.removeEventListener("scroll", paint);
  };
}

/** Size SVG paths before rasterization. A hairline thinner than a device
 * dot can otherwise vanish at fractional staff positions, especially when
 * an entire ensemble is scaled down to fit the small 72 dpi driver. */
export function sizeSheet(svg: SVGSVGElement, { grid: printer, page }: ImageProfile) {
  svg.setAttribute("width", String(printer.width));
  svg.setAttribute("height", String(printer.height));
  const ratio = Math.min(
    printer.width / page.width,
    printer.height / page.height,
  );
  for (const group of svg.querySelectorAll<SVGGElement>(
    "g[data-print-scale]",
  )) {
    const scale = Number(group.dataset.printScale) * ratio;
    if (scale <= 0) continue;
    for (const line of group.querySelectorAll("line[stroke-width]")) {
      const stroke = Number(line.getAttribute("stroke-width"));
      if (stroke > 0 && stroke * scale < 0.94)
        line.setAttribute("stroke-width", String(0.94 / scale));
    }
  }
  return new XMLSerializer().serializeToString(svg);
}

export async function rasterPage(
  sheet: SVGSVGElement,
  profile: ImageProfile,
  signal: AbortSignal,
) {
  const { width, height, dpi } = profile.grid;
  const canvas = document.createElement("canvas");
  const image = new Image();
  const url = URL.createObjectURL(
    new Blob([sizeSheet(sheet, profile)], {
      type: "image/svg+xml;charset=utf-8",
    }),
  );
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    canvas.width = width;
    // An A3 driver at full resolution exceeds some browsers' canvas
    // area limit. Rasterize in bands at their original pixel positions.
    canvas.height = Math.min(height, 1024);
    const ctx = canvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true,
    });
    if (!ctx) throw new Error("The browser could not create the score bitmap.");
    ctx.fillStyle = "#fff";
    const stride = Math.ceil(width / 8);
    const bitmap = new Uint8Array(stride * height);
    for (let y = 0; y < height; y += 64) {
      const offset = y % canvas.height;
      if (!offset) {
        ctx.fillRect(0, 0, width, canvas.height);
        ctx.drawImage(image, 0, -y, width, height);
      }
      const block = ctx.getImageData(
        0,
        offset,
        width,
        Math.min(64, height - y),
      );
      const packed = packMonochrome(
        block.data,
        width,
        dpi,
        "dpi" in profile.page,
      );
      bitmap.set(packed, stride * y);
    }
    return applyPrinterFeed(applyPrinterDraft(bitmap, profile), profile.feed);
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
