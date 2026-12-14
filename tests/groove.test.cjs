const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");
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
  timingChanges,
  boundaryJump,
  timingWindows,
  adaptiveIssues,
  rhythmGuide,
  gridChoices,
  compareAttacks,
  timingPreviewCopy,
} = require("../lib/notator/timing.ts");
const {
  GrooveDesignDialog,
} = require("../components/dialogs/GrooveDesignDialog.tsx");

async function song(t) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const notes = (ticks, key) =>
    ticks.map((start, i) => ({
      start,
      end: start + 15,
      key,
      velocity: i % 2 ? 110 : 40,
    }));
  doc.setTrackNotes(1, 1, notes([0, 54, 96, 151], 57));
  doc.setTrackLoop(1, 1, 1);
  doc.setTrackNotes(1, 5, notes([7, 47, 112, 145, 201, 233, 411], 37));
  doc.setUserGroove(0, {
    pattern: 1,
    track: 1,
    dynamic: 13,
    range: 30,
    strength: 88,
  });
  return doc;
}

test("preview is read-only, identical to Apply, and track Undo restores timing", async (t) => {
  const doc = await song(t);
  const template = doc.userGrooves()[0];
  for (const cmd of [
    ...Array.from({ length: 6 }, (_, mode) => ({
      kind: "quantize",
      mode,
      index: 4,
      range: 20,
      strength: 65,
    })),
    { kind: "groove", index: -18 },
    { kind: "groove", index: 1, template },
    { kind: "dynamic", index: 1, template },
    { kind: "humanize", amount: 51, seed: 872673 },
    ...doc
      .adaptiveGrooveSets()
      .map((set, i) => ({ kind: "adaptive", index: i + 11, set })),
  ]) {
    const before = doc.pianoRoll(1, 5);
    const bytes = doc.toBytes().slice();
    const preview = doc.timingEdit(1, 5, cmd);
    assert.deepEqual(doc.toBytes(), bytes);
    assert.ok(timingChanges(preview) > 0, JSON.stringify(cmd));
    const changed = preview.changes.filter(
      ([, status, , , , , val]) => status === 9 && val,
    );
    assert.ok(changed.length > 0);
    assert.equal(boundaryJump(preview), undefined);
    const after = preview.before.map((n) => [...n]);
    for (const [, , key, channel, a, b, from, to] of changed) {
      const n = after.find(
        ([tick, k, ch, v]) =>
          tick === a && key === k && ch === channel && v === from,
      );
      assert.ok(n);
      n[0] = b;
      n[3] = to;
    }
    assert.deepEqual(after.sort(), [...preview.after].sort());
    assert.deepEqual(doc.timingEdit(1, 5, cmd, preview.revision), preview);
    const saved = await openSonDocument(doc.toBytes().slice());
    assert.deepEqual(
      saved
        .pianoRoll(1, 5)
        .notes.map((n) => [n.startFileTick, n.key, n.channel, n.velocity]),
      preview.after,
    );
    if (cmd.mode === 2)
      assert.deepEqual(
        [saved.songFlags().captureRange, saved.songFlags().captureWeak],
        [20, 35],
      );
    if (cmd.kind !== "humanize") {
      const beforeCheck = saved.toBytes();
      const { toCurrent, toSaved } = saved.savedTake().replay;
      assert.ok(
        toCurrent.matches.some(
          (m) =>
            m.kind === cmd.kind &&
            m.index === cmd.index &&
            (m.kind !== "quantize" || cmd.mode === m.mode),
        ),
        JSON.stringify({ cmd, toCurrent }),
      );
      assert.deepEqual(saved.toBytes(), beforeCheck);
      saved.undoTrack();
      assert.deepEqual(saved.savedTake().replay, {
        toSaved: toCurrent,
        toCurrent: toSaved,
      });
    }
    saved.close();
    assert.equal(doc.undoTrack(), before.sourceSlot);
    const restored = doc.pianoRoll(1, 5);
    if (cmd.kind === "dynamic") {
      // 3.21's Dynamic command marks the backup track's name in the header.
      assert.deepEqual(restored.notes, before.notes);
      assert.match(
        doc.songData().patterns[1].tracks.find((t) => t.trackIndex === 5).name,
        /U$|^\*Undo\*/,
      );
    } else assert.deepEqual(restored, before);
  }
});

