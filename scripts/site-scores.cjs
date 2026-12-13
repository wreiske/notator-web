// Rebuild the feature tour's printed examples using the same score renderer as the app.
// Only the bundled public tutorial files are read. Run with node scripts/site-scores.cjs.
require("../tests/register.cjs");
const { readFileSync, writeFileSync } = require("node:fs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
const { openSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { ScoreView } = require("../components/score/ScoreView.tsx");
initSync({ module: readFileSync("lib/son-parser-wasm/son_parser_bg.wasm") });

async function print(pattern) {
  const doc = await openSonDocument(readFileSync("public/demos/N_TUPLET.SON"));
  try {
    const song = doc.songData();
    const track = song.patterns.find((t) => t.index === pattern).tracks[0];
    const totalTicks = song.ticksPerMeasure * 2;
    const markup = renderToStaticMarkup(
      createElement(ScoreView, {
        tracks: [track],
        trackMetaBySlot: { [track.trackIndex]: doc.trackScoreMetadata(pattern, track.trackIndex) },
        signatures: song.signatures,
        printLayout: doc.printPageLayout(),
        totalTicks,
        ticksPerMeasure: song.ticksPerMeasure,
        options: {
          staffMode: "auto",
          graphics: doc.globalScoreParams(),
          displayQuantize: 0,
          keyFifths: null,
          written: true,
          range: { start: 0, end: totalTicks },
        },
        currentTick: 0,
        isPlaying: false,
        theme: "atari",
        output: true,
        pageMode: true,
        paper: "a4",
      }),
    );
    // The illustration shows a single system on the first sheet.
    const sheet = markup.match(/<svg\b[^>]*data-score-page[^>]*>[\s\S]*?<\/svg>/)?.[0];
    if (!sheet?.includes('data-system="0"') || /<script|\shref=/i.test(sheet))
      throw Error("Expected a self-contained printed system");
    const svg = sheet
      .replace(
        /viewBox="[^"]+" width="\d+" height="\d+"/,
        'viewBox="26 ' + (pattern === 8 ? 152 : 82) + ' 742 140" width="742" height="140"',
      )
      .replace("Score page 1", "N-Tuplet example, pattern " + pattern)
      .replaceAll(' style="cursor:pointer"', "");
    writeFileSync("public/studio/pattern-" + pattern + ".svg", svg + "\n");
  } finally {
    doc.close();
  }
}
(async () => {
  for (const pattern of [2, 5, 8]) await print(pattern);
})();
