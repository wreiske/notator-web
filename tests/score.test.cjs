const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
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
  engraveTrack,
  extractRawNotes,
  staffPosToMidiPitch,
  tickToScoreX,
  scoreXToTick,
} = require("../lib/score/engraver.ts");
const { staffAt } = require("../lib/score/notation.ts");

const options = { staffMode: "auto", displayQuantize: 48, keyFifths: null };
function track(doc, slot = 0) {
  return doc
    .songData()
    .patterns.find((p) => p.index === 1)
    .tracks.find((t) => t.trackIndex === slot);
}
function score(doc, slot = 0, bars = 4, overrides = {}) {
  return engraveTrack(
    track(doc, slot),
    [],
    bars * 768,
    768,
    {
      ...options,
      fileTickScale: doc.songData().fileTickScale,
      ...overrides,
    },
    doc.trackScoreMetadata(1, slot),
  );
}
function heads(sc, staff = sc.staffIds[0]) {
  return sc.measures.flatMap((m) =>
    m.staves[staff].items.flatMap((item) => item.notes ?? []),
  );
}
function notes(count, pitch = 71, step = 192) {
  return Array.from({ length: count }, (_, i) => ({
    start: step * i,
    end: step * (i + 1),
    key: pitch,
    velocity: 92,
  }));
}

test("all fourteen 3.21 noteheads and eight clef positions survive the full WASM to score path", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(14));
  for (const [i, n] of doc.trackScoreMetadata(1, 0).notes.entries()) {
    doc.setNoteAttributes(1, 0, n.eventIndex, {
      ...n.attrs,
      notehead: i,
      stemDir: "up",
    });
  }
  const expected = [
    "normal",
    "x",
    "boxedX",
    "openDiamond",
    "diamond",
    "openTriangle",
    "triangle",
    "slash",
    "boldX",
    "wideSlash",
    "circledX",
    "openInverted",
    "inverted",
    "shaded",
  ];
  // Relative to bottom line on the original 6px staff. B (MIDI 71).
  const positions = [16, 4, -3, 11, 8, 10, 12, 23];
  for (const [clef, pos] of positions.entries()) {
    doc.setTrackStaffStyle(1, 0, {
      ...doc.trackStaffStyle(1, 0),
      upperClef: clef,
    });
    const sc = score(doc);
    assert.deepEqual(
      heads(sc).map((h) => h.headStyle),
      expected,
    );
    assert.ok(heads(sc).every((h) => h.staffPos === pos));
    assert.equal(staffPosToMidiPitch(pos, sc.staffIds[0], 0, clef), 71);
  }
  const reopened = await openSonDocument(doc.toBytes());
  t.after(() => reopened.close());
  assert.equal(reopened.trackStaffStyle(1, 0).upperClef, 7);
  assert.deepEqual(
    heads(score(reopened)).map((h) => h.headStyle),
    expected,
  );
});

test("mid-bar clef and key changes take effect at the same tick, including after realignment", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(8, 65));
  for (const [subtype, tick, value] of [
    [80, 384, 0],
    [82, 384, 8],
    [80, 768, 5],
    [82, 1152, 7],
  ]) {
    assert.ok(doc.addSymbol(1, 0, subtype, tick, value, 0, null, 0, 0) >= 0);
  }
  const sc = score(doc, 0, 2);
  const hs = heads(sc);
  assert.deepEqual(
    hs.map((h) => h.staffPos),
    [1, 1, 13, 13, 7, 7, 7, 7],
  );
  assert.deepEqual(
    hs.map((h) => h.accidental),
    [null, null, "natural", null, "natural", null, null, null],
  );
  for (const [i, h] of hs.entries()) {
    const tick = i * 192;
    const state = staffAt(sc.signs.treble, tick);
    assert.equal(
      staffPosToMidiPitch(h.staffPos, "treble", state.keyFifths, state.clef),
      i === 2 || i === 3 || i === 4 || i === 5 ? 66 : 65,
    );
    assert.equal(scoreXToTick(sc, tickToScoreX(sc, tick)), tick);
  }
  assert.equal(sc.measures[0].signWidths.get(384), 45);
});

test("a repeated note edits exactly its source pair through a delayed, transposed ghost and Undo", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, [
    { start: 17, end: 71, key: 52, velocity: 91 },
    { start: 75, end: 122, key: 52, velocity: 65 },
  ]);
  doc.setTrackLoop(1, 0, 1);
  doc.createTrack(1, 1);
  doc.setTrackParams(1, 1, {
    ...track(doc, 1).params,
    ghostOf: 32,
    transpose: 5,
    delay: 15,
  });
  const before = doc.eventList(1, 0);
  const hs = heads(score(doc, 1, 2, { arrangeTranspose: 2 }));
  const head = hs.find((h) => h.isLoopRepeat && h.velocity === 65);
  assert.ok(head);
  assert.deepEqual(
    [head.sourceTick, head.sourcePitch, head.pitch],
    [75, 52, 59],
  );
  assert.equal(doc.deleteScoreNote(1, 1, head.sourceEvent, 17, 52), false);
  assert.equal(doc.deleteScoreNote(1, 1, head.sourceEvent, 75, 52), true);
  assert.deepEqual(
    doc.trackScoreMetadata(1, 0).notes.map((n) => n.tick),
    [17],
  );
  assert.equal(doc.trackScoreMetadata(1, 1).notes.length, 1);
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(doc.eventList(1, 0), before);
  assert.equal(
    doc.insertScoreNote(
      1,
      1,
      { start: 192 + 15 + 144, end: 192 + 15 + 240, key: 63, velocity: 88 },
      2,
    ),
    true,
  );
  const inserted = doc.trackScoreMetadata(1, 0).notes.at(-1);
  assert.deepEqual(
    [inserted.tick, inserted.endFileTick, inserted.pitch],
    [144, 192, 56],
  );
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(doc.eventList(1, 0), before);
});

test("overlapping unisons on separate channels retain their own releases and odd file ticks", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setHiRes1536(true);
  doc.setTrackNotes(1, 0, [
    { start: 1, end: 50, key: 60, velocity: 80 },
    { start: 2, end: 90, key: 60, velocity: 70 },
  ]);
  const raw = doc.toBytes();
  const view = new DataView(raw.buffer, raw.byteOffset);
  const base = view.getUint32(0x400 + 32 * 4) + 44;
  // Keep the output forced to channel 1. Source channels still matter.
  for (let i = 0; i < 4; i++) {
    const pos = base + 6 * i;
    view.setUint32(pos, view.getUint32(pos) + 1);
    if (i === 1 || i === 3) raw[pos + 5] = (raw[pos + 5] & 0xf0) | 1;
  }
  const copy = await openSonDocument(raw);
  t.after(() => copy.close());
  const meta = copy.trackScoreMetadata(1, 0);
  const got = extractRawNotes(track(copy), 0, 768, 2, 0, meta);
  assert.deepEqual(
    got.map((n) => [n.sourceEvent, n.channel, n.start, n.end]),
    [
      [0, 0, 1.5, 50.5],
      [1, 1, 2.5, 90.5],
    ],
  );
  assert.equal(copy.deleteScoreNote(1, 0, 0, 1, 60), true);
  assert.deepEqual(
    copy
      .trackScoreMetadata(1, 0)
      .notes.map((n) => [n.channel, n.fileTick, n.endFileTick]),
    [[1, 5, 181]],
  );
});

const {
  notateRhythm,
  rhythmAtoms,
  snapTuplet,
  snapDisplay,
} = require("../lib/score/rhythm.ts");