test("different MIDI data, stale settings and invalid templates never overwrite a take", async (t) => {
  const doc = await song(t);
  const cmd = { kind: "groove", index: 1, template: doc.userGrooves()[0] };
  const p = doc.timingEdit(1, 5, cmd);
  doc.insertEvent(1, 5, 11, 1, 64, 127, 2);
  const before = doc.toBytes().slice();
  assert.throws(() => doc.timingEdit(1, 5, cmd, p.revision), /changed/);
  assert.throws(
    () =>
      doc.timingEdit(1, 5, {
        ...cmd,
        template: { ...cmd.template, pattern: 72 },
      }),
    /containing notes/,
  );
  assert.deepEqual(doc.toBytes(), before);
  const fresh = doc.timingEdit(1, 5, cmd);
  const settings = doc.adaptiveGrooveSets()[1];
  doc.setAdaptiveGrooveSet(1, { ...settings, name: "New" });
  assert.throws(() => doc.timingEdit(1, 5, cmd, fresh.revision), /changed/);
});

test("Adaptive user slots, double pass and invalid window warnings", async (t) => {
  const doc = await song(t);
  const set = doc.adaptiveGrooveSets()[0];
  const users = doc.userGrooves();
  assert.equal(gridChoices(users, true).length, 45);
  set.cand.fill(10);
  assert.match(adaptiveIssues(set, users, 192), /Irregular/);
  set.cand[0] = 11;
  set.outQuant[0] = -3;
  set.flag = 1;
  set.len[0] = 0;
  assert.match(adaptiveIssues(set, users, 384), /1\/8/);
  set.len[0] = 2;
  assert.equal(adaptiveIssues(set, users, 384), null);
  const p = doc.timingEdit(1, 5, { kind: "adaptive", index: 11, set });
  assert.ok(p.adaptive.chosen[0] > 0);
  assert.equal(p.adaptive.irregularFileTick, undefined);
  users[0].pattern = 0;
  assert.match(adaptiveIssues(set, users, 192), /save a template/);
});

test("rhythm guide uses file PPQ, preserves accents, skips empty pages and cuts off at the boundary", () => {
  const before = [
    [-1, 60, 1, 91],
    [0, 60, 2, 40],
    [0, 61, 2, 81],
    [384, 60, 1, 127],
    [1536, 61, 2, 72],
    [7001, 44, 9, 10],
  ];
  const after = [...before].reverse();
  const p = { ppq: 384, before, after };
  assert.deepEqual(timingWindows(p), {
    starts: [-1536, 0, 1536, 6144],
    length: 1536,
  });
  assert.equal(timingChanges(p), 0);
  const samples = rhythmGuide(before, 0, 1536, 384, 120, 48000);
  assert.equal(samples.length, 96000);
  assert.equal(samples[0], 0);
  assert.ok(samples[1] > 0 && samples[24001] > samples[1]);
  assert.ok(samples.slice(2200, 24000).every((s) => s === 0));
  assert.ok(samples.slice(26200).every((s) => s === 0));
  assert.deepEqual(samples, rhythmGuide(after, 0, 1536, 384, 120, 48000));
});

