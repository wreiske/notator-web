const test = require("node:test");
const assert = require("node:assert/strict");
const { run } = require("../tools/oracle/grid-inputs321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { song } = require("../tools/oracle/launch321.cjs");
const { block } = require("../tools/oracle/buffer321.cjs");
const {
  AttackTicks,
  tickRanges,
} = require("../components/dialogs/AttackTicks.tsx");
const { GroovePreview } = require("../components/dialogs/GroovePreview.tsx");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");

test("Independent grids retain every original attack and protect the last release", async () => {
  const stats = await run(".", "test");
  assert.deepEqual(stats, {
    tracks: 120,
    normal: 60,
    collisions: 60,
    records: 276120,
    attacks: 138060,
    restored: 69060,
    different: 60564,
    complete: 30960,
    ambiguous: 30420,
    outside: 5463,
    digest: "0931005825cd291c7b0115b453492d4946bce4f79ba8e7a2f4d8bf117e14e7f4",
  });
});

test("Independent inputs reject an off-grid attack and preserve gap and wrap information", async (t) => {
  const raw = await openSonDocument(await song(120, 1, 0));
  t.after(() => raw.close());
  raw.setTrackNotes(1, 4, [
    { start: 0, end: 12, key: 60, velocity: 77 },
    { start: 1, end: 12, key: 63, velocity: 88 },
  ]);
  const bytes = Buffer.from(raw.toBytes());
  const target = block(bytes, 36);
  target[4] = 9; // 1/96 is eight ticks at 192 PPQN.
  target.writeUIntBE(0x900000, 45, 3);
  const d = await openSonDocument(bytes);
  t.after(() => d.close());
  const preview = (mode) =>
    d.timingEdit(1, 4, {
      kind: "quantize",
      index: 10,
      mode,
      range: 0,
      strength: 100,
    });
  for (const mode of [0, 1, 2])
    assert.equal(preview(mode).memory.attackTicks, undefined);
  const saved = preview(4);
  assert.equal(saved.lastTick, false);
  const ticks = saved.memory.attackTicks;
  assert.deepEqual(ticks, [
    { off: -7680, candidates: [-7680, 1040892, 1040893, 1040894] },
    { off: 1, candidates: [] },
  ]);
  assert.equal(tickRanges(ticks[0].candidates), "-7680, 1040892 to 1040894");
  assert.equal(tickRanges([]), "None");
  const html = renderToStaticMarkup(
    createElement(AttackTicks, {
      before: saved.before,
      ticks,
      ppq: saved.ppq,
      grid: 9,
      mode: 4,
      filename: "possible",
    }),
  );
  assert.match(html, /This grid alone/);
  assert.match(html, /All ticks CSV/);
  const warning = renderToStaticMarkup(
    createElement(GroovePreview, {
      preview: { ...saved, lastTick: true },
      bpm: 120,
    }),
  );
  assert.match(warning, /last usable file tick/);
  assert.deepEqual(Buffer.from(d.toBytes()), bytes);
});