test("the eight N_TUPLET examples match the written rhythm of the reference staff", async (t) => {
  const doc = await openSonDocument(
    readFileSync(join(__dirname, "../public/demos/N_TUPLET.SON")),
  );
  t.after(() => doc.close());
  const song = doc.songData();
  // Closed heads grouped with rests. Uppercase = a rest. Inspect the
  // first staff of each pattern in 3.21, bar 2 for the pickup in pattern 1.
  const expected = [
    ["qeqeeee ssss", [3, 3, 3]],
    ["eEeeEeeEeeee", [3, 3, 3, 3]],
    ["qeeeeqqq", [3, 3, 3]],
    ["eEeEeeEqssss", [3, 3, 3]],
    ["esseeee esseeee", [6, 3, 6, 3]],
    ["eeeSseeH", [3, 6]],
    ["eeeEssssqQ", [3, 6]],
    ["sssssqH", [5]],
  ];
  for (const [i, [durations, counts]] of expected.entries()) {
    const pat = i + 1;
    const track = song.patterns.find((p) => p.index === pat).tracks[0];
    const sc = engraveTrack(
      track,
      song.signatures,
      1536,
      song.ticksPerMeasure,
      {
        ...options,
        displayQuantize: 0,
        fileTickScale: song.fileTickScale,
      },
      doc.trackScoreMetadata(pat, track.trackIndex),
    );
    const staff = sc.measures[pat === 1 ? 1 : 0].staves.treble;
    const items = staff.items;
    assert.equal(
      items
        .map((it) =>
          it.kind === "rest"
            ? it.durationType[0].toUpperCase()
            : it.durationType[0],
        )
        .join(""),
      durations.replaceAll(" ", ""),
      "pattern " + pat,
    );
    assert.deepEqual(
      [...new Set(items.map((it) => it.group).filter(Boolean))].map(
        (g) => g.count,
      ),
      counts,
      "pattern " + pat,
    );
    assert.equal(
      staff.tuplets.length + staff.beams.filter((b) => b.tupletCount).length,
      counts.length,
    );
    assert.equal(
      items.reduce((n, i) => n + i.durationTicks, 0),
      768,
    );
    if (pat === 3) {
      assert.ok(items[1].notes[0].tiedToNext);
      assert.ok(items[2].notes[0].tiedFromPrev);
    }
    if (pat === 6 || pat === 7) {
      assert.equal(items[3].sourcePitch, 127);
      assert.equal(items[3].staffPosOffset, pat === 6 ? 0 : -2);
      assert.equal(staff.tuplets.find((t) => t.count === 6).startItemIdx, 3);
    }
    if (pat === 8)
      assert.deepEqual(
        items.map((i) => i.absTick),
        [0, 38, 77, 115, 154, 192, 384],
      );
  }
});

test("all 2–15 tuplets preserve the total beat and original attack positions at both PPQ resolutions", () => {
  for (const scale of [1, 2])
    for (let count = 2; count <= 15; count++) {
      const attacks = Array.from({ length: count }, (_, i) => ({
        start: Math.floor((i * 192 * scale) / count) / scale,
        end: Math.floor(((i + 1) * 192 * scale) / count) / scale,
        pitch: 72,
        velocity: 100,
        attrs:
          i === 0
            ? {
                ntupletEnabled: true,
                ntupletCount: count,
                ntupletBaseDur: 2,
                ntupletDir: "auto",
              }
            : undefined,
      }));
      const written = notateRhythm(attacks, [48], null);
      const g = written[0].group;
      assert.equal(g.count, count);
      const atoms = written.flatMap((n) =>
        rhythmAtoms(n.start, n.end, [g], false),
      );
      assert.equal(atoms.length, count);
      assert.equal(
        atoms.reduce((n, atom) => n + atom.ticks, 0),
        192,
      );
      for (const [i, n] of written.entries()) {
        assert.equal(n.playStart, attacks[i].start);
        assert.equal(n.playEnd, attacks[i].end);
        assert.equal(n.start, snapTuplet(attacks[i].start, g));
        assert.equal(n.end, written[i + 1]?.start ?? 192);
      }
    }
  assert.deepEqual(
    [33, 48, 63, 96].map((t) => snapDisplay(t, [48, 32])),
    [32, 48, 64, 96],
  );
});

test("rest correction and interpretation differ from voice rest visibility", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(
    1,
    0,
    notes(4).map((n, i) => ({ ...n, end: n.start + [11, 83, 128, 154][i] })),
  );
  const style = doc.trackStaffStyle(1, 0);
  for (const [flags, expected] of [
    [{ showRests: false }, [48, 96, 144, 144]],
    [{ showRests: true }, [48, 192, 192, 144]],
    [{ interpretation: true }, [192, 192, 192, 192]],
  ]) {
    doc.setTrackStaffStyle(1, 0, { ...style, ...flags });
    const items = score(doc).measures[0].staves.treble.items;
    assert.deepEqual(
      items.filter((i) => i.kind === "chord").map((i) => i.durationTicks),
      expected,
    );
    assert.equal(
      items.some((i) => i.kind === "rest"),
      !flags.interpretation,
    );
  }
  doc.setTrackNotes(1, 0, [
    { key: 127, start: 0, end: 192, velocity: 65 },
    { key: 0, start: 384, end: 576, velocity: 63 },
  ]);
  doc.setTrackStaffStyle(1, 0, {
    ...style,
    voices: style.voices.map((v) => ({ ...v, showRests: false })),
  });
  const items = score(doc).measures[0].staves.treble.items;
  assert.deepEqual(
    items.map((i) => [i.kind, i.sourcePitch, i.staffPosOffset]),
    [
      ["rest", 127, 2],
      ["rest", 0, -2],
    ],
  );
});

const { scoreRange, paginateScore } = require("../lib/score/pages.ts");
const { alignEngravedTracks } = require("../lib/score/engraver.ts");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { ScoreView } = require("../components/score/ScoreView.tsx");

test("Page Preview honors sub-bar limits, automatic and fixed line lengths, margins, and inherited signs", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(14));
  const layout = doc.printPageLayout();
  const partial = { ...layout, rangeStart: 192, rangeEnd: 1088 };
  const sub = score(doc, 0, 4, { range: scoreRange(partial) });
  assert.deepEqual(
    sub.measures.map((m) => [m.startTick, m.lengthTicks, m.barNumber]),
    [
      [192, 576, 1],
      [768, 320, 2],
    ],
  );
  assert.deepEqual(
    heads(sub)
      .filter((n) => !n.tiedFromPrev)
      .map((n) => n.sourceTick),
    [192, 384, 576, 768, 960],
  );
  assert.ok(heads(sub).at(-1).tiedToNext);
  const openEnd = score(doc, 0, 4, {
    range: scoreRange({ ...partial, rangeStart: 768, flag3e8: false }),
  });
  assert.deepEqual(
    openEnd.measures.map((m) => m.barNumber),
    [2, 3, 4],
  );
  doc.addSymbol(1, 0, 80, 768, 0, 0, null, 0, 0);
  doc.addSymbol(1, 0, 82, 1152, 9, 0, null, 0, 0);
  const sc = score(doc, 0, 4, {
    range: scoreRange({ ...layout, rangeEnd: 6912 }),
  });
  const pages = paginateScore([sc], 140, "a4", {
    ...layout,
    marginA: 60,
    marginB: 30,
    barsOrSize3ef: 3,
  });
  const systems = pages.flatMap((p) => p.systems);
  assert.deepEqual(
    systems.map((s) => s.scores[0].measures.map((m) => m.barNumber)),
    [
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ],
  );
  assert.equal(pages[0].left, 92);
  assert.equal(pages[0].right, 732);
  const next = systems[1].scores[0];
  assert.equal(next.signs.treble[0].clef, 0);
  assert.equal(next.signs.treble[0].keyFifths, 2);
  assert.equal(next.signs.treble[0].changeKey, true);
  assert.equal(next.measures[0].showTimeSig, false);
  for (const s of systems) {
    const cur = s.scores[0];
    assert.ok(
      Math.abs(
        s.x + s.scale * (s.labels + cur.totalWidth + 6) - pages[0].right,
      ) < 1e-6,
    );
    for (const m of cur.measures) {
      for (const it of m.staves.treble.items) {
        if (it.kind === "chord")
          assert.equal(scoreXToTick(cur, m.x + it.x), it.absTick);
      }
    }
  }
  const short = score(doc, 0, 4, {
    range: scoreRange({ ...layout, rangeEnd: 1536 }),
  });
  const widths = [false, true].map(
    (flag3efBit1) =>
      paginateScore([short], 130, "letter", { ...layout, flag3efBit1 })[0]
        .systems[0].scores[0].totalWidth,
  );
  assert.ok(widths[1] > widths[0]);
});

