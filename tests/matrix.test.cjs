const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  cases,
  source,
  actual,
  digest,
} = require("../tools/oracle/matrix321.cjs");
const expected = require("./fixtures/matrix321.json");
const { EventListEditor } = require("../components/tracks/EventListEditor.tsx");
const g = require("../lib/notator/event-graphics.ts");

test("331 Atari Matrix and graphic gestures match every event byte", async () => {
  assert.equal(Object.keys(cases).length, 331);
  assert.equal(Object.values(cases).filter((p) => p.held).length, 36);
  assert.deepEqual(Object.keys(expected), Object.keys(cases));
  for (const [name, p] of Object.entries(cases)) {
    const bytes = await actual(p);
    assert.equal(digest(bytes), expected[name], name);
  }
});
test("1,807 pitch and zoom button presses reproduce 180 saved tracks", async () => {
  const probe = require("../tools/oracle/matrix-field321.cjs");
  const saves = require("./fixtures/matrix-field321.json");
  assert.equal(Object.keys(saves).length, 180);
  assert.deepEqual(Object.keys(saves), Object.keys(probe.cases));
  let presses = 0;
  for (const [name, [buttons, hash]] of Object.entries(saves)) {
    presses += buttons.length;
    assert.match(buttons, /^[lrLR]+$/);
    const bytes = await probe.actual(probe.cases[name], [...buttons]);
    assert.equal(digest(bytes), hash, name);
  }
  assert.equal(presses, 1807);
});

test("8,370 VELOC samples reproduce 248 original event streams, including releases", async () => {
  const velocity = require("../tools/oracle/matrix-velocity321.cjs");
  const saves = require("./fixtures/matrix-velocity321.json");
  assert.equal(Object.keys(saves).length, 248);
  assert.deepEqual(Object.keys(saves), Object.keys(velocity.cases));
  let count = 0;
  for (const [name, [inputs, hash]] of Object.entries(saves)) {
    for (const row of inputs) count += row[4];
    const bytes = await velocity.actual(velocity.cases[name], inputs);
    assert.equal(digest(bytes), hash, name);
  }
  assert.equal(count, 8370);
});

