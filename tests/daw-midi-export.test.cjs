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
  openSonDocument,
  exportDawMidiWasm,
} = require("../lib/son-parser/wasm-adapter.ts");

function parseTracks(midiBytes) {
  const b = Buffer.from(midiBytes);
  assert.equal(b.toString("ascii", 0, 4), "MThd");
  assert.equal(b.readUInt16BE(8), 1);
  const ntrks = b.readUInt16BE(10);
  const ppqn = b.readUInt16BE(12);
  let p = 14;
  const tracks = [];
  for (let i = 0; i < ntrks; i++) {
    assert.equal(b.toString("ascii", p, p + 4), "MTrk");
    const len = b.readUInt32BE(p + 4);
    const data = b.subarray(p + 8, p + 8 + len);
    p += 8 + len;
    let q = 0;
    let name = "";
    while (q < data.length) {
      let byte;
      do {
        byte = data[q++];
      } while (byte & 0x80);
      const st = data[q++];
      if (st === 0xff) {
        const meta = data[q++];
        let mlen = 0;
        do {
          byte = data[q++];
          mlen = (mlen << 7) | (byte & 0x7f);
        } while (byte & 0x80);
        if (meta === 0x03 && !name) {
          name = data.subarray(q, q + mlen).toString("utf8");
        }
        q += mlen;
        if (meta === 0x2f) break;
      } else if (st === 0xf0) {
        let slen = 0;
        do {
          byte = data[q++];
          slen = (slen << 7) | (byte & 0x7f);
        } while (byte & 0x80);
        q += slen;
      } else {
        const hi = st & 0xf0;
        q += hi === 0xc0 || hi === 0xd0 ? 1 : 2;
      }
    }
    tracks.push({ name });
  }
  assert.equal(p, b.length);
  return { ppqn, tracks };
}

test("WASM exportDawMidi and exportDawMidiReport export clean DAW MIDI without mutating .SON", async (t) => {
  const bytes = readFileSync(
    join(__dirname, "../crates/son-parser/tests/fixtures/DEADNITE.SON"),
  );
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());

  const dawBytes = doc.exportDawMidi("DEADNITE");
  const report = doc.exportDawMidiReport("DEADNITE");
  assert.deepEqual(Buffer.from(report.bytes), Buffer.from(dawBytes));
  assert.equal(report.ppqn, 192);
  assert.equal(report.trackCount, 9);
  assert.equal(report.scopeUsed, "arrangement");
  assert.equal(report.markers, 22);
  assert.equal(report.hangingNotesFixed, 0);

  const parsed = parseTracks(dawBytes);
  assert.equal(parsed.tracks.length, 9);
  assert.equal(parsed.tracks[0].name, "DEADNITE");

  const drumTrack = report.tracks.find((tr) => tr.isDrum);
  assert.ok(drumTrack);
  assert.equal(drumTrack.channel, 9);
  assert.equal(drumTrack.instrument, "GM Drums");

  // Standalone WASM helper matches doc.exportDawMidi
  const standalone = await exportDawMidiWasm(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "DEADNITE");
  assert.deepEqual(Buffer.from(standalone), Buffer.from(dawBytes));

  // Explicit custom channelMap overrides apply cleanly without touching the source .SON
  const song = doc.songData();
  const mix = structuredClone(song.channelConfig);
  mix.programs[0] = 34;
  mix.volumes[0] = 88;
  const customReport = doc.exportDawMidiReport("DEADNITE", mix, [0], {
    layout: "channel",
    openLoopRepeats: 2,
  });
  const ch0 = customReport.tracks.find((tr) => tr.channel === 0);
  assert.equal(ch0.program, 34);
  assert.ok(ch0.controllers >= 1);
  assert.deepEqual(Buffer.from(doc.toBytes()), bytes);
});

test("WASM exportDawMidi exports ALEXA'S.SON at 384 PPQN with 9 consolidated tracks", async (t) => {
  const bytes = readFileSync(
    join(__dirname, "../crates/son-parser/tests/fixtures/ALEXA'S.SON"),
  );
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());

  const report = doc.exportDawMidiReport("ALEXA'S");
  assert.equal(report.ppqn, 384);
  assert.equal(report.trackCount, 9);
  assert.equal(report.markers, 18);
  assert.equal(report.noteCount, 9600);
  assert.deepEqual(Buffer.from(doc.toBytes()), bytes);
});