test("page layout keeps multi-staff systems and spanning marks aligned through page breaks", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(256));
  doc.setTrackNotes(1, 1, notes(2, 48));
  doc.addSymbol(1, 0, 64, 600, 0, 0, null, 2500, 0);
  const scores = alignEngravedTracks([score(doc, 0, 64), score(doc, 1, 4)]);
  const pages = paginateScore(scores, 300, "letter", {
    ...doc.printPageLayout(),
    flag3e9: true,
    barsOrSize3ef: 2,
    pageNumberOffset: 5,
    pageNumbersOn: true,
    pageNumAlign: "leftRight",
  });
  assert.ok(pages.length >= 8);
  assert.deepEqual(
    pages.slice(0, 2).map((p) => [p.header, p.number, p.numberAlign]),
    [
      [true, 6, "left"],
      [false, 7, "right"],
    ],
  );
  const systems = pages.flatMap((p) => p.systems);
  assert.equal(systems.length, 32);
  assert.deepEqual(
    systems.slice(0, 4).map((s) => s.scores[0].spanningSymbols.length),
    [1, 1, 1, 0],
  );
  for (const p of pages)
    for (const s of p.systems) {
      assert.ok(s.y + s.scale * 300 <= p.height - 54 + 1e-6);
      assert.deepEqual(
        s.scores[0].measures.map((m) => m.width),
        s.scores[1].measures.map((m) => m.width),
      );
      assert.equal(s.scores[0].totalWidth, s.scores[1].totalWidth);
    }
});

test("static printable SVG emits each measure once, escapes titles, and excludes transport overlays", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(160));
  const tr = track(doc);
  const layout = { ...doc.printPageLayout(), flag3e9: true, barsOrSize3ef: 1 };
  const props = {
    tracks: [tr],
    trackMetaBySlot: { 0: doc.trackScoreMetadata(1, 0) },
    printLayout: layout,
    options: {
      ...options,
      graphics: { ...doc.globalScoreParams(), flag0: true },
    },
    pageMode: true,
    output: true,
    totalTicks: 768 * 40,
    ticksPerMeasure: 768,
    currentTick: 96,
    isPlaying: true,
    theme: "atari",
    songTitle: "</title><img src=x> & #1",
  };
  const xml = renderToStaticMarkup(React.createElement(ScoreView, props));
  assert.ok([...xml.matchAll(/data-score-page=/g)].length > 1);
  assert.equal([...xml.matchAll(/data-system=/g)].length, 40);
  assert.deepEqual(
    [...xml.matchAll(/data-bar="(\d+)"/g)].map((m) => Number(m[1])),
    Array.from({ length: 40 }, (_, i) => i + 1),
  );
  assert.equal([...xml.matchAll(/data-clef=/g)].length, 40);
  assert.match(xml, /&lt;\/title&gt;&lt;img src=x&gt; &amp; #1/);
  assert.doesNotMatch(xml, /<img|data-sounding|↻ LOOP|NaN|Infinity/);
  assert.match(xml, /data-meter="4\/4" aria-label="Common time" role="img"/);
  const scopes = renderToStaticMarkup(
    React.createElement(ScoreView, {
      ...props,
      printLayout: {
        ...layout,
        printClef: "none",
        printSignature: "none",
        flag3efBit0On: false,
      },
    }),
  );
  assert.doesNotMatch(scopes, /data-clef=|data-meter=|>CH 1</);
});

const { voiceProbe } = require("../tools/oracle/voice-probes.cjs");

test("polyphonic acceptance, split and note-entry channels match the four 3.21 voice probes", async (t) => {
  for (const [name, indices, upper, lower] of [
    ["single", [0, 1], [71, 69, 60, 59], []],
    ["double", [0, 1, 2, 3], [71, 69, 60, 59], [64, 61, 57, 55]],
    ["master", [], [71, 69, 64, 61], [60, 59, 57, 55]],
    ["third", [0, 1, 3], [71, 69, 61, 60, 59, 55], []],
  ]) {
    const source = await voiceProbe(newSonDocument, name);
    const doc = await openSonDocument(source);
    t.after(() => doc.close());
    const meta = doc.trackScoreMetadata(1, 0);
    assert.deepEqual(meta.activeVoices, indices);
    assert.equal(meta.notes.filter((n) => n.played).length, 8);
    const sc = score(doc);
    const pitches = (staff) =>
      heads(sc, staff)
        .filter((h) => !h.tiedFromPrev)
        .map((h) => h.pitch)
        .sort((a, b) => b - a);
    assert.deepEqual(pitches("treble"), upper);
    assert.deepEqual(pitches("bass"), lower);
    assert.deepEqual(doc.toBytes(), source);
    for (const voice of [0, 1, 2, 3]) {
      const ok = doc.insertScoreNote(
        1,
        0,
        { voice, start: 768, end: 864, key: 60, velocity: 80 },
        0,
      );
      assert.equal(ok, indices.includes(voice));
      if (!ok) continue;
      const inserted = doc.trackScoreMetadata(1, 0).notes.at(-1);
      assert.equal(inserted.channel, voice);
      assert.equal(inserted.played[2], 0);
      assert.equal(doc.undoTrack(), 32);
    }
  }
});

test("POLYPHON uses the internal voices and dotted-quarter rest groups in the 9/8 opening", async (t) => {
  const doc = await openSonDocument(
    readFileSync(join(__dirname, "../public/demos/POLYPHON.SON")),
  );
  t.after(() => doc.close());
  const song = doc.songData();
  const readStaff = (n) =>
    engraveTrack(
      track(doc, n),
      song.signatures,
      864,
      864,
      { ...options, displayQuantize: 0 },
      doc.trackScoreMetadata(1, n),
    );
  const upper = readStaff(0).measures[0].staves.treble;
  assert.deepEqual(
    upper.items.map((it) => it.durationTicks),
    [192, 96, 192, 96, 96, 96, 96],
  );
  assert.equal(upper.beams.length, 1);
  assert.equal(upper.beams[0].itemIndices.length, 3);
  const lower = readStaff(1);
  assert.deepEqual(
    heads(lower)
      .filter((h) => !h.tiedFromPrev)
      .map((n) => n.pitch)
      .sort((a, b) => a - b),
    [38, 45, 50, 57, 62],
  );
});

const { parseGdosFont } = require("../lib/son-parser/wasm-adapter.ts");
const {
  captionFont,
  bitmapGlyph,
  layoutCaptions,
  chordLabel,
} = require("../lib/score/typography.ts");
const { ScoreText } = require("../components/score/ScoreText.tsx");

test("a local GDOS font renders from its scanlines and resolves all three .SON print tiers", async (t) => {
  const b = Buffer.alloc(104);
  b[2] = 12;
  b.write("Face", 4);
  b[36] = 65;
  b[38] = 65;
  b[40] = 4;
  b[66] = 4;
  b[72] = 88;
  b[76] = 92;
  b[80] = 2;
  b[82] = 6;
  b[90] = 5;
  for (const [y, row] of [0x70, 0x88, 0x88, 0xf8, 0x88, 0x88].entries())
    b[92 + 2 * y] = row;
  const file = await parseGdosFont(b);
  assert.equal(file.name, "Face");
  assert.deepEqual(file.pixels, Uint8Array.from(b.subarray(92)));
  const glyph = bitmapGlyph(file, "A");
  assert.equal(glyph.advance, 5);
  assert.match(glyph.path, /M1 -4h3v1h-3z/);
  assert.match(glyph.path, /M0 -1h5v1h-5z/);
  assert.equal(bitmapGlyph(file, "B"), undefined);
  await assert.rejects(parseGdosFont(b.subarray(0, 103)));
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const fonts = doc.scoreFonts();
  const styles = doc.scoreFontStyles();
  styles.styles[1].fontSlots = [4, 8, 16];
  fonts.slots[15].filename = "A.FNT";
  fonts.slots[15].active = true;
  doc.setScoreFonts(fonts);
  doc.setScoreFontStyles(styles);
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  const typography = {
    local: { "A.FNT": file },
    fonts: copy.scoreFonts(),
    styles: copy.scoreFontStyles(),
  };
  const formats = [0, 1, 2].map((t) => captionFont("AA", 1, 60, typography, t));
  assert.deepEqual(
    formats.map((f) => f.slot),
    [4, 8, 16],
  );
  assert.equal(formats[2].glyphs.length, 2);
  const xml = renderToStaticMarkup(
    React.createElement(ScoreText, {
      caption: {
        ...formats[2],
        scaleX: formats[2].scale,
        text: "AA",
        x: 0,
        y: 0,
        lower: false,
      },
      top: 0,
      left: 0,
      bottom: 0,
      color: "black",
    }),
  );
  assert.ok(xml.includes('data-font-slot="16"'));
  assert.equal([...xml.matchAll(/<path/g)].length, 2);
  assert.equal(captionFont("AB", 1, 60, typography, 2).glyphs, undefined);
  assert.equal(captionFont("AB", 1, 60, typography, 2).missing, "A.FNT");
  typography.fonts.slots[15].active = false;
  const disabled = captionFont("AA", 1, 60, typography, 2);
  assert.equal(disabled.glyphs, undefined);
  assert.equal(disabled.missing, undefined);
  assert.equal(disabled.native.width, 12);
});

