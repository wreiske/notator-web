// Parse the exported SMF independently and compare it with the same
// performance on six virtual MIDI outputs. No host devices or sound card.
const { strict: assert } = require("node:assert");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { openSonDocument, playback, sequence } = require("./midi-corpus.cjs");

function readMidi(bytes) {
  const b = Buffer.from(bytes);
  const ports = Array.from({ length: 6 }, () => []);
  const conductor = [];
  if (!bytes.length) return { ports, conductor };
  assert.equal(b.toString("ascii", 0, 4), "MThd");
  assert.equal(b.readUInt32BE(4), 6);
  assert.equal(b.readUInt16BE(8), 1);
  const ppqn = b.readUInt16BE(12);
  let p = 14;
  const get = () => b.readUInt8(p++);
  function vlq() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const v = get();
      value = value * 128 + (v & 127);
      if (v < 128) return value;
    }
    throw Error("Invalid SMF delta or size");
  }
  for (let i = 0; i < b.readUInt16BE(10); i++) {
    assert.equal(b.toString("ascii", p, p + 4), "MTrk");
    const end = p + 8 + b.readUInt32BE(p + 4);
    p += 8;
    let tick = 0,
      port = 0,
      eot = false;
    while (p < end) {
      tick += vlq();
      const s = get();
      if (s === 255) {
        const meta = get(),
          n = vlq();
        if (meta === 33) {
          assert.equal(n, 1);
          port = b.readUInt8(p);
          assert.ok(port < 6);
        }
        if (meta === 81) {
          assert.equal(i, 0);
          assert.equal(n, 3);
          conductor.push({ tick, us: b.readUIntBE(p, 3) });
        }
        if (meta === 47) {
          assert.equal(n, 0);
          assert.equal(p, end);
          eot = true;
        }
        p += n;
        continue;
      }
      assert.ok(i > 0 && s >= 128 && s <= 240);
      const n = s === 240 ? vlq() : (s & 224) === 192 ? 1 : 2;
      const bytes = [s, ...b.subarray(p, p + n)];
      if (s === 240) assert.equal(bytes.at(-1), 247);
      p += n;
      ports[port].push({ tick, bytes });
    }
    assert.equal(p, end);
    assert.ok(eot);
  }
  assert.equal(p, b.length);
  return { ports, conductor, ppqn };
}

async function verify(doc) {
  const song = doc.songData();
  const { start, end } = sequence(song, doc);
  const pattern =
    song.arrangeMode && song.arrangement.length ? 0 : song.activePatternIndex;
  const scale = song.fileTickScale || 1;
  const pickup = pattern ? 0 : Math.max(0, -start * scale);
  const { ports, conductor, ppqn } = readMidi(
    doc.exportPortsMidi("Check", pattern),
  );
  if (ppqn !== undefined) {
    assert.equal(ppqn, 192 * scale);
    const tempo = pattern ? doc.patternTempoMap(pattern) : song.tempoMap;
    assert.deepEqual(
      conductor,
      tempo.map((c) => ({
        tick: Math.max(0, c.fileTick + pickup),
        us: Math.round(60000000 / c.bpm),
      })),
    );
  }
  const output = Array.from({ length: 6 }, () => []);
  // Exclude the metronome, transport and proprietary pitch-wheel mixer.
  // These are not part of the musical SMF.
  song.transport = {
    ...song.transport,
    cycle: false,
    playClick: false,
    midiClick: false,
  };
  let clock;
  await playback(doc, song, start, end, null, (engine) => {
    engine.setEndingMode("finite");
    engine.setMidiClockEnabled(false);
    engine.devices.mixer = () => {};
    const sink = output.map((list, port) => ({
      id: String(port),
      clear() {},
      send(bytes, time) {
        if (time === undefined || bytes[0] > 240) return;
        clock = engine.clock;
        list.push({ time, bytes });
      },
    }));
    engine.setMidiOutput(sink[0], (p) => sink[p]);
  });
  const report = { messages: 0, dumps: 0, ports: 0 };
  for (const [port, lane] of output.entries()) {
    lane.sort((a, b) => a.time - b.time);
    for (const [i, m] of lane.entries()) {
      const t = Math.round(
        clock.tick(m.time / 1000 + clock.seconds(start)) * scale + pickup,
      );
      const e = ports[port][i];
      if (
        !e ||
        t !== e.tick ||
        m.bytes.length !== e.bytes.length ||
        m.bytes.some((v, k) => v !== e.bytes[k])
      )
        throw Error(
          `port ${port} event ${i} tick ${t} (SMF ${e?.tick ?? "missing"})`,
        );
      report.messages++;
      if (m.bytes[0] === 240) report.dumps++;
    }
    assert.equal(
      lane.length,
      ports[port].length,
      "scheduled and exported event counts for port " + port,
    );
    if (lane.length) report.ports++;
  }
  return report;
}
async function main() {
  const [dir, ...ids] = process.argv.slice(2);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json")));
  const total = { songs: 0, messages: 0, dumps: 0, multiport: 0 };
  for (const id of ids.length ? ids : Object.keys(manifest).sort()) {
    assert.match(id, /^\d{3}$/);
    const src = readFileSync(join(dir, id + ".in.SON"));
    assert.equal(createHash("sha256").update(src).digest("hex"), manifest[id]);
    const doc = await openSonDocument(src);
    try {
      const r = await verify(doc);
      total.songs++;
      total.messages += r.messages;
      total.dumps += r.dumps;
      total.multiport += Number(r.ports > 1);
      assert.ok(src.equals(doc.toBytes()), "changed .SON");
    } catch (e) {
      console.error(id, e.message);
      process.exitCode = 1;
    } finally {
      doc.close();
    }
  }
  console.log(total);
}
module.exports = { readMidi, verify };
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
