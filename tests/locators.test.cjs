const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
require("./register.cjs");
const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
initSync({
  module: readFileSync(
    join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});
const {
  newSonDocument,
  openSonDocument,
} = require("../lib/son-parser/wasm-adapter.ts");
const {
  formatNotatorPos,
  parseNotatorPos,
  lastLocatorTick,
} = require("../lib/notator/format.ts");
const {
  SongSettingsDialog,
} = require("../components/tracks/SongSettingsDialog.tsx");
const signatures = [
  { tick: 0, bar: 0, numerator: 4, denominator: 4, barTicks: 768 },
  { tick: 768, bar: 1, numerator: 3, denominator: 8, barTicks: 288 },
  { tick: 1056, bar: 2, numerator: 5, denominator: 16, barTicks: 240 },
];

test("every sub-tick round trips across meter changes, with file limits enforced", () => {
  for (const scale of [1, 2]) {
    for (let tick = 0; tick < 1536; tick += 1 / scale) {
      const pos = formatNotatorPos(tick, signatures, scale);
      assert.equal(parseNotatorPos(pos.compact, signatures, scale), tick);
      assert.equal(parseNotatorPos(pos.formatted, signatures, scale), tick);
    }
    const max = lastLocatorTick(scale);
    assert.equal(
      parseNotatorPos(
        formatNotatorPos(max, signatures, scale).compact,
        signatures,
        scale,
      ),
      max,
    );
    assert.equal(
      parseNotatorPos(
        formatNotatorPos(max + 1, signatures, scale).compact,
        signatures,
        scale,
      ),
      null,
    );
  }
  assert.equal(parseNotatorPos("2:2:1", signatures), 864);
  for (const bad of [
    "",
    "-1",
    "1.1.0",
    "1.1.1.49",
    "1.1.1.1.1",
    "2.4",
    "2.1.3",
    "3.1.2",
  ]) {
    assert.equal(parseNotatorPos(bad, signatures), null);
  }
});

test("384 PPQN locators, cycle and count-in remain exact after unrelated settings and re-open", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setHiRes1536(true);
  doc.setTransport({
    ...doc.songData().transport,
    cycle: true,
    leftLocator: 13.5,
    rightLocator: 94.5,
    countInTicks: 48.5,
  });
  const bytes = doc.toBytes();
  const song = doc.songData();
  doc.setTransport(song.transport);
  assert.deepEqual(doc.toBytes(), bytes);
  const markup = renderToStaticMarkup(
    createElement(SongSettingsDialog, {
      ...song,
      timeSignature: [4, 4],
      onApply() {},
      onClose() {},
    }),
  );
  assert.match(markup, /value="1\.1\.1\.28"/);
  assert.match(markup, /value="1\.1\.2\.94"/);
  doc.setTransport({ ...song.transport, playClick: !song.transport.playClick });
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  const settings = copy.songData().transport;
  assert.equal(settings.leftLocator, 13.5);
  assert.equal(settings.rightLocator, 94.5);
  assert.equal(settings.countInTicks, 48.5);
  assert.equal(copy.cycleWrapsAt(94.5), 13.5);
  assert.equal(copy.cycleWrapsAt(94), -1);
  assert.equal(copy.recordStartTick(true, true, 0), -35);
  copy.setTransport({ ...settings, rightLocator: 94, countInTicks: 48 });
  assert.equal(copy.cycleWrapsAt(94), -1);
  assert.equal(copy.recordStartTick(true, true, 0), -34.5);
  copy.setTransport({ ...settings, rightLocator: 14, countInTicks: 1 });
  assert.equal(copy.songData().transport.rightLocator, 14);
});

test("live recording retains both odd attack and release ticks", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setHiRes1536(true);
  doc.recordStart("overdub", 1, 0);
  doc.recordIngestMidi(0, 48.5, [0x90, 62, 70]);
  doc.recordIngestMidi(0, 59.5, [0x80, 62, 48]);
  assert.equal(doc.recordCommit().eventsWritten, 2);
  const note = doc.pianoRoll(1, 0).notes.find((n) => n.key === 62);
  assert.equal(note.startFileTick, 97);
  assert.equal(note.endFileTick, 119);
});

test("the original start interrupt, cycle rewind and minimum cycle size use file ticks", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  for (const scale of [1, 2]) {
    if (scale === 2) doc.setHiRes1536(true);
    const left = 48 - 1 / scale;
    const right = left + 162 / scale;
    assert.deepEqual(doc.cycleTiming(left, right), {
      start: 48,
      rewind: 0,
      release: right - 16 - 1 / scale,
      lead: 16 - left,
    });
    assert.equal(doc.cycleTiming(left, right - 1 / scale).release, null);
  }
});
