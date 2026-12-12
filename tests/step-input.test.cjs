const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const {
  StepEntry,
  QWERTY_MIDI,
  stepLengths,
} = require("../lib/notator/step-input.ts");
const { midiNoteName } = require("../lib/notator/format.ts");
const { rollEdits } = require("../lib/notator/piano-roll.ts");
const { StepInputBar } = require("../components/tracks/StepInputBar.tsx");

async function setup(t, hi = false) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  if (hi) doc.setHiRes1536(true);
  return { doc, pattern: 1, track: 0, channel: 0, tick: 0, scale: hi ? 2 : 1 };
}

test("Step Input pins the new slot, groups chords for Undo and keeps half-tick cursors", async (t) => {
  const source = await setup(t, true);
  const { doc } = source;
  const step = new StepEntry({ ...source, tick: 3 }, 96, 100);
  step.rest();
  assert.equal(step.state.cursorFileTick, 195);
  assert.equal(step.state.gateFileTicks, 190);
  assert.equal(doc.patternTracks(1).length, 0);
  const a = step.midi(0x97, 67, 99);
  const b = step.midi(0x99, 64, 121);
  assert.deepEqual(a, {
    start: 195,
    end: 385,
    key: 67,
    velocity: 99,
    channel: 7,
    first: true,
  });
  assert.equal(b.first, false);
  assert.equal(b.start, a.start);
  assert.equal(doc.pianoRoll(1, 0).notes.length, 2);
  assert.equal(doc.patternTracks(1)[0].name.trim(), "* New *");
  assert.equal(doc.undoTrack(), 32);
  assert.equal(doc.patternTracks(1).length, 0);
  const before = doc.toBytes().slice();
  assert.throws(() => step.midi(0x91, 72, 94), /track or grid changed/i);
  assert.deepEqual(doc.toBytes(), before);
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(
    doc.pianoRoll(1, 0).notes.map((n) => n.key),
    [64, 67],
  );
});

test("partial release, velocity-zero release, held rests and changing gate retain the previous advance", async (t) => {
  const source = await setup(t);
  const step = new StepEntry(source, 96, 100);
  const { doc } = source;
  step.midi(0x95, 64, 88);
  step.midi(0x95, 67, 90);
  step.configure(16, 100);
  step.rest();
  assert.equal(step.state.stepFileTicks, 17);
  assert.equal(step.state.cursorFileTick, 0);
  step.midi(0x85, 64, 62);
  assert.equal(step.state.cursorFileTick, 113);
  assert.equal(step.midi(0x95, 70, 89).end, 128);
  step.midi(0x92, 60, 0);
  assert.equal(step.state.cursorFileTick, 130);
  assert.equal(step.midi(0xb0, 7, 85), undefined);
  assert.equal(doc.undoTrack(), 32);
  assert.deepEqual(
    doc.pianoRoll(1, 0).notes.map((n) => n.key),
    [64, 67],
  );
});

test("a new source, an old revision and the end marker cannot move a step into an unrelated event", async (t) => {
  const source = await setup(t, true);
  const { doc } = source;
  const before = doc.toBytes().slice();
  const revision = doc.eventSnapshot(1, 0).revision;
  assert.throws(
    () => new StepEntry({ ...source, tick: 0xffffe }, 96, 100),
    /inside/,
  );
  const late = new StepEntry(
    { ...source, tick: 0xffff0 - 0x1e00 - 1 },
    96,
    100,
  );
  assert.throws(() => late.midi(0x93, 73, 112), /last file tick/);
  assert.deepEqual(doc.toBytes(), before);
  const s = new StepEntry({ ...source, tick: -17 }, 32, 100);
  assert.throws(() => doc.stepInputMidi(2, 0, 0x95, 70, 89), /changed/i);
  assert.deepEqual(doc.toBytes(), before);
  assert.equal(s.midi(0x91, 60, 70).start, -17);
  assert.equal(doc.eventSnapshot(1, 0).events[0].fileTick, -17);
  assert.throws(
    () => new StepEntry({ ...source, revision }, 32, 100),
    /changed/i,
  );
  const changed = doc.toBytes().slice();
  assert.throws(() => doc.stepInputMidi(1, 1, 0x95, 61, 93), /changed/i);
  assert.deepEqual(doc.toBytes(), changed);
});