test("Atari template warning exports a separate grid and keeps the live song intact", async (t) => {
  const original = await song(t);
  assert.equal(
    original.grooveTemplateRisk(original.userGrooves()[0]),
    undefined,
  );
  const bytes = Buffer.from(original.toBytes());
  const marker = bytes.readUInt32BE(1024 + 33 * 4) + 44 + 6;
  // Insert a score comment at the first attack before a valid loop.
  const text = Buffer.from("3c701e000102c00005008080", "hex");
  for (let i = 1024; i < 0x1d40; i += 4) {
    const off = bytes.readUInt32BE(i);
    if (off > marker) bytes.writeUInt32BE(off + text.length, i);
  }
  const doc = await openSonDocument(
    Buffer.concat([bytes.subarray(0, marker), text, bytes.subarray(marker)]),
  );
  t.after(() => doc.close());
  const before = doc.toBytes().slice();
  const draft = { ...doc.userGrooves()[0], range: 17 };
  const risk = doc.grooveTemplateRisk(draft);
  assert.equal(risk.extensions, 1);
  assert.equal(risk.firstTick, 0);
  assert.ok(risk.mayStall && risk.freePattern && risk.loopTicks);
  const html = renderToStaticMarkup(
    createElement(GrooveDesignDialog, {
      doc,
      open: true,
      song: doc.songData(),
      patternIndex: 1,
      selectedTrack: 5,
      initialTab: "user",
      initialIndex: 1,
      onDocumentMutated: assert.fail,
      onClose: assert.fail,
    }),
  );
  assert.match(html, /3.21 may stall/);
  assert.match(html, /Download clean .SON copy/);
  const copy = await openSonDocument(doc.cleanGrooveCopy(0, draft));
  t.after(() => copy.close());
  const next = copy.userGrooves()[0];
  assert.deepEqual(next, { ...draft, pattern: risk.freePattern, track: 0 });
  assert.equal(copy.grooveTemplateRisk(next), undefined);
  assert.deepEqual(copy.grooveTemplateRisk(draft)?.extensions, 1);
  assert.throws(() => doc.cleanGrooveCopy(16, draft));
  assert.deepEqual(doc.toBytes(), before);
});

test("the separate Undo comparison follows the file swap and leaves the open song alone", async (t) => {
  const {
    SavedTakeDialog,
  } = require("../components/dialogs/SavedTakeDialog.tsx");
  const doc = await newSonDocument();
  t.after(() => doc.close());
  assert.equal(doc.savedTake(), undefined);
  const phrase = (dt) =>
    [0, 28, 56, 745, 834, 2102].map((start, i) => ({
      start: start + (i % 2 ? dt : 0),
      end: start + 45,
      key: 60 + i,
      velocity: 81 + i,
    }));
  doc.setTrackNotes(1, 2, phrase(0));
  doc.setTrackNotes(1, 2, phrase(7));
  const before = doc.toBytes().slice();
  const r = doc.savedTake();
  assert.equal(r.slot, 34);
  assert.equal(doc.songData().hasSavedTake, true);
  const body = renderToStaticMarkup(
    createElement(SavedTakeDialog, {
      doc,
      filename: "probe.SON",
      tempo: 120,
      onClose: assert.fail,
    }),
  );
  assert.match(body, /P1 T3/);
  assert.match(body, /3 matching attacks/);
  assert.match(body, /Next difference/);
  assert.match(body, /Download Undo copy/);
  assert.match(body, /Download timing copy/);
  assert.equal(r.timing, "available");
  const timing = await openSonDocument(doc.savedTimingCopy(r.revision));
  t.after(() => timing.close());
  assert.deepEqual(timing.savedTake().saved, r.saved);
  assert.deepEqual(timing.savedTake().current.attacks, r.saved.attacks);
  assert.equal(timing.savedTake().timing, "same");
  const copy = await openSonDocument(doc.savedTakeCopy(r.revision));
  t.after(() => copy.close());
  assert.deepEqual(copy.savedTake().current, r.saved);
  assert.deepEqual(copy.savedTake().saved, r.current);
  assert.deepEqual(doc.toBytes(), before);
  doc.undoTrack();
  assert.throws(() => doc.savedTakeCopy(r.revision), /changed/);
  assert.throws(() => doc.savedTimingCopy(r.revision), /changed/);
  assert.deepEqual(doc.toBytes(), copy.toBytes());
  const a = [-10, 42, 1, 88],
    b = [78, 48, 1, 33];
  assert.deepEqual(compareAttacks([a, a, b], [b, a]), {
    matches: 2,
    different: new Set([-10]),
  });
});

