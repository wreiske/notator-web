import {
  packMonochrome,
  previewRows,
  type ImageProfile,
} from "@/lib/score/img";
import type { InkComparison } from "@/lib/score/print-compare";

export function drawPreview(
  canvas: HTMLCanvasElement,
  bits: Uint8Array,
  printer: ImageProfile["printer"],
  actual: boolean,
  changes?: InkComparison,
) {
  const viewport = canvas.parentElement!;
  const scale = actual
    ? 1
    : Math.min(
        1,
        viewport.clientWidth / printer.width,
        viewport.clientHeight / printer.height,
      );
  if (!scale) return;
  const density = actual ? 1 : Math.max(1, window.devicePixelRatio);
  const factor = Math.min(1, scale * density);
  const width = Math.max(1, Math.floor(printer.width * factor));
  const height = Math.max(1, Math.floor(printer.height * factor));
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = Math.floor(printer.width * scale) + "px";
  canvas.style.height = Math.floor(printer.height * scale) + "px";
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  for (let y = 0; y < height; y += 64) {
    const block = ctx.createImageData(width, Math.min(64, height - y));
    previewRows(bits, printer, width, height, y, block.data, changes);
    ctx.putImageData(block, 0, y);
  }
}

/** Size SVG paths before rasterization. A hairline thinner than a device
 * dot can otherwise vanish at fractional staff positions, especially when
 * an entire ensemble is scaled down to fit the small 72 dpi driver. */
export function sizeSheet(svg: SVGSVGElement, { printer, page }: ImageProfile) {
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
  const { width, height, dpi } = profile.printer;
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
    canvas.height = height;
    const ctx = canvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true,
    });
    if (!ctx) throw new Error("The browser could not create the score bitmap.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const stride = Math.ceil(width / 8);
    const bitmap = new Uint8Array(stride * height);
    for (let y = 0; y < height; y += 64) {
      const block = ctx.getImageData(0, y, width, Math.min(64, height - y));
      const packed = packMonochrome(
        block.data,
        width,
        dpi,
        "dpi" in profile.page,
      );
      bitmap.set(packed, stride * y);
    }
    return bitmap;
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