test("the event list and Matrix read the same three source notes with independent controls", async (t) => {
  for (const hi of [false, true]) {
    // The 144 default rows cover only 1,152 file ticks. The last note
    // starts at 780 in normal files and at 1,560 in high resolution.
    const shown = hi ? 2 : 3;
    const d = await openSonDocument(await source({ hi, cc: true }));
    t.after(() => d.close());
    const snapshot = d.eventSnapshot(1, 0);
    const ui = renderToStaticMarkup(
      createElement(EventListEditor, {
        initialMatrix: true,
        trackName: "Test",
        snapshot,
        signatures: [],
        cursor: 0,
        onReload() {},
        onApply() {},
        onClose() {},
      }),
    );
    assert.match(ui, /aria-label="Matrix editor"/);
    assert.match(ui, /aria-label="Zoom in"/);
    assert.match(ui, /aria-keyshortcuts="K"/);
    assert.match(ui, /aria-keyshortcuts="G"/);
    assert.equal((ui.match(/data-beam=/g) ?? []).length, 4);
    assert.equal((ui.match(/data-note=/g) ?? []).length, shown);
    assert.equal((ui.match(/data-gate=/g) ?? []).length, 3);
    assert.equal((ui.match(/data-resize=/g) ?? []).length, shown);
    assert(!ui.match(/NaN|Infinity/));
    assert.equal(snapshot.events.length, 7);
  }
});
test("at either file resolution, a pickup and changing meter keep precise boundaries in the vertical ruler", () => {
  const sigs = [
    { tick: 0, bar: 0, numerator: 4, denominator: 4, barTicks: 768 },
    { tick: 768, bar: 1, numerator: 7, denominator: 8, barTicks: 672 },
  ];
  for (const scale of [1, 2]) {
    assert.equal(g.barAt(sigs, scale, -1).start, -768 * scale);
    const lines = g.matrixLines(sigs, scale, -100, 1600 * scale, 48 * scale);
    assert.deepEqual(
      lines.filter((l) => l.label).map((l) => [l.tick, l.label]),
      [
        [0, "1"],
        [768 * scale, "2"],
        [1440 * scale, "3"],
      ],
    );
    assert.equal(
      lines.filter(
        (l) => l.beat && l.tick >= 768 * scale && l.tick < 1440 * scale,
      ).length,
      7,
    );
    assert.equal(g.barAt(sigs, scale, 1440 * scale - 1).bar, 2);
    assert.equal(g.matrixPoint(60, -1, 0, 0, 768, 1).fileTick, -1);
    assert.equal(
      g.matrixPoint(60, -1, 12, 0, 768, 48 * scale).fileTick,
      -48 * scale,
    );
    assert.equal(g.matrixPoint(66, 0, 490, 191, 768, 1).key, 127);
  }
});
test("vertical and horizontal gestures preserve the untouched fields and a velocity cannot turn into a release", () => {
  const src = {
    index: 0,
    fileTick: 1,
    key: 42,
    velocity: 17,
    channel: 12,
    length: 87,
  };
  assert.equal(g.matrixDrag(src, "time", 4, 8, 1).fileTick, 33);
  assert.deepEqual(g.matrixDrag(src, "pitch", -500, 8, 1), { ...src, key: 0 });
  assert.equal(g.matrixDrag(src, "velocity", 500, 8, 1).velocity, 1);
  assert.equal(g.matrixDrag(src, "velocity", -500, 8, 1).velocity, 127);
  assert.equal(g.matrixDrag(src, "length", -15, 8, 1).length, 0);
  assert.equal(g.matrixDrag(src, "length", 10, 8, 1).length, 167);
  const dots = [0, 48, 96].map((fileTick) => ({ key: 65, fileTick }));
  assert.deepEqual(
    g.paintNotes(dots, src).notes.map((n) => n.fileTick),
    [96],
  );
  assert.deepEqual(
    g.paintNotes(dots, src, undefined, true).notes.map((n) => n.fileTick),
    [96],
  );
  assert.deepEqual(
    g.paintNotes(dots.slice(0, 2), src, undefined, true).notes,
    [],
  );
});
test("one gesture can draw across a same-key release and survive a save, reopen and undo", async (t) => {
  const doc = await openSonDocument(await source({}));
  t.after(() => doc.close());
  const before = doc.eventSnapshot(1, 0);
  const edit = g.paintNotes(
    [
      { key: 64, fileTick: 205 },
      { key: 64, fileTick: 277 },
    ],
    { length: 72, velocity: 120, channel: 0 },
  );
  const index = doc.applyEventEdit(1, 0, before, edit);
  const after = doc.eventSnapshot(1, 0);
  assert.equal(after.events[index].fileTick, 277);
  assert.equal(after.events[index - 1].fileTick, 277);
  assert(!g.attack(after.events[index - 1]));
  assert.equal(after.events[index].partner, index + 1);
  assert.equal(g.matrixSource(after.events, index + 1).index, index);
  const reopened = await openSonDocument(doc.toBytes());
  t.after(() => reopened.close());
  assert.deepEqual(reopened.eventList(1, 0), after.events);
  doc.applyEventEdit(1, 0, after, { kind: "undo" });
  assert.deepEqual(doc.eventList(1, 0), before.events);
});

test("122 Atari key sequences stamp the same pitch, position and release after navigation", async () => {
  const keys = require("../tools/oracle/matrix-keys321.cjs");
  const expected = require("./fixtures/matrix-keys321.json");
  assert.equal(Object.keys(keys.cases).length, 122);
  assert.deepEqual(Object.keys(expected), Object.keys(keys.cases));
  for (const [key, p] of Object.entries(keys.cases))
    assert.equal(digest(await keys.actual(p)), expected[key], key);
});