test("a local backup can supply exact timing for a matching track while preserving settings and Undo", async (t) => {
  const { SavedTakeDialog } = require("../components/dialogs/SavedTakeDialog.tsx");
  const { compare } = require("../tools/oracle/take-time321.cjs");
  const current = await newSonDocument(), other = await newSonDocument();
  t.after(() => { current.close(); other.close(); });
  const notes = [40, 44, 200, 212].map((tick, i) => ({
    start: tick, end: tick + 7, key: 50 + i, velocity: 65 + i,
  }));
  current.setTrackNotes(1, 4, notes.slice(2));
  current.setTrackNotes(1, 4, notes);
  current.renameTrack(1, 4, "NEW NAME");
  const earlier = notes.map((n) => ({ ...n, start: n.start - 3, end: n.end - 1 }));
  other.setTrackNotes(1, 4, earlier);
  const ref = other.toBytes().slice(), before = current.toBytes().slice();
  const view = current.compareBackup(1, 4, ref);
  assert.equal(view.slot, 36);
  assert.equal(view.timing, "available");
  const output = current.backupTimingCopy(1, 4, ref, view.revision);
  const changed = await openSonDocument(output);
  t.after(() => changed.close());
  const again = changed.compareBackup(1, 4, ref);
  assert.equal(again.timing, "same");
  assert.equal(again.current.name, "NEW NAME");
  assert.deepEqual(again.current.attacks, view.saved.attacks);
  assert.deepEqual(changed.savedTake()?.saved, current.savedTake()?.saved);
  assert.deepEqual(current.toBytes(), before);
  assert.deepEqual(other.toBytes(), ref);
  assert.equal((await compare(Buffer.from(before), Buffer.from(ref))).result, "available");
  assert.throws(() => current.compareBackup(1, 4, new Uint8Array(8)));
  assert.throws(() => current.compareBackup(1, 16, ref), /range/);
  const high = ref.slice();
  high[0x32f] ^= 1;
  assert.throws(() => current.compareBackup(1, 4, high), /resolution/);
  earlier[0].velocity++;
  other.setTrackNotes(1, 4, earlier);
  const mismatch = other.toBytes();
  const velocity = current.compareBackup(1, 4, mismatch);
  assert.equal(velocity.velocityChanges, 1);
  assert.throws(() => current.backupDynamicsCopy(1, 4, mismatch, view.revision), /changed/);
  assert.throws(() => current.backupDynamicsCopy(1, 4, ref, view.revision), /matching events/);
  const dynamics = await compare(Buffer.from(before), Buffer.from(mismatch), undefined, true);
  assert.equal(dynamics.changed, 1);
  assert(dynamics.hash);
  assert.throws(() => current.backupTimingCopy(1, 4, mismatch, view.revision), /changed/);
  assert.equal((await compare(Buffer.from(before), Buffer.from(mismatch))).result, "differentEvents");
  assert.throws(() => current.backupTimingCopy(1, 4, ref, again.revision), /changed/);
  const initial = renderToStaticMarkup(createElement(SavedTakeDialog, {
    doc: current, tempo: 120, filename: "TEST.SON", onClose: assert.fail,
    backupTarget: { pattern: 1, track: 4 },
  }));
  assert.match(initial, /P1 T5/);
  assert.match(initial, /Choose or drop a .SON backup/);
  assert.doesNotMatch(initial, /Download Undo copy|Download timing copy/);
});

test("opposite takes can fit different commands and an exact match includes release times", async (t) => {
  const {
    SavedTakeDialog,
  } = require("../components/dialogs/SavedTakeDialog.tsx");
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const notes = [12, 60, 80, 96, 190, 365, 405].map((start, i) => ({
    start,
    end: start + 44,
    key: 60 + i,
    velocity: 56 + 2 * i,
  }));
  doc.setTrackNotes(1, 2, notes);
  const prior = doc.toBytes().slice();
  const cmd = { kind: "quantize", index: 4, mode: 1, range: 22, strength: 55 };
  const prev = doc.timingEdit(1, 2, cmd);
  doc.timingEdit(1, 2, cmd, prev.revision);
  const saved = doc.toBytes().slice();
  const check = doc.savedTake().replay;
  assert.deepEqual(check.toCurrent, {
    tried: 7,
    matches: [{ kind: "quantize", index: 4, mode: 1 }],
  });
  assert.deepEqual(
    check.toSaved.matches,
    [0, 1, 2].map((mode) => ({ kind: "quantize", index: 10, mode })),
  );
  assert.deepEqual(doc.compareBackup(1, 2, prior).replay, check);
  assert.equal(doc.compareBackup(1, 2, saved).replay, undefined);
  const html = renderToStaticMarkup(
    createElement(SavedTakeDialog, {
      doc,
      open: true,
      tempo: 120,
      filename: "TAKES.SON",
      onClose() {},
    }),
  );
  assert.match(html, /both directions/);
  assert.match(html, /Quantize 1\/16 · Musical II/);
  assert.match(html, /Quantize Off · Musical I, Musical II, Capture/);
  const changed = await openSonDocument(prior);
  t.after(() => changed.close());
  changed.setTrackNotes(
    1,
    2,
    notes.map((n, i) => (i ? n : { ...n, end: n.end - 1 })),
  );
  const comparison = doc.compareBackup(1, 2, changed.toBytes());
  assert.deepEqual(comparison.saved.attacks, doc.savedTake().saved.attacks);
  assert.deepEqual(comparison.replay.toCurrent.matches, []);
  assert.deepEqual(comparison.replay.toSaved.matches, []);
  assert.deepEqual(doc.toBytes(), saved);
});