test("piano roll Step Input stays in the draft and commits exact positions as one batch", async (t) => {
  const source = await setup(t, true);
  const { doc } = source;
  doc.createTrack(1, 0);
  const roll = doc.pianoRoll(1, 0);
  const before = doc.toBytes().slice();
  const step = new StepEntry(
    { ...source, revision: roll.revision, draft: true, tick: 7 },
    16,
    100,
  );
  const drafts = [step.midi(0x98, 60, 99), step.midi(0x92, 66, 80)];
  assert.equal(step.midi(0x88, 60, 77), undefined);
  drafts.push(step.midi(0x91, 70, 100));
  assert.deepEqual(doc.toBytes(), before);
  const edits = rollEdits(
    drafts.map((n, id) => ({
      id,
      note: n.key,
      velocity: n.velocity,
      channel: n.channel,
      startTick: n.start / 2,
      endTick: n.end / 2,
    })),
    roll,
  );
  doc.applyPianoRoll(1, 0, roll, edits);
  const saved = await openSonDocument(doc.toBytes());
  t.after(() => saved.close());
  assert.deepEqual(
    saved
      .pianoRoll(1, 0)
      .notes.map((n) => [n.startFileTick, n.endFileTick, n.channel]),
    [
      [7, 37, 8],
      [7, 37, 2],
      [40, 70, 1],
    ],
  );
  assert.equal(doc.undoTrack(), 32);
  assert.equal(doc.pianoRoll(1, 0).notes.length, 0);
});

test("Pitch labels agree with the Atari event list and the step panel starts disarmed", () => {
  assert.deepEqual(
    Object.values(QWERTY_MIDI),
    Array.from({ length: 13 }, (_, i) => 60 + i),
  );
  assert.deepEqual([0, 60, 67, 68, 127].map(midiNoteName), [
    "C-2",
    "C3",
    "G3",
    "G#3",
    "G8",
  ]);
  assert.equal(new Set(stepLengths.map(([n]) => n)).size, stepLengths.length);
  const html = renderToStaticMarkup(
    createElement(StepInputBar, {
      host: {
        blocked: false,
        open: assert.fail,
        connect: assert.fail,
        identity: "t",
      },
    }),
  );
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /Shift\+K/);
});

if (process.env.SON_321_STEPS) {
  const {
    plans,
    source,
    inputs,
    compare,
  } = require("../tools/oracle/step321.cjs");
  for (const [name, plan] of Object.entries(plans))
    for (const scale of [1, 2]) {
      const id = name + "-" + scale;
      test("3.21 Step Input " + id, async () => {
        const file = join(process.env.SON_321_STEPS, id);
        const src = await source(plan, scale);
        const { keys, stream } = inputs(plan, scale);
        assert.deepEqual(src, readFileSync(file + ".SON"));
        assert.equal(keys, readFileSync(file + ".json", "utf8"));
        assert.deepEqual(stream, readFileSync(file + ".bin"));
        const count = await compare(file, src, plan);
        if (plan.occupied) assert.equal(count, null);
        else assert.ok(count > 0);
      });
    }
}

test("leaving the step editor releases only monitored output notes, including duplicates on separate ports", () => {
  const { StepMonitor } = require("../lib/notator/step-input.ts");
  const monitor = new StepMonitor();
  const sent = [];
  monitor.observe(0, [0x93, 63, 100]);
  monitor.observe(0, [0x93, 63, 91]);
  monitor.observe(0, [0x93, 63, 0]);
  monitor.observe(0, [0x94, 63, 72]);
  monitor.observe(0, [0x84, 63, 25]);
  monitor.observe(3, [0x93, 63, 41]);
  monitor.observe(3, [0x93, 63, 48]);
  monitor.observe(3, [0xb3, 64, 120]);
  monitor.release((b, p) => sent.push([p, ...b]));
  monitor.release(assert.fail);
  assert.deepEqual(sent, [
    [0, 0x83, 63, 0],
    [3, 0x83, 63, 0],
    [3, 0x83, 63, 0],
  ]);
});
