const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");

// Initialize the actual production WASM locally before the adapter's first
// dynamic import, so no browser, development server or MIDI device is needed.
const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
initSync({ module: readFileSync(join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm")) });
const { newSonDocument, openSonDocument } = require("../lib/son-parser/wasm-adapter.ts");

test("DEADNITE exports the applied GM map without changing the original song", async t => {
  const file = join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON");
  const bytes = readFileSync(file);
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());
  const song = doc.songData();
  for (const pattern of song.patterns) {
    for (const track of pattern.tracks) {
      assert.equal(track.playedChannels.length, track.played.length);
      assert.equal(track.leadInChannels.length, track.leadIn.length);
    }
  }
  const original = doc.exportMidi("DEADNITE");
  assert.deepEqual(doc.exportMidi("DEADNITE", song.channelConfig, []), original);
  const mix = structuredClone(song.channelConfig);
  mix.volumes[0] = 0;
  mix.pans[0] = 0;
  const mixerOnly = Buffer.from(doc.exportMidi("DEADNITE", mix, []));
  assert.ok(mixerOnly.includes(Buffer.from([0, 0xb0, 7, 0, 0, 0xb0, 10, 0])));
  assert.ok(mixerOnly.includes(Buffer.from([0, 0xc8, 8]))); // No patch override.
  mix.channels[8] = 9; // HR-16 to GM percussion.
  mix.volumes[8] = 90;
  mix.programs[0] = 34;
  const mapped = Buffer.from(doc.exportMidi("DEADNITE", mix, [0, 8]));
  const tracks = [];
  for (let i = 14; i < mapped.length;) {
    assert.equal(mapped.toString("ascii", i, i + 4), "MTrk");
    const size = mapped.readUInt32BE(i + 4);
    const data = mapped.subarray(i + 8, i + 8 + size);
    const endName = 4 + data[3];
    tracks.push({ name: data.toString("ascii", 4, endName), events: data.subarray(endName) });
    i += 8 + size;
  }
  const first = name => tracks.find(track => track.name === name)?.events;
  assert.equal(tracks[1].name, "GM setup");
  assert.ok(tracks[1].events.includes(Buffer.from([0, 0xc0, 34])));
  assert.ok(tracks[1].events.includes(Buffer.from([0, 0xb9, 7, 90])));
  assert.equal(first("HR-16 08"), undefined); // Suppress the kit's non-GM program change.
  assert.deepEqual([...first("U-20  02").subarray(0, 3)], [0, 0xca, 2]); // Unpinned.
  assert.deepEqual([...first("kick").subarray(0, 5)], [0x86, 0, 0x99, 36, 121]);
  assert.ok(first("kick").includes(Buffer.from([0x89, 36, 64])));
  assert.deepEqual(doc.exportMidi("DEADNITE"), original);
  assert.deepEqual(Buffer.from(doc.toBytes()), bytes);
});

test("locating past the intro restores the demo's ordered program and volume changes", async t => {
  const data = readFileSync(join(__dirname, "../public/demos/ALEXA'S.SON"));
  const doc = await openSonDocument(data);
  t.after(() => doc.close());
  const { messages, programs, volumes } = doc.locateChase(768, true, 1);
  assert.equal(messages.length, 15);
  assert.deepEqual(messages[0].bytes, [0xb9, 7, 113]);
  assert.deepEqual(messages.at(-1).bytes, [0xb0, 7, 70]);
  assert.equal(programs[0], 90);
  assert.equal(volumes[9], 113);
  assert.deepEqual(doc.locateChase(768, true, 1, true).messages, []);
  assert.deepEqual(Buffer.from(doc.toBytes()), data);
});

test("live MIDI and recording expose iterable outputs and committed events", async t => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.createTrack(1, 0);
  const on = [0x90, 60, 96];
  const off = [0x80, 60, 0];
  doc.setInputHandling({ ...doc.inputHandling(), sysexThru: false, thruModeByte: 0 });
  assert.deepEqual(doc.thruProcessMidi(1, 0, 0, on).thru, []);
  doc.setInputHandling({ ...doc.inputHandling(), sysexThru: true, thruModeByte: 255 });
  const live = doc.thruProcessMidi(1, 0, 0, on);
  assert.deepEqual(live.thru, [{ port: 0, bytes: on }]);
  doc.recordStart("overdub", 1, 0);
  assert.deepEqual(doc.recordIngestMidi(0, 48, on), live);
  doc.recordIngestMidi(0, 144, off);
  assert.deepEqual(doc.recordCommit(), { committedSlot: 32, eventsWritten: 2, undoSaved: true });
  assert.deepEqual(doc.patternTracks(1)[0].events.map(e => e.tick), [48, 144]);
});

test("MIDI input filters match the seven message groups and pair note-on with note-off", async t => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const input = doc.inputHandling();
  const messages = [
    [0x90, 60, 96], [0xa0, 60, 12], [0xb0, 7, 100], [0xc0, 3],
    [0xd0, 32], [0xe0, 0, 64], [0xf0, 0x41, 0x10, 0xf7],
  ];
  for (const [index] of messages.entries()) {
    input.ports[0].filterMask = 1 << (index + 1);
    assert.ok(doc.setInputHandling(input));
    for (const [i, bytes] of messages.entries()) {
      assert.equal(doc.thruProcessMidi(1, 0, 0, bytes).recordable, i !== index);
    }
    assert.equal(doc.thruProcessMidi(1, 0, 0, [0x80, 60, 0]).recordable, index !== 0);
  }
});

