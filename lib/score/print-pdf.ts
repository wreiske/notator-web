import type { ImageProfile } from "./img";

const encoder = new TextEncoder();
const limit = 128 * 1024 * 1024;

/** A driver resolution describes the printer dots. Historical GEM pixel
 * words (notably 0xff8d) are preserved in .IMG and cannot set paper size. */
export function sheetDimensions({ paper, printer }: ImageProfile) {
  const { width, height, dpi } = printer;
  const pitch = printer.pitch ?? [dpi, dpi];
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 8192 ||
    height > 8192 ||
    width * height > (printer.pitch ? 24_000_000 : 16_000_000) ||
    pitch.length !== 2 ||
    pitch.some(n => !Number.isInteger(n) || n < 1 || n > 1200) ||
    ![72, 180, 300].includes(dpi)
  )
    throw new Error("Invalid score page size.");
  const mm =
    paper === "a4"
      ? [210, 297]
      : paper === "letter"
        ? [215.9, 279.4]
        : [(width * 25.4) / pitch[0], (height * 25.4) / pitch[1]];
  // Some viewers store the media box as float32 and round up to
  // the next whole device dot. Use the nearest value from below on
  // dot-sized pages so 1064 dots never turn into 1065 at native DPI.
  const [w, h] = mm.map((n, i) => {
    if (paper) return Number(((n * 72) / 25.4).toFixed(5));
    const exact = ((i === 0 ? width : height) * 72) / pitch[i];
    if (Math.fround(exact) <= exact) return exact;
    const lower = Math.fround(exact - exact * 2 ** -24);
    return Number(lower.toFixed(7));
  });
  return {
    w,
    h,
    label: mm.map((n) => Number(n.toFixed(1))).join(" × ") + " mm",
  };
}

async function imageStream(page: Uint8Array, signal?: AbortSignal) {
  const raw = new Blob([page.slice().buffer]);
  if (typeof CompressionStream !== "undefined") {
    const compressed = await new Response(
      raw.stream().pipeThrough(new CompressionStream("deflate"), { signal }),
    ).blob();
    if (compressed.size < raw.size)
      return { data: compressed, filter: "/Filter /FlateDecode" };
  }
  return { data: raw, filter: "" };
}

/** One lossless image per page. Construct the PDF in order and release
 * each uncompressed page before rendering the next. No fonts, source
 * song bytes, paths or arbitrary text enter the PDF syntax. */
export async function scorePdf(
  profile: ImageProfile,
  count: number,
  readPage: (index: number) => Promise<Uint8Array>,
  signal?: AbortSignal,
) {
  const { width, height } = profile.printer;
  const { w, h } = sheetDimensions(profile);
  if (!Number.isInteger(count) || count < 1 || count > 65534)
    throw new Error("Invalid score page count.");
  const parts: BlobPart[] = [];
  const offsets = [0];
  let length = 0;
  function write(item: string | Blob) {
    const data = typeof item === "string" ? encoder.encode(item) : item;
    length += data instanceof Blob ? data.size : data.byteLength;
    if (length > limit)
      throw new Error("Choose a shorter print range for this PDF.");
    parts.push(data);
  }
  function object(value: string, stream?: Blob) {
    offsets.push(length);
    write(offsets.length - 1 + " 0 obj\n<< " + value);
    if (stream) {
      write(" /Length " + stream.size + " >>\nstream\n");
      write(stream);
      write("\nendstream\n");
    } else write(" >>\n");
    write("endobj\n");
  }
  signal?.throwIfAborted();
  write("%PDF-1.7\n%âãÏÓ\n");
  object(
    "/Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None /PickTrayByPDFSize true >>",
  );
  const kids = Array.from({ length: count }, (_, i) => 3 + 3 * i + " 0 R");
  object(
    `/Type /Pages /Count ${count} /Kids [${kids.join(" ")}] /MediaBox [0 0 ${w} ${h}]`,
  );
  // Keep both edges just inside the sheet. Without this guard, a
  // fractional transform can move the first row to y = -1 in PDFium.
  const edge = Math.ceil(Math.max(w, h) * 2 ** -22 * 10000) / 10000;
  const draw = new Blob([
    `q ${(w - 2 * edge).toFixed(7)} 0 0 ${(h - 2 * edge).toFixed(7)} ${edge} ${edge} cm /Score Do Q`,
  ]);
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted();
    const bits = await readPage(i);
    signal?.throwIfAborted();
    if (bits.byteLength !== Math.ceil(width / 8) * height)
      throw new Error("Incomplete score bitmap.");
    const { data, filter } = await imageStream(bits, signal);
    signal?.throwIfAborted();
    const page = 3 + i * 3;
    object(
      `/Type /Page /Parent 2 0 R /Contents ${page + 1} 0 R /Resources << /XObject << /Score ${page + 2} 0 R >> >>`,
    );
    object("", draw);
    // The GEM bit convention is 1 = ink. Disable viewer resampling.
    object(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] /Interpolate false ${filter}`,
      data,
    );
  }
  const start = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  write(
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
      .join(""),
  );
  write(
    `trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${start}\n%%EOF\n`,
  );
  return new Blob(parts, { type: "application/pdf" });
}