test("Fix and velocity changes use the source template, and no command changes the live Undo slot", async (t) => {
  const doc = await song(t);
  const template = doc.userGrooves()[0];
  const prior = doc.toBytes().slice();
  const dynamic = { kind: "dynamic", index: 1, template };
  const first = doc.timingEdit(1, 5, dynamic);
  doc.timingEdit(1, 5, dynamic, first.revision);
  const view = doc.compareBackup(1, 5, prior);
  assert.equal(view.timing, "differentEvents");
  assert(view.velocityChanges > 0);
  const undo = doc.savedTake();
  assert.equal(undo.velocityChanges, view.velocityChanges);
  const bytesBefore = doc.toBytes().slice();
  const exported = doc.savedDynamicsCopy(undo.revision);
  assert.deepEqual(exported, doc.backupDynamicsCopy(1, 5, prior, view.revision));
  const restored = await openSonDocument(exported);
  t.after(() => restored.close());
  assert.equal(restored.compareBackup(1, 5, prior).timing, "same");
  assert.deepEqual(restored.savedTake().saved, undo.saved);
  assert.deepEqual(doc.toBytes(), bytesBefore);
  const { SavedTakeDialog } = require("../components/dialogs/SavedTakeDialog.tsx");
  const rendered = renderToStaticMarkup(createElement(SavedTakeDialog, {
    doc, tempo: 120, filename: "DYNAMIC.SON", onClose: assert.fail,
  }));
  assert.match(rendered, /Download timing and dynamics/);
  assert.match(rendered, /At least [0-9,]+ of [0-9,]+ note velocities differ/);
  assert.doesNotMatch(rendered, /Download timing copy/);
  assert.ok(
    view.replay.toCurrent.matches.some(
      (m) => m.kind === "dynamic" && m.index === 1,
    ),
  );
  const other = await openSonDocument(prior);
  t.after(() => other.close());
  other.setUserGroove(0, { ...template, dynamic: 0 });
  assert.deepEqual(
    doc.compareBackup(1, 5, other.toBytes()).replay.toCurrent.matches,
    [],
  );
  assert.throws(
    () => doc.backupTimingCopy(1, 5, prior, view.revision),
    /matching events/,
  );
  const q = { kind: "quantize", index: 4, mode: 1, range: 20, strength: 100 };
  doc.timingEdit(1, 5, q, doc.timingEdit(1, 5, q).revision);
  const fix = { kind: "fix" };
  doc.timingEdit(1, 5, fix, doc.timingEdit(1, 5, fix).revision);
  const bytes = doc.toBytes().slice();
  assert.ok(
    doc.savedTake().replay.toCurrent.matches.some((m) => m.kind === "fix"),
  );
  assert.deepEqual(doc.toBytes(), bytes);
});

test("Dynamic checks every possible attack velocity against original 3.21 chords", async () => {
  const { series } = require("../tools/oracle/dynamic-velocity321.cjs");
  assert.deepEqual(await series("", "test"), {
    count: 384,
    chords: 3072,
    probes: 390144,
    changes: 217944,
    none: 118784,
    one: 216086,
    several: 55274,
    distinct: 46607,
    hash: "dd0bdccd1d870b8805d897180055ac630486ec939521c61e828dec02d563823a",
  });
});

