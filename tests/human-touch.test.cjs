const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { cases, probe } = require("../tools/oracle/touch321.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const { setup } = require("./playback-fixture.cjs");
const { TouchOutputs } = require("../lib/midi/human-touch.ts");
const { eventLabel } = require("../lib/notator/event-list.ts");
const route = { id: "cv", port: 3, channel: 13, firstNote: 41 };

function bridge(t, doc) {
  const { engine, pump } = setup(t, [[]]);
  const seen = [];
  const converter = {
    id: "cv",
    name: "Gate",
    send(bytes, time) {
      if (time != null) seen.push([Math.round((time * 384) / 1000), ...bytes]);
    },
    clear() {},
  };
  engine.loadSong(
    doc.songData(),
    livePlaybackSource(() => doc),
  );
  engine.setMidiClockEnabled(!doc.songFlags().midiClockTxOff);
  engine.setMidiOutput(null, (p) => (p === 3 ? converter : null));
  return { engine, pump, seen };
}

test("mask bits drive independent latches and release once per tick", () => {
  const wire = [];
  const output = new TouchOutputs(route, {
    send: (b, t) => wire.push([t, ...b]),
  });
  output.start(true, 0);
  output.clock(1);
  output.write({ op: "pulse", mask: 5 }, 1);
  output.write({ op: "pulse", mask: 3 }, 1);
  output.flush();
  assert.deepEqual(wire, [
    [0, 157, 43, 127],
    [1, 157, 42, 127],
    [1, 157, 41, 127],
    [1, 141, 41, 0],
    [1, 141, 42, 0],
    [1, 141, 43, 0],
  ]);
  output.write({ op: "sync", enabled: false }, 200);
  output.clock(201);
  assert.equal(wire.length, 6);
  assert.equal(output.enabledAt(199, true), true);
  assert.equal(output.enabledAt(200, true), false);
});

test("the bridge requires a matching device, stops on hot unplug and never plays through the synth", async (t) => {
  const doc = await openSonDocument(await probe(cases[0]));
  t.after(() => doc.close());
  const { engine, pump, seen } = bridge(t, doc);
  assert.equal(engine.setTouchRoute({ ...route, id: "wrong" }), false);
  engine.setAllowSongSysEx(false);
  assert.equal(engine.setTouchRoute(route), false);
  engine.setAllowSongSysEx(true);
  assert.equal(engine.setTouchRoute({ ...route, firstNote: 126 }), false);
  assert.equal(engine.setTouchRoute(route), true);
  await engine.start();
  pump(0.18);
  assert.ok(seen.length > 8);
  let cleared = false;
  engine.setCallbacks({
    onTouchRoute: (r) => {
      cleared = r === null;
    },
  });
  engine.setMidiOutput(null, () => null);
  assert.equal(cleared, true);
  const before = seen.length;
  pump(0.5);
  engine.stop();
  assert.equal(before, seen.length);
});

for (const c of cases)
  test("P_USER 21–25 and clock timing · " + c.name, async (t) => {
    const data = await probe(c);
    const doc = await openSonDocument(data);
    t.after(() => doc.close());
    const events = doc.eventSnapshot(1, 0).events;
    assert.equal(
      eventLabel(events.find((e) => e.data1 === 22)),
      "Raise · 1 + 2",
    );
    assert.equal(
      eventLabel(events.find((e) => e.data1 === 24)),
      "Strobe 2 → 3",
    );
    const { engine, pump, seen } = bridge(t, doc);
    assert.equal(engine.setTouchRoute(route), true);
    await engine.start();
    for (let i = 0; i <= 60; i++) pump(i / 100);
    engine.stop();
    const first = seen.filter(([tick]) => tick < 190);
    assert.deepEqual(
      first.filter(([, st]) => st === 189).map((v) => v.slice(2)),
      [16, 17, 33, 32, 56, 57, 57, 56].map((v) => [16, v]),
    );
    assert.ok(
      first.some(([tick, s, n]) => tick === 64 && s === 157 && n === 42),
    );
    assert.ok(
      !first.some(([tick, s, n]) => tick === 80 && s === 157 && n === 42),
    );
    if (!process.env.SON_321_TOUCH) return;
    const base = process.env.SON_321_TOUCH;
    assert.deepEqual(
      Buffer.from(data),
      readFileSync(join(base, c.name + ".SON")),
    );
    const writes = JSON.parse(readFileSync(join(base, c.name, "touch.json")));
    const expected = [];
    let mask = 0;
    for (const [raw, op, value] of writes) {
      const tick = raw / c.scale;
      if (tick < 0 || tick >= 190 || op === "sync") continue;
      if (op === "strobe") {
        const hi = value & 56,
          lo = (value & 7) << 3;
        for (const v of [hi, hi + 1, lo + 1, lo])
          expected.push([tick, 189, 16, v]);
      } else
        for (let i = 0; i < 3; i++) {
          const bit = 1 << i;
          if (bit & value && !!(bit & mask) === (op === "lower")) {
            mask ^= bit;
            expected.push([
              tick,
              op === "lower" ? 141 : 157,
              41 + i,
              op === "lower" ? 0 : 127,
            ]);
          }
        }
    }
    assert.deepEqual(first, expected);
    t.diagnostic(expected.length + " bridge messages");
  });
