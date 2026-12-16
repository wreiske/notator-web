// Rebuild responsive illustrations and social artwork after a production build.
// Reuse the exported fonts so rendering needs no font service or local installation.
require("../tests/register.cjs");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
const sharp = require("sharp");
const fontkit = require("fontkit");
const { decompress } = require("wawoff2");
const { logoPath } = require("../lib/site/brand.ts");
const { shareImage } = require("../lib/site/meta.ts");
const { guides } = require("../lib/site/guides.ts");
const { features, tourPath } = require("../lib/site/tour.ts");

const ink = "#20201e",
  signal = "#ff5923",
  paper = "#faf8f1";
const arts = ["disk", "keys", "score", "midi", "cloud", "listen"];

// /studio has a one-day cache lifetime. A changed encoding needs a new
// cache key at both the edge and the browser, even after a successful deploy.
function versioned(file) {
  const bytes = fs.readFileSync("public" + file);
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  return `${file}?v=${version}`;
}

async function avifSet(master, widths, route, effort) {
  const variants = [];
  for (const width of widths) {
    const file = route(width);
    await master.clone().resize(width).avif({ quality: 49, effort }).toFile("public" + file);
    variants.push(`${versioned(file)} ${width}w`);
  }
  return variants.join(", ");
}

// The largest WebP is the master. Keep browsers without AVIF and the
// social card in sync when the illustration is replaced.
async function machineFallback(master) {
  const file = (width) => `/studio/atari-${width}.webp`;
  for (const width of [640, 960]) {
    await master.clone().resize(width).webp({ quality: 87, effort: 6 }).toFile("public" + file(width));
  }
  return {
    src: versioned(file(960)),
    srcSet: [640, 960, 1440].map((w) => `${versioned(file(w))} ${w}w`).join(", "),
  };
}

async function fonts() {
  const dir = "out/_next/static/media";
  const faces = {};
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".woff2"))) {
    const f = fontkit.create(Buffer.from(await decompress(fs.readFileSync(path.join(dir, file)))));
    if (!f.hasGlyphForCodePoint(0x41) || !f.hasGlyphForCodePoint(0x2019)) continue;
    if (f.familyName === "Geist") faces.sans = f;
    else if (f.familyName === "Geist Mono") faces.mono = f;
    else if (f.familyName.startsWith("Newsreader")) faces.italic = f;
  }
  if (Object.keys(faces).length !== 3)
    throw Error("Run npm run build to export the public site fonts first.");
  return faces;
}

function width(face, word, size, space = 0) {
  const run = face.layout(word);
  return size * (run.advanceWidth / face.unitsPerEm + run.glyphs.length * space);
}

function lettering(face, words, x, y, size, space = 0, color = ink) {
  const run = face.layout(words);
  let offset = 0;
  const paths = run.glyphs.map((g, i) => {
    const position = run.positions[i];
    const glyph = `<path transform="translate(${offset + position.xOffset} ${position.yOffset})" d="${g.path.toSVG()}"/>`;
    offset += position.xAdvance + space * face.unitsPerEm;
    return glyph;
  });
  const scale = size / face.unitsPerEm;
  return `<g transform="translate(${x} ${y}) scale(${scale} -${scale})" fill="${color}">${paths.join("")}</g>`;
}

function heading(face, title) {
  const words = title.split(" "),
    tracking = -0.05;
  // Balance lines with a ragged right edge and no stranded one-word last line.
  for (let size = 82; size >= 48; size -= 2) {
    const memo = new Map();
    function wrap(i, left) {
      if (i === words.length) return { cost: 0, lines: [] };
      if (left === 0) return;
      const key = i + ":" + left;
      if (memo.has(key)) return memo.get(key);
      let best;
      for (let j = i + 1; j <= words.length; j++) {
        const line = words.slice(i, j).join(" ");
        const span = width(face, line, size, tracking);
        if (span > 670) break;
        const rest = wrap(j, left - 1);
        if (!rest) continue;
        const cost = (670 - span) ** 2 + rest.cost;
        if (!best || cost < best.cost) best = { cost, lines: [line, ...rest.lines] };
      }
      memo.set(key, best);
      return best;
    }
    const result = wrap(0, 3);
    if (!result) continue;
    return result.lines
      .map((w, i) =>
        lettering(
          face,
          w,
          66,
          363 + (i - (result.lines.length - 1) / 2) * size * 1.03,
          size,
          tracking,
        ),
      )
      .join("");
  }
  throw Error("Title does not fit " + title);
}