test("score text keeps its staff side without colliding with other tutorial captions", async (t) => {
  const doc = await openSonDocument(
    readFileSync(join(__dirname, "../public/demos/N_TUPLET.SON")),
  );
  t.after(() => doc.close());
  const song = doc.songData();
  const tr = song.patterns.find((p) => p.index === 6).tracks[1];
  const sc = engraveTrack(
    tr,
    song.signatures,
    3072,
    768,
    { ...options, displayQuantize: 0 },
    doc.trackScoreMetadata(6, tr.trackIndex),
  );
  const { labels, above, below } = layoutCaptions(sc, {
    fonts: doc.scoreFonts(),
    styles: doc.scoreFontStyles(),
    local: {},
  });
  const all = Array.from(labels.values());
  assert.equal(all.filter((c) => c.lower).length, 4);
  assert.equal(all.filter((c) => !c.lower).length, 1);
  for (const [i, a] of all.entries()) {
    assert.ok(a.y + a.size * 0.25 <= below && a.y - a.size >= -above);
    assert.ok(a.x >= 0 && a.x + a.width <= sc.totalWidth);
    for (const b of all.slice(i + 1)) {
      if (a.x + a.width <= b.x || b.x + b.width <= a.x || a.lower !== b.lower)
        continue;
      assert.ok(
        a.y + 0.25 * a.size < b.y - b.size ||
          b.y + 0.25 * b.size < a.y - a.size,
      );
    }
  }
  assert.equal(chordLabel(" |Am7", 0), "Am7");
  assert.equal(chordLabel(" |m7", 9), "Am7");
  assert.equal(chordLabel(null, 6), "F♯");
});

const {
  parseChord,
  identifySymbol,
  DYNAMICS,
  barAt,
} = require("../lib/score/symbols.ts");
const {
  defaultMark,
  symbolDraft,
  symbolPatch,
} = require("../components/score/ScoreSymbolControls.tsx");

function scoreXml(doc, bars = 4, slot = 0) {
  const tr = track(doc, slot);
  return renderToStaticMarkup(
    React.createElement(ScoreView, {
      tracks: [tr],
      trackMetaBySlot: { [slot]: doc.trackScoreMetadata(1, slot) },
      signatures: doc.songData().signatures,
      options: { ...options, fileTickScale: doc.songData().fileTickScale },
      ticksPerMeasure: 768,
      pageMode: true,
      output: true,
      totalTicks: bars * 768,
      currentTick: 0,
      isPlaying: false,
      theme: "atari",
    }),
  );
}

test("the 3.21 score palette writes the observed variants, chord fields and silent graphic pitches", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(24));
  const before = track(doc).played;
  assert.equal(defaultMark(62).value, 5);
  assert.equal(defaultMark(67).value, 1);
  assert.deepEqual(DYNAMICS, [
    "ppp", // Both 0 and 1 print as ppp on all five sizes.
    "ppp",
    "pp",
    "p",
    "mp",
    "mf",
    "f",
    "ff",
    "fff",
    "sfz",
    "fp",
    "fz",
    "sf",
  ]);
  assert.deepEqual(parseChord("Am7"), { value: 9, text: " |m7" });
  assert.deepEqual(parseChord("f#m|7"), { value: 22, text: "m|7" });
  assert.deepEqual(parseChord("B♭"), { value: 10, text: " |" });
  assert.equal(parseChord("1|bad"), null);
  assert.equal(chordLabel(" m|7", 21), "fm7");
  assert.equal(chordLabel(" m|7", 0), "Cm7");
  for (const [value, label] of DYNAMICS.entries()) {
    assert.ok(
      doc.placeScoreSymbol(1, 0, {
        ...defaultMark(62),
        value,
        tick: value * 192,
      }) >= 0,
      label,
    );
  }
  for (const [subtype, value] of [
    [67, 17],
    [66, 8],
    [63, 5],
    [58, 0],
    [73, 3],
    [74, 144],
    [75, 62],
    [62, 14],
  ]) {
    assert.ok(
      doc.placeScoreSymbol(1, 0, {
        ...defaultMark(subtype),
        value,
        tick: 1536 + (subtype - 58) * 48,
      }) >= 0,
    );
  }
  assert.ok(
    doc.placeScoreSymbol(1, 0, {
      subtype: 59,
      tick: 0,
      ...parseChord("F♯m|9"),
    }) >= 0,
  );
  const reopened = await openSonDocument(doc.toBytes());
  t.after(() => reopened.close());
  assert.deepEqual(track(reopened).played, before);
  const chord = track(reopened).symbols.find((s) => s.subtype === 59);
  assert.deepEqual([chord.text, chord.value], ["m|9", 6]);
  const xml = scoreXml(reopened, 6);
  for (const label of DYNAMICS)
    assert.ok(xml.includes('aria-label="' + label + '"'));
  assert.equal([...xml.matchAll(/data-mark="62"/g)].length, 13);
  for (const type of [58, 63, 66, 67, 73, 74, 75])
    assert.ok(xml.includes('data-mark="' + type + '"'));
  assert.ok(xml.includes("F♯</tspan>"));
  assert.ok(xml.includes('aria-label="Fermata"'));
});

test("linked marks have separate instances, a single source at 384 PPQN and atomic changes", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setHiRes1536(true);
  doc.setTrackNotes(1, 0, notes(1, 65, 96));
  doc.setTrackLoop(1, 0, 1);
  doc.createTrack(1, 1);
  doc.setTrackParams(1, 1, { ...track(doc, 1).params, delay: 15, ghostOf: 32 });
  const index = doc.placeScoreSymbol(1, 1, {
    ...defaultMark(64),
    tick: 240,
    lengthTicks: 96,
  });
  assert.ok(index >= 0);
  const src = track(doc).symbols.find((s) => s.index === index);
  assert.equal(src.fileTick, 81);
  const sc = score(doc, 1, 1);
  assert.deepEqual(
    sc.spanningSymbols.map((s) => s.tick),
    [48, 240, 432, 624],
  );
  const copy = sc.spanningSymbols[1];
  const next = {
    ...symbolDraft(copy, 2),
    tick: 47.5,
    lengthTicks: 72.5,
    y2Offset: 7,
    value: 61,
  };
  const patch = symbolPatch(copy, next, 2);
  assert.equal(patch.originalFileTick, 81);
  assert.ok(doc.editScoreSymbol(1, 1, patch) >= 0);
  assert.equal(
    doc.editScoreSymbol(1, 1, { ...identifySymbol(copy), delete: true }),
    -1,
  );
  const changed = track(doc).symbols[0];
  assert.deepEqual(
    [
      changed.fileTick,
      changed.lengthFileTicks,
      changed.parameters[5],
      changed.value,
    ],
    [95, 145, 71, 61],
  );
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(track(doc).symbols[0], src);
  assert.ok(
    doc.placeScoreSymbol(1, 1, {
      subtype: 60,
      tick: 42,
      text: "Café",
      value: 0,
    }) >= 0,
  );
  const xml = scoreXml(doc, 1, 1);
  assert.equal([...xml.matchAll(/Café/g)].length, 4);
  assert.equal([...xml.matchAll(/data-mark="64"/g)].length, 4);
});

