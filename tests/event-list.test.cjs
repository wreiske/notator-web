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
const { EventListEditor } = require("../components/tracks/EventListEditor.tsx");
const { EventComposer } = require("../components/tracks/EventFields.tsx");
const {
  eventPosition,
  filterEvents,
  fileTickForBar,
  insertChoices,
} = require("../lib/notator/event-list.ts");
const { probe, variants } = require("../tools/oracle/event-probes.cjs");
const sigs = [
  { tick: 0, bar: 0, numerator: 4, denominator: 4, barTicks: 768 },
  { tick: 768, bar: 1, numerator: 3, denominator: 4, barTicks: 576 },
];

test("the position and insertion controls honor pickups, meter changes and odd 384 PPQN ticks", () => {
  assert.equal(eventPosition(-1, 2, sigs), "Pickup -1");
  assert.equal(eventPosition(1, 2, sigs), "1.1.1.2");
  assert.equal(eventPosition(1535, 2, sigs), "1.4.4.96");
  assert.equal(eventPosition(1536, 2, sigs), "2.1.1.1");
  assert.equal(fileTickForBar(3, 2, sigs), 2688);
  assert.equal(eventPosition(2689, 2, sigs), "3.1.1.2");
});

test("the event editor opens each anonymous Atari probe, preserves signed times and renders only valid controls", async () => {
  for (const variant of variants)
    for (const scale of [1, 2]) {
      const bytes = await probe(newSonDocument, scale, variant);
      const doc = await openSonDocument(bytes);
      try {
        const snapshot = doc.eventSnapshot(1, 0);
        assert.equal(snapshot.fileTickScale, scale);
        assert.deepEqual(doc.eventList(1, 0), snapshot.events);
        const html = renderToStaticMarkup(
          createElement(EventListEditor, {
            snapshot,
            trackName: "<Arp>",
            cursor: 0,
            signatures: sigs,
          }),
        );
        assert.match(html, /&lt;Arp&gt;/);
        assert.match(html, new RegExp(192 * scale + " ticks per quarter"));
        assert.match(html, /Undo \/ Redo/);
        const { events } = snapshot;
        if (variant === "notes") {
          assert.match(html, /Pickup -/);
          assert.match(html, /length in file ticks/);
          assert.equal(events.length, 6);
          assert.equal(events[0].fileTick, 1 - 48 * scale);
          assert.deepEqual(
            events.map((e) => e.partner),
            [1, 0, 3, 2, 5, 4],
          );
          const drums = [];
          drums[67] = "Kick";
          assert.equal(
            filterEvents(events, "Notes", "kick", 3, scale, sigs, drums).length,
            2,
          );
          assert.equal(
            filterEvents(events, "Notes", "kick", 7, scale, sigs, drums).length,
            0,
          );
        } else if (variant === "commands") {
          assert.match(html, /114\.5678/);
          assert.match(html, /step="0.0001"/);
          assert.match(html, /value="250" selected="".*Start/);
          assert.equal(events[9].channel, 8);
          assert.equal(events[9].commandValue, 250);
          assert.equal(
            filterEvents(events, "Commands", "continue", -1, scale, sigs)[0]
              .commandValue,
            251,
          );
          assert.equal(doc.patternTempoMap(1)[1].tick, 1 / scale);
          assert.equal(doc.patternTempoMap(1)[1].bpm, 114.5678);
        } else if (variant === "midi") {
          assert.match(html, /value="-1357"/);
          assert.equal(
            filterEvents(events, "Pressure / Bend", "pitch", -1, scale, sigs)
              .length,
            2,
          );
        } else {
          assert.match(html, /Café/);
          assert.equal(
            filterEvents(events, "Score", "café", -1, scale, sigs).length,
            2,
          );
        }
        assert.deepEqual(doc.toBytes(), bytes);
      } finally {
        doc.close();
      }
    }
});

test("every composer preset inserts and swaps through the current source undo slot", async () => {
  const html = renderToStaticMarkup(
    createElement(EventComposer, { scale: 2, at: 2689, signatures: sigs }),
  );
  assert.match(html, /3\.1\.1\.2/);
  assert.match(html, /Switch MIDI Clock/);
  assert.match(html, /MIDI transport/);
  const doc = await newSonDocument();
  try {
    doc.setHiRes1536(true);
    const snapshot = () => doc.eventSnapshot(5, 9);
    for (const { record, label } of insertChoices(2, 768)) {
      const initial = snapshot();
      if (record.kind === "symbol" && record.symbol.text === "")
        record.symbol.text = "Intro";
      doc.applyEventEdit(5, 9, initial, {
        kind: "insert",
        fileTick: 3,
        record,
      });
      const after = snapshot();
      assert.equal(after.events[0].fileTick, 3, label);
      assert.ok(after.canUndo, label);
      doc.applyEventEdit(5, 9, after, { kind: "undo" });
      assert.equal(snapshot().events.length, 0, label);
    }
  } finally {
    doc.close();
  }
});

test("a stale or invalid list edit never changes bytes or takes over Undo", async () => {
  const doc = await newSonDocument();
  try {
    const original = doc.eventSnapshot(1, 1);
    doc.applyEventEdit(1, 1, original, {
      kind: "insert",
      fileTick: -5,
      record: { kind: "midi", status: 11, channel: 6, data1: 10, data2: 41 },
    });
    const after = doc.eventSnapshot(1, 1);
    const saved = doc.toBytes();
    assert.throws(
      () =>
        doc.applyEventEdit(1, 1, original, { kind: "delete", indices: [0] }),
      /changed/,
    );
    assert.throws(
      () =>
        doc.applyEventEdit(1, 1, after, {
          kind: "shift",
          indices: [0],
          delta: -8000,
          copy: false,
        }),
      /outside/,
    );
    assert.deepEqual(doc.toBytes(), saved);
    doc.applyEventEdit(1, 1, after, { kind: "undo" });
    assert.equal(doc.eventSnapshot(1, 1).events.length, 0);
  } finally {
    doc.close();
  }
});