const covers = [
  ["/", "Atari ST MIDI sequencer"],
  ["/son-to-midi", "Atari ST .SON to MIDI converter", "disk", "Converter"],
  ["/player", "Open the sequencer", "keys"],
  ["/community", "Community songs", "listen"],
  ["/guides", "Guides and how-tos", "disk"],
  ["/features", "Explore the studio", "keys"],
  ["/compatibility", "Notator SL 3.21 compatibility", "midi"],
  ["/whats-new", "What’s new online?", "cloud"],
  ["/about", "About the project", "keys"],
  ["/glossary", "Notator & MIDI glossary", "score"],
  ["/faq", "Common questions", "score"],
  ["/demos", "Eight songs and exercises", "listen"],
  ...guides.map((g) => ["/guides/" + g.slug, g.title, g.art, "Guides / " + g.topic]),
  ...features.map((f) => [tourPath(f.id), f.title, f.art, "Studio tour / " + f.name]),
];

function svg(width, height, body) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  );
}

async function icons() {
  const sizes = [16, 32, 48, 64, 128, 256];
  const mark = svg(
    512,
    512,
    `<rect width="512" height="512" rx="110" fill="${signal}"/><path fill="${ink}" transform="translate(62 68) scale(10.25)" d="${logoPath}"/>`,
  );
  await sharp(mark).png().toFile("public/studio/mark.png");
  const icons = await Promise.all(sizes.map((n) => sharp(mark).resize(n).png().toBuffer()));
  const header = Buffer.alloc(6 + icons.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(icons.length, 4);
  let offset = header.length;
  icons.forEach((data, i) => {
    const at = 6 + i * 16;
    header[at] = header[at + 1] = sizes[i] % 256;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  fs.writeFileSync("app/favicon.ico", Buffer.concat([header, ...icons]));
}

async function render() {
  const { sans, mono, italic } = await fonts();
  const bold = sans.getVariation({ wght: 665 });
  const label = mono.getVariation({ wght: 540 });
  const symbol = `<path transform="translate(64 45) scale(1.32)" d="${logoPath}" fill="${signal}"/>`;
  const logo = symbol + lettering(bold, "Notator Online", 125, 84, 39, -0.057);
  const stripes = ["#ff5320", "#ff7639", "#ffab52", "#f6c971"]
    .map((c, i) => `<path d="M${65 + 14 * i} 189l9-22h11l-9 22z" fill="${c}"/>`)
    .join("");
  const footer =
    `<path d="M66 515H1134" stroke="#c8c7be" stroke-width="2"/>` +
    lettering(label, "NOTATOR.ONLINE", 66, 576, 23, 0.04) +
    lettering(label, "PLAY     EDIT     SHARE", 817, 576, 21, 0.05);
  const artwork = {};
  fs.mkdirSync("public/studio/art", { recursive: true });
  const machine = sharp("public/studio/atari-1440.webp");
  const sources = {
    atari: await avifSet(
      machine,
      [640, 768, 960, 1120, 1440],
      (width) => `/studio/atari-${width}.avif`,
      8,
    ),
    atariWebp: await machineFallback(machine),
  };
  for (const [i, name] of arts.entries()) {
    const cell = sharp("scripts/assets/objects.webp").extract({
      left: (i % 3) * 512,
      top: Math.floor(i / 3) * 512,
      width: 512,
      height: 512,
    });
    artwork[name] = await cell.clone().resize(395).png().toBuffer();
    sources[name] = await avifSet(
      cell, [240, 360, 480],
      (width) => `/studio/art/${name}${width === 480 ? "" : "-" + width}.avif`,
      7,
    );
    await cell
      .clone()
      .resize(480)
      .webp({ quality: 84, effort: 5 })
      .toFile("public/studio/art/" + name + ".webp");
  }
  const atari = await machine.resize(553).png().toBuffer();
  const hero =
    lettering(bold, "Your Atari ST", 62, 305, 92, -0.064) +
    lettering(bold, "studio,", 62, 402, 92, -0.064) +
    lettering(italic, "online.", 346, 405, 99, -0.055) +
    `<path d="M352 421Q470 401 590 420L588 427Q470 414 352 432Z" fill="${signal}"/>`;
  for (const [url, title, object, subtitle] of covers) {
    const dir = path.join("public", shareImage(url));
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const line = subtitle ?? (object ? "Notator Online" : "Sequencer & .SON converter");
    const cover = svg(
      1200,
      630,
      `<rect width="1200" height="630" fill="${paper}"/>` +
        logo +
        stripes +
        lettering(label, line.toUpperCase(), 143, 186, 22, 0.05) +
        (object ? heading(bold, title) : hero) +
        footer,
    );
    const foreground = object
      ? { input: artwork[object], left: 760, top: 100 }
      : { input: atari, left: 621, top: 65 };
    await sharp(cover)
      .composite([foreground])
      .jpeg({ quality: 89, mozjpeg: true, chromaSubsampling: "4:4:4" })
      .toFile(dir);
  }
  sources.atariCard = versioned(shareImage("/"));
  fs.writeFileSync("lib/site/artwork.json", JSON.stringify(sources, null, 2) + "\n");
  await icons();
  console.log("Rendered the site icon and " + covers.length + " article and feature cards.");
}

module.exports = { fonts, width };
if (require.main === module) render();