test("only a unique Dynamic input can be downloaded, with no other event, template or Undo changes", async (t) => {
  const doc = await song(t);
  const note = (start, velocity) => ({
    start,
    end: start + 5,
    key: 65,
    velocity,
  });
  doc.setTrackNotes(1, 1, [note(12, 127)]);
  doc.setTrackNotes(1, 5, [note(12, 39), note(32, 20)]);
  doc.insertEvent(1, 5, 11, 1, 64, 127, 2);
  const template = { ...doc.userGrooves()[0], dynamic: 1, range: 20 };
  const cmd = { kind: "dynamic", index: 2, template };
  const live = doc.toBytes().slice();
  const check = (command = cmd) => doc.timingEdit(1, 5, command);
  const copy = (command = cmd, revision = check(command).revision) =>
    doc.dynamicInputCopy(1, 5, command, revision);
  const preview = check();
  assert.deepEqual(preview.velocityInputs, [
    [32, 32],
    [20, 20],
  ]);
  const expected = Buffer.from(live);
  const start = expected.readUInt32BE(1024 + 37 * 4) + 44;
  const pos = expected[start] === 65 ? start : start + 6;
  assert.equal(expected[pos + 4] >> 1, 39);
  expected[pos + 4] = (32 << 1) | (expected[pos + 4] & 1);
  assert.deepEqual(Buffer.from(copy()), expected);
  assert.deepEqual(doc.toBytes(), live);
  const read = await openSonDocument(expected);
  t.after(() => read.close());
  assert.deepEqual(read.timingEdit(1, 5, cmd).after, preview.before);
  const zero = { ...cmd, template: { ...template, dynamic: 0 } };
  assert.throws(() => copy(zero), /no different velocities/);
  assert.throws(
    () => copy({ ...cmd, template: { ...template, dynamic: 15 } }),
    /no unique input/,
  );
  const self = { ...cmd, template: { ...template, track: 5 } };
  assert.equal(check(self).velocityInputs, undefined);
  assert.throws(() => copy(self), /separate/);
  assert.throws(() => copy({ kind: "fix" }), /Dynamic/);
  assert.throws(() => copy(cmd, "old"), /latest/);
  doc.setTrackNotes(1, 1, [note(12, 126)]);
  assert.throws(() => copy(cmd, preview.revision), /latest/);
  doc.setTrackNotes(1, 5, [note(12, 126)]);
  const full = { ...cmd, template: { ...template, dynamic: 15 } };
  assert.deepEqual(check(full).velocityInputs, [[1, 127]]);
  assert.throws(() => copy(full), /no unique input/);
});

test("Quantize Off offers distinct interpretations and a download with no live edits", async (t) => {
  const doc = await song(t);
  const q = { kind: "quantize", mode: 1, index: 4, range: 22, strength: 55 };
  const first = doc.timingEdit(1, 5, q);
  doc.timingEdit(1, 5, q, first.revision);
  const input = doc.toBytes().slice();
  const before = doc.savedTake();
  assert.ok(before);
  const cmd = { ...q, index: 10 };
  const p = doc.timingEdit(1, 5, cmd);
  const m = p.memory;
  assert.equal(m.back, undefined);
  assert.ok(m.stored.attacks > 0);
  assert.equal(m.gridReplay.index, 4);
  assert(m.gridReplay.matches.includes(1));
  assert.deepEqual(
    m.choices.map((c) => c.mode),
    [1, 3, 4, 5],
  );
  assert.equal(m.undoAttacks, 7);
  assert.equal(m.choices[0].matching, 7);
  assert.ok(m.choices[1].matching < 7);
  const html = renderToStaticMarkup(
    createElement(GrooveDesignDialog, {
      doc,
      open: true,
      song: doc.songData(),
      patternIndex: 1,
      selectedTrack: 5,
      initialTab: "quantize",
      initialIndex: 10,
      initialMode: 1,
      onDocumentMutated: assert.fail,
      onClose: assert.fail,
    }),
  );
  assert.match(html, /Linked notes/);
  assert.match(html, /Saved grid replay/);
  assert.match(html, /Exact replays/);
  assert.match(html, /7 match Undo/);
  assert.match(html, /Download preview as .SON/);
  const bytes = await timingPreviewCopy(doc, 1, 5, cmd, p.revision);
  const downloaded = await openSonDocument(bytes);
  t.after(() => downloaded.close());
  assert.deepEqual(downloaded.savedTake().current.attacks, p.after);
  assert.deepEqual(doc.toBytes(), input);
  assert.deepEqual(doc.savedTake(), before);
  await assert.rejects(timingPreviewCopy(doc, 1, 5, cmd, "outdated"));
  const group = doc.patternTiming(1, 5, "pattern", cmd);
  assert.deepEqual(group.memory, m);
  assert.deepEqual(doc.toBytes(), input);
});