test("step input cursor follows key-up and rests in view ticks at both file resolutions", async t => {
  for (const highResolution of [false, true]) {
    const doc = await newSonDocument();
    t.after(() => doc.close());
    if (highResolution) doc.setHiRes1536(true);
    const state = doc.stepInputConfigure(true, 192, 85, 768);
    assert.equal(state.cursorTick, 768);
    assert.equal(state.stepTicks, 192);
    assert.equal(doc.stepInputMidi(1, 0, 0x90, 60, 96), 768);
    assert.equal(doc.stepInputMidi(1, 0, 0x80, 60, 0), 960);
    assert.equal(doc.stepInputInsertRest(), 1152);
    assert.equal(doc.stepInputState().cursorTick, 1152);
    assert.equal(doc.stepInputMidi(1, 0, 0x90, 62, 96), 1152);
    assert.deepEqual(doc.patternTracks(1)[0].events.map(e => e.tick), [768, 931, 1152, 1315]);
  }
});

test("ST and both Unitor inputs use their own recording and Thru filters", async t => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  doc.createTrack(1, 0);
  const input = doc.inputHandling();
  input.ports[0].filterMask = 2; // notes
  input.ports[1].filterMask = 8; // controller
  input.ports[2].filterMask = 16; // program
  assert.ok(doc.setInputHandling({ ...input, sysexThru: true, thruModeByte: 255 }));
  const messages = [[0x90, 65, 96], [0xb0, 7, 95], [0xc0, 17]];
  doc.recordStart("overdub", 1, 0);
  for (let port = 0; port < 3; port++) {
    for (const [i, bytes] of messages.entries()) {
      const expected = port !== i;
      const result = doc.thruProcessMidi(1, 0, port, bytes);
      assert.equal(result.recordable, expected);
      assert.equal(result.thru.length, Number(expected));
      const actual = doc.recordIngestMidi(port, 12 * port + i, bytes);
      assert.deepEqual(actual, result);
    }
    doc.recordIngestMidi(port, 12 * port + 6, [0x80,65,0]);
  }
  assert.equal(doc.recordCommit().eventsWritten, 8);
});

test("a .PRT draft exports without applying, imports with Undo, and rejects bad data atomically", async t => {
  const doc = await newSonDocument();
  t.after(() => doc.close());
  const initial = doc.toBytes();
  const layout = doc.printPageLayout();
  assert.equal(layout.printerType, null);
  assert.throws(() => doc.savePrt(), /empty/);
  const label = "HP DeskJet 300 DPI ".padEnd(59, "A") + "ü";
  const prt = doc.savePrt({ ...layout, printerType: "single", printerAdaptationName: label });
  assert.equal(prt.length, 464);
  assert.deepEqual(doc.toBytes(), initial);
  doc.loadPrt(prt);
  assert.equal(doc.printPageLayout().printerAdaptationName, label);
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  assert.deepEqual(copy.savePrt(), prt);
  const next = doc.savePrt({ ...layout, printerType: "laser", printerAdaptationName: "Alternate" });
  doc.loadPrt(next);
  assert.equal(doc.printPageLayout().printerType, "laser");
  const before = doc.toBytes();
  assert.throws(() => doc.loadPrt(prt.slice(1)), /464 byte/);
  assert.deepEqual(doc.toBytes(), before);
  assert.equal(doc.undoTrack(), 6);
  assert.deepEqual(doc.savePrt(), prt);
});