for (const [name, count, description] of [
  ["drag", 240, "hit margins, gate tips and one- and two-button drags"],
  ["stamp", 96, "stamps across clicks, lifts, moves and resizes"],
  ["order", 80, "attack and release order at the insertion cursor"],
]) {
  test(`Atari Matrix • ${count} saves • ${description}`, async () => {
    const probe = require(`../tools/oracle/matrix-${name}321.cjs`);
    const hashes = require(`./fixtures/matrix-${name}321.json`);
    assert.equal(Object.keys(probe.cases).length, count);
    assert.deepEqual(Object.keys(hashes), Object.keys(probe.cases));
    for (const [key, p] of Object.entries(probe.cases))
      assert.equal(digest(await probe.actual(p)), hashes[key], key);
  });
}

test("Atari clicks use a quarter-step lead and the same origin as fine scrolling", () => {
  for (const origin of [-128, 0, 128]) {
    const lines = g.matrixLines([], 2, origin, 240, 96, origin);
    const snaps = lines.filter((line) => !line.beat || (line.tick === 0 && origin === 0));
    assert.deepEqual(snaps.map((line) => line.tick), [origin, origin + 96, origin + 192]);
    for (const delta of [8, 9, 10]) {
      const hit = g.matrixPoint(36, origin, 235, delta, 96, 96, true);
      assert.equal(hit.fileTick, origin + (delta < 9 ? 0 : 96));
    }
  }
});

test("timed Matrix strokes agree with the captured range at both resolutions", async () => {
  const mouse = require("../tools/oracle/mouse321.cjs");
  const references = require("./fixtures/mouse321.json");
  assert.deepEqual(Object.keys(mouse.cases), Object.keys(references));
  assert.equal(Object.keys(references).length, 665);
  let total = 0, first = 0, initial = 0;
  for (const [key, trail] of Object.entries(mouse.cases)) {
    const hashes = references[key];
    assert.equal(hashes.length, mouse.lags(trail, key).length, key);
    const match = hashes.indexOf(digest(await actual(trail)));
    // An alternate result is allowed only if this *same* input actually
    // produced it in 3.21. Deterministic trails have just one valid hash.
    assert.notEqual(match, -1, key);
    if (match === 0) first++;
    if (match < 3) initial++;
    total += hashes.length;
  }
  assert.equal(total, 1527);
  assert(first >= 651, first + " first-run matches");
  assert(initial >= 662, initial + " matches before the extended sweep");
});

test("the sampled pointer trail determines the saved bytes in all 1,527 independent replays", async () => {
  const mouse = require("../tools/oracle/mouse321.cjs");
  const { replay } = require("../tools/oracle/matrix-input321.cjs");
  const reference = require("./fixtures/matrix-input321.json");
  assert.deepEqual(Object.keys(reference), Object.keys(mouse.cases));
  let saves = 0, variants = 0, presses = 0;
  for (const [key, probe] of Object.entries(mouse.cases)) {
    let copies = 0;
    for (const [samples, hash, count] of reference[key]) {
      assert(Number.isSafeInteger(count) && count > 0);
      assert.equal(digest(await replay(probe, samples)), hash, key);
      copies += count;
      variants++;
      presses += count * samples.filter(([, , button]) => button === 2).length;
    }
    assert.equal(copies, mouse.lags(probe, key).length, key);
    saves += copies;
  }
  assert.deepEqual({ saves, variants, presses }, { saves: 1527, variants: 708, presses: 5904 });
});

