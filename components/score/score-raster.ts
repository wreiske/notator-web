import { packMonochrome, type ImageProfile } from "@/lib/score/img";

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
  preview?: HTMLCanvasElement,
) {
  const { width, height, dpi } = profile.printer;
  const canvas = preview ?? document.createElement("canvas");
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
      if (!preview) continue;
      for (let i = 0, row = 0; row < block.height; row++) {
        for (let x = 0; x < width; x++, i += 4) {
          const color =
            packed[row * stride + (x >> 3)] & (128 >> (x & 7)) ? 0 : 255;
          block.data[i] = block.data[i + 1] = block.data[i + 2] = color;
          block.data[i + 3] = 255;
        }
      }
      ctx.putImageData(block, 0, y);
    }
    return bitmap;
  } finally {
    URL.revokeObjectURL(url);
    if (!preview) canvas.width = canvas.height = 0;
  }
}
