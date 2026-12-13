const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readMidi, verify } = require("../tools/oracle/ports.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");

async function deviceSong(t, hi) {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  if (hi) doc.setHiRes1536(true);
  const cfg = doc.rmgConfig();
  const bank = cfg.banks[0].templates;
  const set = (ch, status, ...bytes) => {
    bank[ch].status = status;
    bank[ch].body = Array.from({ length: 13 }, (_, i) => bytes[i] ?? 0);
  };
  set(0, 0xc0, 1);
  set(1, 0xb3, 13, 1);
  set(2, 0xf0, 127, 1);
  set(3, 0xd6, 1);
  set(4, 0xe7, 2, 1);
  set(5, 0x86, 69, 1);
  set(6, 0xc1, 1, 1); // malformed PC
  set(7, 0xf0, 1, 131); // invalid high data byte
  set(8, 0x92, 70, 1);
  set(9, 0xa1, 71, 1);
  doc.setRmgConfig(cfg);
  for (let i = 0; i < 6; i++) {
    doc.setTrackNotes(1, i, [
      { start: 32, end: 180, key: 61 + i, velocity: 84 },
    ]);
    const p = doc.songData().patterns[1].tracks[i].params;
    doc.setTrackParams(1, i, { ...p, port: i, channel: 2 });
    doc.applyEventEdit(1, i, doc.eventSnapshot(1, i), {
      kind: "insert",
      fileTick: 1,
      record: {
        kind: "command",
        subtype: 5,
        value: i === 0 ? 99 : 58,
        channel: i,
      },
    });
  }
  for (let i = 6; i <= 9; i++) {
    doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {
      kind: "insert",
      fileTick: i,
      record: {
        kind: "command",
        subtype: 5,
        value: i === 8 ? 0 : 76,
        channel: i,
      },
    });
  }
  doc.addMidiMixerEvent(1, 2, 18, { kind: "level", index: 3, level: 91 });
  return doc;
}

for (const hi of [false, true])
  test(`ordered per-port SMF retains RMG and six independent outputs at ${hi ? 384 : 192} PPQN`, async (t) => {
    const doc = await deviceSong(t, hi);
    const before = doc.toBytes();
    const { ports } = readMidi(doc.exportPortsMidi("Ports", 1));
    assert.deepEqual(
      ports.map((p) => p[0]),
      [
        [0xc0, 99],
        [0xb3, 11, 58],
        [0xf0, 125, 58, 0xf7],
        [0xd6, 58],
        [0xe7, 0, 58],
        [0x86, 67, 58],
      ].map((bytes) => ({ tick: 1, bytes })),
    );
    assert.deepEqual(ports[0].slice(1, 3), [
      { tick: 8, bytes: [0x92, 68, 0] },
      { tick: 9, bytes: [0xa1, 69, 76] },
    ]);
    for (const [i, events] of ports.entries()) {
      assert.equal(events.length, i ? 3 : 5);
      assert.deepEqual(events.at(-2), {
        tick: hi ? 64 : 32,
        bytes: [0x91, 61 + i, 84],
      });
    }
    assert.equal((await verify(doc)).ports, 6);
    assert.deepEqual(doc.toBytes(), before);
  });

test("studio export keeps a different mix, patch and destination on each port", async (t) => {
  const doc = await deviceSong(t, true);
  const before = doc.toBytes();
  const map = doc.songData().channelConfig;
  const pins = [];
  for (let p = 0; p < 6; p++) {
    // The RMG template sends a program to A1 only, even though the
    // containing track's channel is A2.
    const i = p * 16;
    assert.equal(map.programs[i], p === 0 ? 99 : 0);
    map.programs[i + 1] = 46 + p;
    map.volumes[i + 1] = 10 * p;
    map.channels[i + 1] = p + 2;
    pins.push(i + 1);
  }
  map.channels[19] = 8; // CC11 from the B4 template
  const { ports } = readMidi(doc.exportMidi("Independent", map, pins));
  for (const [p, events] of ports.entries()) {
    assert.deepEqual(
      events.slice(0, 2).map((e) => e.bytes),
      [
        [0xc2 + p, 46 + p],
        [0xb2 + p, 7, 10 * p],
      ],
    );
    assert.ok(
      events.some((e) => e.bytes[0] === 0x92 + p && e.bytes[1] === 61 + p),
    );
    assert.ok(
      events.some((e) => (e.bytes[0] & 15) === 2 + p && e.tick === 360),
    );
  }
  assert.deepEqual(ports[0][3].bytes, [0xc0, 99]);
  assert.deepEqual(ports[1][3].bytes, [0xb8, 11, 58]);
  assert.deepEqual(doc.toBytes(), before);
});

test("legacy 16-channel maps still apply to every port, including RMG", async (t) => {
  const doc = await deviceSong(t, true);
  const map = doc.songData().channelConfig;
  for (const values of Object.values(map)) values.length = 16;
  map.programs[1] = 46;
  map.volumes[1] = 0;
  map.channels[1] = 5;
  map.channels[3] = 4;
  const { ports } = readMidi(doc.exportMidi("Mapped", map, [0, 1]));
  for (let p = 0; p < 6; p++) {
    assert.deepEqual(
      ports[p].slice(0, 2).map((e) => e.bytes),
      [
        [0xc5, 46],
        [0xb5, 7, 0],
      ],
    );
    assert.ok(ports[p].some((e) => e.bytes[0] === 0x95));
  }
  assert.ok(!ports[0].some((e) => e.bytes[0] === 0xc0));
  assert.deepEqual(ports[1][3], { tick: 1, bytes: [0xb4, 11, 58] });
  assert.deepEqual(ports[2][3], { tick: 1, bytes: [0xf0, 125, 58, 0xf7] });
  const track = readMidi(doc.exportTrackMidi(1, 1, "Original part")).ports;
  assert.ok(track[1].some((e) => e.bytes[0] === 0xb3 && e.tick === 1));
  assert.equal(track[0].length, 0);
});