test("barlines follow the global signature track and meter edits survive the WASM save path", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(24));
  doc.setTrackNotes(1, 1, notes(24, 62));
  assert.equal(doc.changeMeter(768, 3, 4), true);
  assert.equal(doc.changeMeter(1344, 6, 8), true);
  assert.equal(doc.changeMeter(1920, 5, 8), true);
  assert.equal(barAt(2300, doc.songData().signatures), 1920);
  for (const [i, value] of [1, 2, 4, 6, 8].entries()) {
    assert.ok(
      doc.placeScoreSymbol(1, 0, {
        subtype: 56,
        tick: [768, 1344, 1920, 2400, 2880][i],
        value,
      }) >= 0,
    );
  }
  const second = await openSonDocument(doc.toBytes());
  t.after(() => second.close());
  assert.deepEqual(
    second.songData().signatures.map((s) => s.tick),
    [0, 768, 1344, 1920],
  );
  assert.deepEqual(track(second, 1).symbols, []);
  const xml = scoreXml(second, 4, 1);
  assert.match(xml, /data-clef="1"/);
  for (const v of [1, 2, 4, 6, 8])
    assert.ok(xml.includes('data-barline="' + v + '"'));
  const s = second.trackScoreMetadata(1, 1).repeats[3];
  assert.ok(
    second.editScoreSymbol(1, 1, {
      ...identifySymbol(s),
      global: true,
      delete: true,
    }) >= 0,
  );
  assert.equal(second.trackScoreMetadata(1, 0).repeats.length, 4);
  assert.equal(second.undoTrack(), 15);
  assert.equal(second.trackScoreMetadata(1, 0).repeats.length, 5);
});

test("part multirests and repeat bars condense the saved count without altering the shared bar grid", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(24));
  const played = track(doc).played;
  for (const [tick, value] of [
    [0, 2],
    [1536, 4],
  ])
    assert.ok(doc.placeScoreSymbol(1, 0, { subtype: 69, tick, value }) >= 0);
  const sc = score(doc, 0, 6);
  assert.deepEqual(
    sc.measures.map((m) => [m.barNumber, m.lengthTicks]),
    [
      [1, 1536],
      [3, 3072],
    ],
  );
  assert.equal(heads(sc).length, 0);
  assert.equal(score(doc, 0, 6, { separateBars: true }).measures.length, 6);
  assert.deepEqual(track(doc).played, played);
  const xml = scoreXml(doc, 6);
  assert.match(xml, /data-clef="1"/);
  assert.equal([...xml.matchAll(/data-mark="69"/g)].length, 2);
  assert.equal(
    doc.editScoreSymbol(1, 0, {
      ...identifySymbol(track(doc).symbols[1]),
      delete: true,
    }) >= 0,
    true,
  );
  assert.ok(
    doc.placeScoreSymbol(1, 0, { subtype: 68, tick: 1536, value: 2 }) >= 0,
  );
  assert.deepEqual(
    score(doc, 0, 6).measures.map((m) => m.barNumber),
    [1, 3, 5, 6],
  );
  assert.ok(scoreXml(doc, 6).includes('data-mark="68"'));
});

const { drumProbe } = require("../tools/oracle/drum-probes.cjs");
const { drumKeyAt } = require("../lib/score/engraver.ts");
const { NOTEHEADS } = require("../lib/score/notation.ts");

test("mapped percussion uses display pitches, names, clefs and heads without changing wire notes", async (t) => {
  for (const name of [
    "map0",
    "map1",
    "map2",
    "map3",
    "single",
    "transpose",
    "display",
    "heads",
  ]) {
    const doc = await openSonDocument(await drumProbe(newSonDocument, name));
    t.after(() => doc.close());
    const meta = doc.trackScoreMetadata(1, 0);
    assert.equal(meta.drumMap.names[60], "hit0");
    assert.equal(meta.drumMap.attr.length, 127);
    assert.equal(drumKeyAt(meta, 71), 60);
    const sc = score(doc);
    const notes = heads(sc);
    assert.deepEqual(
      notes.map((n) => n.staffPos),
      Array(12).fill(name === "display" ? 11 : 4),
    );
    assert.deepEqual(
      notes.map((n) => n.headStyle),
      notes.map((_, i) => NOTEHEADS[name === "heads" ? 5 : i][0]),
    );
    const keys = Array.from(
      { length: 12 },
      (_, i) => (name === "transpose" ? 72 : 60) + i,
    );
    assert.deepEqual(
      notes.map((n) => n.pitch),
      keys,
    );
    assert.deepEqual(
      track(doc)
        .played.filter((e) => e.type === "note_on")
        .map((e) => e.note),
      keys,
    );
    const xml = scoreXml(doc);
    const single = name === "single";
    assert.equal(
      [...xml.matchAll(/data-staff-line=/g)].length,
      (single ? 1 : 5) * 4,
    );
    assert.equal(
      xml.includes('data-clef="percussion"'),
      !single && !["map2", "map3"].includes(name),
    );
    assert.equal(
      xml.includes('data-clef="1"'),
      ["map2", "map3"].includes(name),
    );
    assert.match(xml, /hit0 · vel 90/);
    if (name === "transpose") {
      assert.ok(
        doc.insertScoreNote(
          1,
          0,
          { key: 61, velocity: 94, start: 2496, end: 2688 },
          0,
        ),
      );
      assert.equal(doc.trackScoreMetadata(1, 0).notes.at(-1).pitch, 61);
      assert.equal(heads(score(doc)).at(-1).pitch, 73);
    }
  }
});

test("mapped percussion honors horizontal beams, display voices and two staves", async (t) => {
  for (const name of ["beam0", "beam1", "poly", "split"]) {
    const doc = await openSonDocument(await drumProbe(newSonDocument, name));
    t.after(() => doc.close());
    const sc = score(doc);
    if (name.startsWith("beam")) {
      const beams = sc.measures[0].staves.drums.beams;
      assert.equal(beams.length, 4);
      for (const b of beams)
        assert.equal(b.endStaffPos === b.startStaffPos, name === "beam0");
    } else if (name === "poly") {
      assert.deepEqual(
        heads(sc).map((h) => h.sourcePitch),
        [60, 64, 61, 65, 63, 67],
      );
      assert.deepEqual(
        sc.measures[1].staves.drums.items.map((i) => i.staffPosOffset),
        [6, -6, 0],
      );
    } else {
      assert.deepEqual(
        heads(sc, "treble").map((h) => h.sourcePitch),
        [60, 64, 61, 65],
      );
      assert.deepEqual(
        heads(sc, "bass").map((h) => h.sourcePitch),
        [62, 66, 63, 67],
      );
    }
  }
});

test("map previews and invalid drum names leave storage intact, Map 5 shares display pitches", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const drum = doc.drumMap();
  drum.names[60] = "Café";
  drum.attr[60] = 0xa6;
  drum.globalFlags = 0x82;
  assert.ok(doc.setDrumMap(drum));
  const before = doc.toBytes();
  const curve = doc.previewUniversalMap(drum.outNote, 1);
  assert.deepEqual(curve, drum.outNote.slice().reverse());
  assert.throws(
    () =>
      doc.setDrumMap({
        ...drum,
        names: drum.names.map((n, i) => (i === 41 ? "12345" : n)),
      }),
    /four/,
  );
  assert.throws(
    () =>
      doc.setDrumMap({
        ...drum,
        names: drum.names.map((n, i) => (i === 41 ? "🥁" : n)),
      }),
    /Atari/,
  );
  assert.deepEqual(doc.toBytes(), before);
  assert.ok(doc.setUniversalMap(4, curve));
  const reopened = await openSonDocument(doc.toBytes());
  t.after(() => reopened.close());
  assert.deepEqual(reopened.drumMap(), { ...drum, outNote: curve });
});

const { pitchProbe } = require("../tools/oracle/pitch-probes.cjs");
const { spellPitch } = require("../lib/score/pitch.ts");

