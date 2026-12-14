// Optional check against the rendered SVG, including the React component and
// monochrome threshold. Requires sharp, installed with Next on most systems.
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { keys, notes, song, layout, surface } = require("./staff321.cjs");
const { sheets, digest } = require("./format321.cjs");
const { ScoreView } = require("../../components/score/ScoreView.tsx");
const { packMonochrome } = require("../../lib/score/img.ts");
const references = require("../../tests/staff321.json");

async function render(
  p,
  { legacyEndBracket = false, legacyBracketStrips, legacySlurs = false, legacyNarrow = false, legacyFontReduction = false, localFonts = {} } = {},
) {
  const d = await song(p);
  try {
    const img = { ...surface(p), bandRows: p.bandRows };
    const { parts, meta } = sheets(d, { full: !p.width }, img);
    const songData = d.songData();
    const totalTicks = p.ticks ?? (p.bars ?? 2) * 768;
    const markup = renderToStaticMarkup(
      createElement(ScoreView, {
        tracks: parts,
        trackMetaBySlot: meta,
        signatures: songData.signatures,
        options: {
          staffMode: "auto",
          graphics: d.globalScoreParams(),
          typography: { local: localFonts, fonts: d.scoreFonts(), styles: d.scoreFontStyles() },
          displayQuantize: 0,
          keyFifths: null,
          written: true,
          separateBars: !p.width,
          fullScore: !p.width,
          range: { start: p.start ?? 0, end: totalTicks },
        },
        printLayout: d.printPageLayout(),
        totalTicks,
        ticksPerMeasure: songData.ticksPerMeasure,
        currentTick: 0,
        isPlaying: false,
        theme: "atari",
        output: true,
        pageMode: true,
        imagePage: { ...img, legacyEndBracket, legacyBracketStrips, legacySlurs, legacyNarrow, legacyFontReduction },
      }),
    );
    const artwork = markup.match(
      /<svg\b[^>]*data-score-page[^>]*>[\s\S]*?<\/svg>/g,
    );
    assert.ok(artwork?.length >= (p.page ?? 1), "Missing score page");
    const { width, height, dpi } = img;
    const frame =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '" viewBox="0 0 ' +
      width +
      " " +
      height +
      '">';
    const xml = artwork[(p.page ?? 1) - 1].replace(/^<svg[^>]*>/, frame);
    const { data, info } = await sharp(Buffer.from(xml))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 4);
    return packMonochrome(
      new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
      width,
      dpi,
      true,
    );
  } finally {
    d.close();
  }
}

async function main() {
  const totals = { pages: 0, signs: 0, stems: 0, bars: 0 };
  for (const [name, p] of Object.entries({ ...keys, ...notes })) {
    const rows = await layout(p);
    assert.equal(digest(JSON.stringify(rows)), references[name], name);
    const bitmap = await render(p);
    const stride = p.width / 8;
    // A glyph can have rounded ends. Sample the central verticals rather
    // than requiring every antialiased pixel to match an Atari bitmap.
    function vertical(kind, x, y, n, fraction) {
      let dark = 0;
      for (let j = 0; j < n; j++) {
        if (bitmap[(y + j) * stride + (x >> 3)] & (128 >> (x & 7))) dark++;
      }
      assert.ok(
        dark >= fraction * n,
        [name, kind, x, y, dark + "/" + n].join(" "),
      );
    }
    for (const row of rows) {
      for (const { kind, x, y } of row.accidentals) {
        vertical(kind, x, y - Math.floor(row.step * 0.8), row.step, 0.85);
        totals.signs++;
      }
      for (const [i, x] of row.stems.entries()) {
        const top = row.attacks ? row.attacks[i] - 3.5 * row.step : row.y;
        vertical("stem", x, top, 3 * row.step, 0.9);
        totals.stems++;
      }
      for (const x of row.bars) {
        vertical("bar", x, row.y, 4 * row.step, 0.92);
        totals.bars++;
      }
    }
    totals.pages++;
  }
  console.log(totals);
}
module.exports = { render };
if (require.main === module) void main();
