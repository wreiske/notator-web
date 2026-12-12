const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { cases, source, actual, body } = require("../tools/oracle/mark321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { engraveTrack, extractRawNotes } = require("../lib/score/engraver.ts");
const { markEffect, placeSigns } = require("../lib/score/articulation.ts");
const { MeaningFields } = require("../components/dialogs/MeaningFields.tsx");
const { AttachedPalette } = require("../components/score/NoteMarkGlyph.tsx");
const { ScoreView } = require("../components/score/ScoreView.tsx");
const fixtures = require("./fixtures/mark321.json");

test("All generated partbox edits reproduce the original event records", async () => {
  assert.deepEqual(Object.keys(fixtures), Object.keys(cases));
  for (const [name, p] of Object.entries(cases)) {
    const result = await actual(p);
    assert.equal(
      createHash("sha256").update(result).digest("hex"),
      fixtures[name],
      name,
    );
  }
});
async function setup(t, plan = cases.accent1) {
  const d = await openSonDocument(await source(plan));
  t.after(() => d.close());
  return d;
}
function songTrack(d, t = 0) {
  return d.songData().patterns[1].tracks.find((v) => v.trackIndex === t);
}
const meta = (d, t = 0) => d.trackScoreMetadata(1, t);
const first = (d) => meta(d).notes[0];
const mark = (d, kind, value, t = 0) =>
  d.markNotes(1, t, [meta(d, t).notes[0]], { kind, value });
const bytes = (d) => Buffer.from(body(Buffer.from(d.toBytes())));
const options = { staffMode: "auto", displayQuantize: 48, keyFifths: 0 };
function engrave(d) {
  const s = engraveTrack(
    songTrack(d),
    [],
    2304,
    768,
    { ...options, fileTickScale: d.songData().fileTickScale },
    meta(d),
  );
  return s.measures.flatMap((m) =>
    m.staves.treble.items.filter((i) => i.kind === "chord"),
  );
}

test("Attaching two signs changes the MIDI exactly once and preserves the written length at both resolutions", async (t) => {
  for (const scale of [1, 2]) {
    const d = await setup(t, { hi: scale === 2 });
    assert.ok(mark(d, "gate", 2));
    assert.ok(mark(d, "accent", 1));
    const n = first(d);
    assert.equal(n.endFileTick, 48 * scale);
    assert.equal(n.writtenEndFileTick, 192 * scale);
    assert.equal(n.velocity, 95);
    const [c] = engrave(d);
    assert.equal(c.durationTicks, 192);
    assert.equal(c.notes[0].playEndTick, 48);
    assert.equal(c.notes[0].velocity, 95);
    assert.deepEqual(
      placeSigns(c, 4.5).map((s) => [s.kind, s.value]),
      [
        ["gate", 2],
        ["accent", 1],
      ],
    );
    const original = bytes(d);
    assert.ok(
      d.setNoteAttributes(1, 0, 0, { ...n.attrs, miniatureSize: true }),
    );
    assert.equal(first(d).velocity, 95);
    assert.equal(first(d).endFileTick, 48 * scale);
    assert.equal(d.undoTrack(), 32);
    assert.deepEqual(bytes(d), original);
    assert.ok(
      d.setNoteAttributes(1, 0, 0, {
        ...n.attrs,
        gateArticulation: 0,
        velArticulation: 0,
      }),
    );
    assert.equal(first(d).velocity, 65);
    assert.equal(first(d).endFileTick, 192 * scale);
  }
});
test("Note and sign order survive a grouped edit through a ghost and one Undo", async (t) => {
  const d = await setup(t);
  d.setTrackNotes(
    1,
    0,
    [60, 64, 67].map((key) => ({ key, start: 0, end: 192, velocity: 75 })),
  );
  d.setTrackLoop(1, 0, 1);
  d.createTrack(1, 1);
  d.setTrackParams(1, 1, {
    ...songTrack(d, 1).params,
    ghostOf: 32,
    transpose: 6,
    delay: 21,
  });
  const targets = meta(d, 1).notes;
  const before = bytes(d);
  assert.ok(d.markNotes(1, 1, targets, { kind: "accent", value: 2 }));
  assert.ok(meta(d).notes.every((n) => n.velocity === 90));
  const [chord] = engrave(d);
  assert.equal(placeSigns(chord, 4.5)[0].events.length, 3);
  assert.ok(
    extractRawNotes(songTrack(d, 1), 1, 2304, 1, 0, meta(d, 1)).some(
      (n) => n.isLoopRepeat && n.attrs.velArticulation === 2,
    ),
  );
  assert.equal(d.markNotes(1, 1, targets, { kind: "accent", value: 0 }), false);
  assert.equal(d.undoTrack(), 32);
  assert.deepEqual(bytes(d), before);
  assert.equal(d.undoTrack(), 32);
  const current = meta(d).notes;
  const after = bytes(d);
  for (const invalid of [
    [current[0], current[0]],
    [current[0], { ...current[2], channel: 12 }],
    [current[0], { ...current[2], pitch: 122 }],
    [{ ...current[1], fileTick: 500 }],
  ]) {
    assert.equal(d.markNotes(1, 0, invalid, { kind: "gate", value: 2 }), false);
    assert.deepEqual(bytes(d), after);
  }
  assert.equal(d.undoTrack(), 32);
  assert.deepEqual(bytes(d), before);
});

test("Adding a staccato mark never steals another release", async (t) => {
  const d = await setup(t);
  d.setTrackNotes(1, 0, [
    { key: 60, start: 0, end: 384, velocity: 64 },
    { key: 60, start: 100, end: 300, velocity: 72 },
  ]);
  const before = bytes(d);
  assert.equal(mark(d, "gate", 1), false);
  assert.deepEqual(bytes(d), before);
  d.setTrackNotes(1, 0, [
    { key: 60, start: 0, end: 384, velocity: 64 },
    { key: 62, start: 100, end: 300, velocity: 72 },
  ]);
  assert.ok(mark(d, "gate", 1));
  assert.deepEqual(
    meta(d).notes.map((n) => n.endFileTick),
    [192, 300],
  );
  assert.ok(mark(d, "gate", 0));
  assert.deepEqual(
    meta(d).notes.map((n) => n.endFileTick),
    [384, 300],
  );
});
test("Fermata, handgrip, gate and accent coexist in the file, on screen and in page output", async (t) => {
  const d = await setup(t);
  for (const [k, v] of [
    ["accent", 3],
    ["fermata", 2],
    ["hand", 2],
    ["gate", 1],
  ])
    assert.ok(mark(d, k, v));
  const original = first(d).attrs;
  assert.equal(original.e2Hi, 128);
  assert.equal(original.e3Hi, 128);
  const { e2Hi, e3Hi, ...rest } = original;
  assert.ok(d.setNoteAttributes(1, 0, 0, { ...rest, notehead: 3 }));
  assert.equal(first(d).attrs.e2Hi, e2Hi);
  assert.equal(first(d).attrs.e3Hi, e3Hi);
  const copy = await openSonDocument(d.toBytes());
  t.after(() => copy.close());
  for (const pageMode of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(ScoreView, {
        tracks: [songTrack(copy)],
        trackMetaBySlot: { 0: meta(copy) },
        options,
        printLayout: copy.printPageLayout(),
        output: true,
        pageMode,
        totalTicks: 2304,
        ticksPerMeasure: 768,
        isPlaying: false,
        currentTick: 0,
        theme: "paper",
      }),
    );
    assert.equal((html.match(/data-sign=/g) || []).length, 4);
    assert.doesNotMatch(html, /NaN|undefined/);
    assert.match(html, /Square handgrip/);
    assert.match(html, /Fermata below/);
  }
  assert.ok(mark(copy, "fermata", 0));
  assert.equal(first(copy).attrs.e2Hi, 0);
  assert.equal(first(copy).attrs.e3Hi, 128);
  assert.ok(copy.setNoteAttributes(1, 0, 0, { ...first(copy).attrs, e3Hi: 0 }));
  assert.equal(first(copy).attrs.e3Hi, 0);
  assert.equal(first(copy).attrs.notehead, 3);
});
test("No spill into later measures when an older visual staccato gains MIDI Meaning", async (t) => {
  const d = await setup(t, cases.staccatoOff);
  assert.ok(mark(d, "gate", 2));
  const m = d.midiMeaning();
  assert.ok(d.setMidiMeaning({ ...m, flags: 1 }));
  assert.equal(first(d).endFileTick, 192);
  assert.equal(first(d).writtenEndFileTick, 768);
  assert.equal(engrave(d).length, 12);
  assert.ok(!engrave(d)[0].notes[0].tiedToNext);
});
test("MIDI Meaning controls name the signs and show the actual effect", async (t) => {
  const d = await setup(t);
  const meaning = d.midiMeaning();
  assert.equal(
    markEffect({ kind: "accent", value: 1 }, meaning),
    "Velocity +30",
  );
  assert.equal(markEffect({ kind: "gate", value: 2 }, meaning), "Length ÷ 4");
  assert.equal(
    markEffect({ kind: "gate", value: 3 }, meaning),
    "Notation only",
  );
  const ui = renderToStaticMarkup(
    createElement(MeaningFields, { meaning, onChange() {} }),
  );
  assert.match(ui, /Fixed velocities/);
  assert.match(ui, /Staccatissimo/);
  assert.doesNotMatch(ui, /Gate %|sfz|ppp/);
  const icons = renderToStaticMarkup(
    createElement(AttachedPalette, {
      meaning,
      mark: { kind: "accent", value: 2 },
      set() {},
    }),
  );
  assert.equal((icons.match(/<button/g) || []).length, 16);
  assert.match(icons, /Velocity \+15/);
});