test("3.21 spells notes in 30 keys and 25 enharmonic shifts with independent chord root limits", async () => {
  // Key byte (bit 4 = minor), letters read from the twelve notehead
  // positions, letters read from the twelve chord labels in Notator 3.21.
  const rows = readFileSync(join(__dirname, "fixtures/pitch321.txt"), "utf8")
    .trim()
    .split("\n");
  assert.equal(rows.length, 30);
  const shifted = readFileSync(join(__dirname, "fixtures/shift321.txt"), "utf8")
    .trim()
    .split("\n");
  assert.equal(shifted.length, 25);
  for (const line of [...rows, ...shifted]) {
    const [k, tones, labels, code] = line.split(" ");
    const key = Number(k) & 15,
      minor = !!(Number(k) & 16);
    const bytes = await pitchProbe(
      newSonDocument,
      key,
      minor,
      0,
      Number(code ?? 0),
    );
    const doc = await openSonDocument(bytes);
    try {
      const sc = score(doc, 0, 3);
      const h = heads(sc);
      const symbols = sc.measures.flatMap((m) =>
        m.symbols.filter((s) => s.subtype === 59),
      );
      const captions = layoutCaptions(sc).labels;
      assert.equal(h.length, 12);
      assert.equal(symbols.length, 12);
      for (let i = 0; i < 12; i++) {
        const letter = "CDEFGAB".indexOf(tones[i]);
        const oct = Math.round((i - [0, 2, 4, 5, 7, 9, 11][letter]) / 12);
        const step = oct * 7 + letter;
        const why = line + " pitch " + i;
        assert.equal(h[i].diatonicStep, step, why);
        assert.equal(h[i].sourcePitch, 60 + i);
        const delta = i - [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(labels[i])];
        const root =
          labels[i] +
          (delta % 12 === 0 ? "" : (delta + 12) % 12 === 1 ? "♯" : "♭");
        const s = symbols[i];
        assert.equal(s.value, i);
        assert.equal(s.chordRoot, root, why);
        assert.equal(captions.get(s.instance).text, root, why);
      }
      assert.ok(Buffer.from(doc.toBytes()).equals(bytes));
    } finally {
      doc.close();
    }
  }
});

test("major and minor key changes take effect at the note, including explicit enharmonics crossing C", async (t) => {
  const doc = await openSonDocument(await pitchProbe(newSonDocument, 7, false));
  t.after(() => doc.close());
  for (const [tick, value] of [
    [3 * 192, 23],
    [8 * 192, 7],
  ]) {
    assert.ok(doc.placeScoreSymbol(1, 0, { subtype: 82, tick, value }) >= 0);
  }
  const sc = score(doc);
  const all = sc.measures.flatMap((m) =>
    m.symbols.filter((s) => s.subtype === 59),
  );
  assert.equal(all[3].chordRoot, "D♯");
  assert.equal(all[8].chordRoot, "A♭");
  assert.equal(heads(sc)[3].diatonicStep, 1);
  assert.equal(heads(sc)[8].diatonicStep, 5);
  const c = { keyFifths: 0, minor: false };
  assert.equal(spellPitch(60, c, 1).diatonicStep, -1);
  assert.equal(spellPitch(71, c, -1).diatonicStep, 7);
  assert.equal(spellPitch(61, c, 2).diatonicStep, -1);
  assert.equal(spellPitch(58, c, -2).diatonicStep, 0);
});

test("the guitar grid follows 3.21 string clicks and survives score inspection, transpose, undo and page output", async (t) => {
  const { setFret, stringMark } = require("../lib/score/guitar.ts");
  const { cases } = require("../tools/oracle/guitar321.cjs");
  const click = (actions) =>
    actions.reduce((grid, [i, f]) => setFret(grid, i, f), undefined);
  for (const [k, v] of Object.entries({
    open: 1,
    mute: 2,
    clear: 0,
    cancel: 0,
    move: 5,
    above: 2,
    replace: 4,
  }))
    assert.equal(click(cases[k])[0], v, k);
  assert.deepEqual(click(cases.strings), [7, 7, 7, 7, 7, 7]);
  const shape = click(cases.chord);
  assert.equal(shape.map(stringMark).join(""), "×43○1○");
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(8));
  const original = track(doc).played;
  doc.setTrackStaffStyle(1, 0, {
    ...doc.trackStaffStyle(1, 0),
    upperKey: 7,
    upperTranspose: 2,
    upperClef: 1,
  });
  const mark = {
    ...defaultMark(58),
    value: 19,
    text: " |maj7",
    fingering: shape,
  };
  assert.ok(doc.placeScoreSymbol(1, 0, mark) >= 0);
  const reopened = await openSonDocument(doc.toBytes());
  t.after(() => reopened.close());
  const symbol = track(reopened).symbols[0];
  assert.equal(symbol.text, " |maj7");
  assert.deepEqual(symbol.fingering, shape);
  assert.deepEqual(symbol.parameters.slice(2, 5), [0x62, 0x15, 0x13]);
  const xml = scoreXml(reopened);
  assert.match(
    xml,
    /aria-label="fmaj7 guitar grid, Low E muted, A fret 4, D fret 3, G open, B fret 1, High E open"/,
  );
  assert.equal([...xml.matchAll(/data-finger=/g)].length, 6);
  assert.doesNotMatch(xml, /Click a fret/);
  assert.deepEqual(track(reopened).played, original);
  const draft = symbolDraft(symbol, 1);
  assert.deepEqual(symbolPatch(symbol, draft, 1), identifySymbol(symbol));
  draft.fingering[1] = 5;
  draft.text = "";
  draft.yOffset = 17;
  const patch = symbolPatch(symbol, draft, 1);
  assert.deepEqual(patch.originalFingering, shape);
  assert.equal(reopened.editScoreSymbol(1, 0, patch), symbol.index);
  assert.equal(
    reopened.editScoreSymbol(1, 0, { ...identifySymbol(symbol), delete: true }),
    -1,
  );
  const edited = track(reopened).symbols[0];
  assert.deepEqual(edited.fingering, [2, 5, 5, 1, 3, 1]);
  assert.equal(edited.value, 19);
  assert.equal(edited.yOffset, 17);
  assert.equal(edited.text ?? null, null);
  assert.match(scoreXml(reopened), /aria-label="f guitar grid,/);
  assert.equal(reopened.undoTrack(), 32);
  assert.deepEqual(track(reopened).symbols[0], symbol);
});