test("Off and back uses all saved grid settings, including Capture, without guessing the producing mode", async (t) => {
  const doc = await song(t);
  const check = (d, mode) =>
    d.timingEdit(1, 5, {
      kind: "quantize",
      index: 10,
      mode,
      range: 0,
      strength: 0,
    });
  assert.equal(check(doc, 0).memory.gridReplay, undefined);
  const bytes = doc.toBytes().slice();
  for (const produced of [0, 1, 2, 3, 4, 5]) {
    const d = await openSonDocument(bytes);
    t.after(() => d.close());
    const cmd = {
      kind: "quantize",
      index: 4,
      mode: produced,
      range: 24,
      strength: 61,
    };
    d.timingEdit(1, 5, cmd, d.timingEdit(1, 5, cmd).revision);
    const original = Buffer.from(d.toBytes());
    const saved = check(d, 1).memory.gridReplay;
    const expected = [];
    for (const mode of [0, 1, 2, 3, 4, 5]) {
      const off = { ...cmd, index: 10, mode };
      const replay = await openSonDocument(original);
      try {
        const preview = check(replay, mode);
        assert.deepEqual(preview.memory.gridReplay, saved);
        replay.timingEdit(1, 5, off, preview.revision);
        const flags = d.songFlags();
        const next = {
          ...cmd,
          mode,
          range: flags.captureRange,
          strength: 100 - flags.captureWeak,
        };
        replay.timingEdit(1, 5, next, replay.timingEdit(1, 5, next).revision);
        const { block } = require("../tools/oracle/buffer321.cjs");
        if (
          block(Buffer.from(replay.toBytes()), 37).equals(block(original, 37))
        )
          expected.push(mode);
      } finally {
        replay.close();
      }
    }
    assert.deepEqual(saved, { index: 4, matches: expected });
    assert.deepEqual(Buffer.from(d.toBytes()), original);
  }
});

test("all four Groove Design panels render without triggering an edit", async (t) => {
  const doc = await song(t);
  const songData = doc.songData();
  const before = doc.toBytes().slice();
  for (const initialTab of ["quantize", "preset", "user", "adaptive"]) {
    const body = renderToStaticMarkup(
      createElement(GrooveDesignDialog, {
        doc,
        open: true,
        song: songData,
        patternIndex: 1,
        selectedTrack: 5,
        initialTab,
        onDocumentMutated: assert.fail,
        onClose: assert.fail,
      }),
    );
    assert.match(body, /P1 · T6/);
    assert.match(body, /Timing preview/);
    assert.match(body, /attacks changed/);
    if (initialTab === "adaptive") {
      assert.match(body, /Output grid for slot 8/);
      assert.match(body, /User 16/);
    }
  }
  assert.deepEqual(doc.toBytes(), before);
});

test("timing inspector explains file wraps and identifies releases and controllers", () => {
  const { GroovePreview } = require("../components/dialogs/GroovePreview.tsx");
  const preview = {
    revision: "abc",
    ppq: 192,
    before: [[-7680, 60, 2, 70]],
    after: [[1040888, 60, 2, 70]],
    changes: [
      [0, 9, 60, 2, -7680, 1040888, 70, 70],
      [1, 9, 60, 2, 20, 24, 0, 0],
      [2, 11, 64, 2, 24, 30, 42, 42],
    ],
  };
  const html = renderToStaticMarkup(
    createElement(GroovePreview, { preview, bpm: 112 }),
  );
  assert.match(html, /across the file boundary/);
  assert.match(html, /C3 off · Ch 3/);
  assert.match(html, /CC 64 · Ch 3/);
  assert.match(html, /Show tick 1040888/);
  assert.equal(timingChanges(preview), 1);
});