test("Matrix right holds account for gate density and the page after a lift", async () => {
  const density = require("../tools/oracle/matrix-density321.cjs");
  const { inputEdit } = require("../tools/oracle/matrix-input321.cjs");
  const saved = require("./fixtures/matrix-density321.json");
  for (const [tag, total, samples, tolerance] of [
    ["cases", 176, 1982, 10],
    ["mixed", 144, 1011, 8],
    ["varied", 240, 1493, 12],
    ["via", 16, 88, 0],
    ["zooms", 192, 1173, 0],
    ["controls", 288, 2216, 5],
    ["scramble", 192, 1295, 5],
    ["lists", 224, 2077, 6],
    ["scroll", 288, 1840, 14],
    ["cursor", 240, 1866, 9],
    ["repeat", 320, 1885, 17],
  ]) {
    let misses = 0, inputs = 0;
    assert.equal(Object.keys(saved[tag]).length, total);
    assert.deepEqual(Object.keys(saved[tag]), Object.keys(density[tag]));
    for (const [name, [count, hash, row]] of Object.entries(saved[tag])) {
      const p = density[tag][name];
      const bytes = await density.source(p);
      const [x, y] = p.points[0];
      if (row !== undefined) {
        assert(tag === "repeat" || (tag === "varied" && density.via[name]));
        assert(Math.abs(row - y) <= 4);
      }
      const hit = { ...p, points: [[x, row ?? y]] };
      const trail = Array.from({ length: count }, () => [...hit.points[0], 2]);
      assert.equal(digest(await inputEdit(p, trail, bytes)), hash, name);
      if (digest(await density.simulate(hit, bytes)) !== hash) misses++;
      inputs += count;
    }
    assert.equal(inputs, samples);
    assert(misses <= tolerance, tag + " mismatched " + misses + " saves");
  }
});

test("the Matrix predicts release walks and both GEM scrollbar updates at each dispatch", async () => {
  const density = require("../tools/oracle/matrix-density321.cjs");
  const { inputEdit } = require("../tools/oracle/matrix-input321.cjs");
  const { matrixRedraw } = require("../lib/notator/matrix-redraw.ts");
  const layouts = require("./fixtures/matrix-density321.json");
  const saved = require("./fixtures/matrix-redraw321.json");
  let holds = 0,
    draws = 0,
    walks = 0,
    sameSize = 0,
    samePosition = 0;
  for (const [tag, entries] of Object.entries(saved)) {
    for (const [name, expected] of Object.entries(entries)) {
      const p = density[tag][name],
        [[x, y]] = p.points;
      // Each instrumented run has its own duration. Replay just the
      // input, never pass the search counts or GEM calls to the editor.
      const row = layouts[tag][name][2] ?? y;
      const trail = expected.map(() => [x, row, 2]);
      const actual = [];
      await inputEdit(p, trail, await density.source(p), (brush, cursor) => {
        const phase = !actual.length
          ? "first"
          : actual.length === 1 && p.control
            ? "second"
            : "repeat";
        const work = matrixRedraw(brush, cursor, p.control, phase);
        actual.push([
          work.gates,
          Number(work.resize) + 2 * Number(work.scroll),
        ]);
        walks += work.gates;
        if (!work.resize) sameSize++;
        if (!work.scroll) samePosition++;
      });
      assert.deepEqual(actual, expected, tag + " " + name);
      holds++;
      draws += actual.length;
    }
  }
  assert.deepEqual(
    { holds, draws, walks, sameSize, samePosition },
    { holds: 175, draws: 1403, walks: 47612, sameSize: 347, samePosition: 12 },
  );
});

test("all 17 Matrix heights place the divider and notes like the 3.21 screen and save", async () => {
  const m = require("../tools/oracle/matrix-height321.cjs");
  const records = require("./fixtures/matrix-height321.json");
  assert.deepEqual(Object.keys(records), Object.keys(m.cases));
  const heights = new Set();
  let requested = 0;
  for (const [key, p] of Object.entries(m.cases)) {
    const [line, hash, input] = records[key];
    const [top, bytes] = await m.actual(p, input);
    assert.equal(top, line, key);
    assert.equal(digest(bytes), hash, key);
    if (digest((await m.actual(p))[1]) === hash) requested++;
    heights.add(370 - top);
  }
  assert.deepEqual([...heights].sort((a, b) => a - b), Array.from({ length: 17 }, (_, i) => 16 * i));
  assert(requested >= 121, requested + " saves matched without the input trace");
});