test("enharmonic commands remember the chosen spelling and leave marks, fingers and sound intact", async (t) => {
  const { nextSpelling } = require("../lib/score/pitch.ts");
  assert.deepEqual(
    [-1, -1, -1, 1, 1, 1, 1, 0].reduce(
      (values, step) => {
        values.push(nextSpelling(values.at(-1), step));
        return values;
      },
      [0],
    ),
    [0, 2, 1, 1, 2, 0, 4, 5, 0],
  );
  const doc = await openSonDocument(await pitchProbe(newSonDocument, 7, false));
  t.after(() => doc.close());
  const original = track(doc).played;
  const note = () => doc.trackScoreMetadata(1, 0).notes[1];
  assert.ok(
    doc.setNoteAttributes(1, 0, note().eventIndex, {
      ...note().attrs,
      notehead: 7,
      miniatureSize: true,
      independentNote: true,
    }),
  );
  const attrs = note().attrs;
  const spell = (value) =>
    doc.markNotes(1, 0, [note()], { kind: "spelling", value });
  assert.equal(spell(2), true);
  assert.equal(heads(score(doc))[1].diatonicStep, 1);
  assert.deepEqual(note().attrs, { ...attrs, enharmonicShift: -1 });
  assert.equal(spell(0), true);
  assert.deepEqual(note().attrs, attrs);
  assert.equal(spell(6), false);
  assert.deepEqual(note().attrs, attrs);
  assert.equal(heads(score(doc))[0].accidental, null);
  assert.deepEqual(track(doc).played, original);
  const symbol = () =>
    track(doc).symbols.find((s) => s.subtype === 59 && s.value === 1);
  const s = symbol();
  assert.equal(
    doc.editScoreSymbol(
      1,
      0,
      symbolPatch(s, { ...symbolDraft(s, 1), spelling: 2 }, 1),
    ),
    s.index,
  );
  assert.equal(symbol().parameters[5] & 7, 2);
  const before = Buffer.from(doc.toBytes());
  for (const patch of [
    { ...identifySymbol(s), spelling: 1 },
    { ...identifySymbol(symbol()), spelling: 6 },
  ]) {
    assert.equal(doc.editScoreSymbol(1, 0, patch), -1);
    assert.ok(Buffer.from(doc.toBytes()).equals(before));
  }
  assert.equal(
    score(doc).measures[0].symbols.find((c) => c.value === 1).chordRoot,
    "D♭",
  );
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(symbol(), s);
  const grid = {
    ...defaultMark(58),
    tick: 192,
    value: 1,
    spelling: 2,
    fingering: [2, 5, 4, 1, 3, 1],
  };
  assert.ok(doc.placeScoreSymbol(1, 0, grid) >= 0);
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  const placed = track(copy).symbols.find((s) => s.subtype === 58);
  assert.deepEqual(placed.fingering, grid.fingering);
  assert.equal(placed.parameters[5], 2);
  assert.match(scoreXml(copy), /aria-label="D♭ guitar grid,/);
  assert.equal(
    copy.editScoreSymbol(1, 0, { ...identifySymbol(placed), spelling: 0 }),
    placed.index,
  );
  assert.match(scoreXml(copy), /aria-label="C♯ guitar grid,/);
  assert.deepEqual(track(copy).played, original);
});

test("3.21 bar counters are independent of page numbering and use the offset before the step", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(12));
  const { printedBarNumber } = require("../lib/score/pages.ts");
  const layout = doc.printPageLayout();
  assert.equal(layout.barNumbersOn, true);
  assert.equal(layout.pageNumbersOn, false);
  for (const [barNumberStep, barNumberOffset, barNumbersOn, expected] of [
    [4, 0, true, [4]],
    [4, 10, true, [12]],
    [2, 0, true, [2, 4]],
    [1, 0, true, [1, 2, 3, 4]],
    [2, 1, true, [2, 4]],
    [2, -1, true, [0, 2]],
    [3, 0, true, [3]],
    [5, 0, true, []],
    [0, 0, true, [1, 4]],
    [0, 0, false, []],
    [1, 0, false, []],
    [2, 0, false, []],
  ]) {
    const params = { ...layout, barNumberStep, barNumberOffset, barNumbersOn };
    const numbers = [1, 2, 3, 4].map((n) =>
      printedBarNumber(n, n === 1 || n === 4, params),
    );
    assert.deepEqual(
      numbers.filter((n) => n !== null),
      expected,
    );
  }
  for (const barNumbersOn of [false, true])
    for (const pageNumbersOn of [false, true]) {
      doc.setPrintPageLayout({
        ...layout,
        barNumbersOn,
        pageNumbersOn,
        barNumberStep: 0,
        barsOrSize3ef: 2,
        pageNumAlign: "leftRight",
        pageNumberOffset: 1,
      });
      const bytes = doc.toBytes();
      assert.equal(!!(bytes[0x3ea] & 1), barNumbersOn);
      assert.equal(bytes[0x3f5], 1 + 128 * Number(pageNumbersOn));
      assert.equal(bytes[0x3eb], 101);
      const copy = await openSonDocument(bytes);
      try {
        const settings = copy.printPageLayout();
        const xml = renderToStaticMarkup(
          React.createElement(ScoreView, {
            tracks: [track(copy)],
            options,
            printLayout: settings,
            pageMode: true,
            output: true,
            totalTicks: 768 * 4,
            ticksPerMeasure: 768,
            signatures: [],
            currentTick: 0,
            isPlaying: false,
          }),
        );
        assert.deepEqual(
          [...xml.matchAll(/data-bar-number="(\d+)"/g)].map((m) =>
            Number(m[1]),
          ),
          barNumbersOn ? [1, 3] : [],
        );
        assert.deepEqual(
          [...xml.matchAll(/data-page-number="(\d+)"/g)].map((m) =>
            Number(m[1]),
          ),
          pageNumbersOn ? [2] : [],
        );
        if (pageNumbersOn)
          assert.match(xml, /data-page-number="2" x="32" y="20"/);
      } finally {
        copy.close();
      }
    }
});

test("100 printed bars at 15 staff formats and ten inherited FORMAT settings reproduce 3.21 note and tuplet counts", async (t) => {
  // Columns are 12, 16, 24 and 32 equal attacks in a bar. Each pair is
  // the number of printed note columns (including ties) and triplet marks.
  const reference = [
    "4/0 4/0 4/0 4/0",
    "6/2 6/2 6/2 6/2",
    "6/2 6/2 6/2 6/2",
    "8/0 8/0 8/0 8/0",
    "12/4 12/4 12/4 12/4",
    "12/4 12/4 12/4 12/4",
    "12/0 16/0 16/0 16/0",
    "12/4 16/0 24/8 24/8",
    "24/8 24/8 24/8 24/8",
    "12/0 16/0 24/0 32/0",
    "12/4 16/0 24/8 32/0",
    "32/8 16/0 48/16 48/16",
    "20/0 16/0 24/0 32/0",
    "12/4 16/0 24/8 32/0",
    "36/8 16/0 64/16 32/0",
  ];
  const testDoc = await newSonDocument();
  t.after(() => testDoc.close());
  testDoc.setTrackNotes(
    1,
    0,
    [12, 16, 24, 32].flatMap((count, i) =>
      notes(count, 65, 768 / count).map((n) => ({
        ...n,
        start: n.start + 768 * i,
        end: n.end + 768 * i,
      })),
    ),
  );
  const bytes = testDoc.toBytes();
  const check = (doc, expected, displayQuantize = 0) => {
    const before = doc.toBytes();
    const sc = score(doc, 0, 4, { displayQuantize });
    const got = sc.measures
      .slice(0, 4)
      .map((m) => {
        const staff = m.staves.treble;
        const count = staff.items.filter((i) => i.kind === "chord").length;
        const triplets =
          staff.tuplets.length +
          staff.beams.filter((b) => b.tupletCount).length;
        return count + "/" + triplets;
      })
      .join(" ");
    assert.equal(got, reference[expected - 1], "format " + expected);
    assert.deepEqual(doc.toBytes(), before);
  };
  const style = testDoc.trackStaffStyle(1, 0);
  for (let i = 1; i <= 15; i++) {
    testDoc.setTrackStaffStyle(1, 0, { ...style, displayQuantize: i });
    check(testDoc, i);
  }
  check(testDoc, 7, 48);
  check(testDoc, 8, [48, 32]);
  for (const [i, code] of [2, 3, 5, 6, 8, 9, 11, 12, 14, 15].entries()) {
    const copy = bytes.slice();
    new DataView(copy.buffer).setUint16(0x20, i);
    const doc = await openSonDocument(copy);
    try {
      doc.setTrackStaffStyle(1, 0, { ...style, displayQuantize: 0 });
      check(doc, code);
    } finally {
      doc.close();
    }
  }
});

test("explicit triplet format leaves ordinary divisions unmarked and ties subdivisions of an active triplet", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(
    1,
    0,
    [1, 2, 4, 8].flatMap((count, i) =>
      notes(count, 65, 768 / count).map((n) => ({
        ...n,
        start: n.start + 768 * i,
        end: n.end + 768 * i,
      })),
    ),
  );
  const style = doc.trackStaffStyle(1, 0);
  for (const [code, counts] of [
    [3, [1, 2, 6, 6]],
    [6, [1, 2, 4, 12]],
    [9, [1, 2, 4, 8]],
    [12, [1, 2, 4, 8]],
    [15, [1, 2, 4, 8]],
  ]) {
    doc.setTrackStaffStyle(1, 0, { ...style, displayQuantize: code });
    const sc = score(doc, 0, 4, { displayQuantize: 0 });
    assert.deepEqual(
      sc.measures.map(
        (m) => m.staves.treble.items.filter((i) => i.kind === "chord").length,
      ),
      counts,
    );
  }
});

test("pickup notes keep their ticks through notation, repeats, marking and deletion", async (t) => {
  for (const scale of [1, 2]) {
    const d = await newSonDocument();
    t.after(() => d.close());
    if (scale === 2) d.setHiRes1536(true);
    d.setTrackNotes(1, 0, notes(4, 64));
    d.setTrackLoop(1, 0, 4);
    for (const n of notes(4, 67))
      assert.equal(
        d.insertScoreNote(
          1,
          0,
          { ...n, start: n.start - 768, end: n.end - 768 },
          0,
        ),
        true,
      );
    assert.equal(
      d.insertScoreNote(
        1,
        0,
        { key: 63, start: -7680, end: -7670, velocity: 80 },
        0,
      ),
      scale === 1,
    );
    if (scale === 1) d.undoTrack();
    assert.equal(
      d.insertScoreNote(
        1,
        0,
        { key: 63, start: -7681, end: -7600, velocity: 80 },
        0,
      ),
      false,
    );
    const layout = {
      ...d.printPageLayout(),
      rangeStart: -768 * scale,
      rangeEnd: 1536 * scale,
    };
    d.setPrintPageLayout(layout);
    const range = scoreRange(d.printPageLayout(), scale);
    assert.deepEqual(range, { start: -768, end: 1536 });
    const first = d.trackScoreMetadata(1, 0).notes[0];
    assert.deepEqual(
      [first.tick, first.fileTick, first.endFileTick],
      [-768, -768 * scale, -576 * scale],
    );
    const sc = score(d, 0, 4, { range });
    assert.deepEqual(
      sc.measures.map((m) => m.barNumber),
      [0, 1, 2],
    );
    assert.deepEqual(
      heads(sc).map((n) => n.sourceTick),
      [-768, -576, -384, -192, 0, 192, 384, 576, 0, 192, 384, 576],
    );
    const system = paginateScore(
      alignEngravedTracks([sc]),
      126,
      { width: 1064, height: 710, dpi: 180 },
      layout,
      50,
    )[0].systems[0];
    assert.deepEqual(
      system.scores[0].measures.map((m) =>
        Math.round((m.x + m.width) * system.scale),
      ),
      [385, 661, 937],
    );
    for (const tick of [-768, -576, -384, -192, 0, 192])
      assert.equal(scoreXToTick(sc, tickToScoreX(sc, tick)), tick);
    assert.equal(heads(score(d, 0, 2)).length, 8);
    assert.ok(d.markNotes(1, 0, [first], { kind: "spelling", value: 1 }));
    const text = d.placeScoreSymbol(1, 0, {
      subtype: 60,
      tick: -192,
      text: "Pickup",
    });
    assert.ok(text >= 0);
    const re = await openSonDocument(d.toBytes());
    t.after(() => re.close());
    const sym = track(re).symbols.find((s) => s.index === text);
    assert.equal(sym.fileTick, -192 * scale);
    const patch = { ...identifySymbol(sym), fileTick: -192 * scale + 1 };
    assert.ok(re.editScoreSymbol(1, 0, patch) >= 0);
    assert.equal(re.editScoreSymbol(1, 0, patch), -1);
    const ms = score(re, 0, 4, { range }).measures.flatMap((m) =>
      m.symbols.filter((s) => s.subtype === 60),
    );
    assert.deepEqual(
      ms.map((s) => s.tick),
      [-192 + 1 / scale],
    );
    const actual = re.trackScoreMetadata(1, 0).notes[0];
    assert.equal(
      re.deleteScoreNote(1, 0, actual.eventIndex, 0, actual.pitch),
      false,
    );
    assert.equal(
      re.deleteScoreNote(1, 0, actual.eventIndex, actual.tick, actual.pitch),
      true,
    );
    assert.equal(re.trackScoreMetadata(1, 0).notes[0].tick, -576);
    assert.ok(re.undoTrack());
    assert.equal(re.trackScoreMetadata(1, 0).notes[0].tick, -768);
    const pickup = score(re, 0, 4, {
      range: scoreRange(
        { ...layout, rangeStart: -384 * scale, rangeEnd: -192 * scale },
        scale,
      ),
    });
    assert.deepEqual(
      heads(pickup).map((n) => n.sourceTick),
      [-384],
    );
  }
});

test("pickup triplets, an odd high-resolution tick and the start of bar one stay distinct", async (t) => {
  const d = await newSonDocument();
  t.after(() => d.close());
  d.setHiRes1536(true);
  d.setTrackNotes(1, 0, notes(2));
  for (const n of notes(3, 67, 64))
    d.insertScoreNote(
      1,
      0,
      { ...n, start: n.start - 192, end: n.end - 192 },
      0,
    );
  const sc = score(d, 0, 2, {
    displayQuantize: [48, 32],
    range: { start: -192, end: 384 },
  });
  assert.deepEqual(
    sc.measures[0].staves.treble.items.map((it) => [
      it.absTick,
      it.group?.count,
    ]),
    [
      [-192, 3],
      [-128, 3],
      [-64, 3],
    ],
  );
  d.applyEventEdit(1, 0, d.eventSnapshot(1, 0), {
    kind: "insert",
    fileTick: -1,
    record: { kind: "note", channel: 0, key: 60, velocity: 92, length: 1 },
  });
  const odd = d.trackScoreMetadata(1, 0).notes.find((n) => n.fileTick === -1);
  assert.deepEqual([odd.tick, odd.endFileTick], [-1, 0]);
  assert.equal(d.deleteScoreNote(1, 0, odd.eventIndex, 0, 60), false);
  assert.equal(d.deleteScoreNote(1, 0, odd.eventIndex, -1, 60), true);
});

test("part replacements print only on their own downbeat, including overlapping counts",async(t)=>{
  const doc=await newSonDocument();
  t.after(()=>doc.close());
  doc.setTrackNotes(1,0,notes(16));
  for(const [tick,subtype,value] of [[192,68,1],[384,69,2],[768,68,2],[1536,69,1],[2304,68,1]]){
    assert.ok(doc.placeScoreSymbol(1,0,{tick,subtype,value})>=0);
  }
  const before=doc.toBytes().slice();
  const sc=score(doc,0,4);
  assert.deepEqual(sc.measures.map(m=>[m.barNumber,m.covered,m.symbols.map(s=>s.tick)]),
    [[1,false,[]],[2,true,[768]],[4,true,[2304]]]);
  assert.deepEqual(heads(sc).map(h=>h.sourceTick),[0,192,384,576]);
  assert.equal(track(doc).symbols.length,5);
  assert.deepEqual(doc.toBytes(),before);
});

test("text effects, style and alignment edit independently and preserve performance through reopen", async (t) => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, notes(24));
  const original = track(doc).played;
  for (const type of [60, 61]) {
    assert.ok(
      doc.placeScoreSymbol(1, 0, {
        ...defaultMark(type),
        value: 0x20,
        tick: 192,
        fontStyle: 5,
        textPosition: type === 60 ? 2 : 0,
        text: "Some words",
      }) >= 0,
    );
    const sym = track(doc).symbols.find((s) => s.subtype === type);
    const draft = symbolDraft(sym, 1);
    draft.value ^= 0x4d;
    draft.fontStyle = 13;
    if (type === 60) draft.textPosition = 3;
    assert.equal(
      doc.editScoreSymbol(1, 0, symbolPatch(sym, draft, 1)),
      sym.index,
    );
    assert.equal(doc.editScoreSymbol(1, 0, symbolPatch(sym, draft, 1)), -1);
  }
  const saved = await openSonDocument(doc.toBytes());
  t.after(() => saved.close());
  const tr = track(saved);
  for (const subtype of [60, 61]) {
    const sym = tr.symbols.find((s) => s.subtype === subtype);
    assert.equal(sym.value, 0x6d);
    assert.equal(sym.fontStyle, 13);
    assert.equal(sym.textPosition, subtype === 60 ? 3 : 0);
    assert.equal(sym.channel, 0);
    assert.equal(sym.text, "Some words");
    assert.equal(sym.yOffset, subtype === 60 ? -10 : 12);
  }
  const xml = scoreXml(saved);
  assert.match(xml, /font-style="italic"/);
  assert.match(xml, /text-decoration="underline"/);
  assert.match(xml, /font-weight="700"/);
  assert.deepEqual(tr.played, original);
});
