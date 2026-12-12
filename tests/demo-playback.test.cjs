const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
require("./register.cjs");
const oracle = require("../tools/oracle/midi-reference.cjs");
const golden = require("./midi321.json");

const { initSync } = require("../lib/son-parser-wasm/son_parser.js");
initSync({ module: readFileSync(join(__dirname, "../lib/son-parser-wasm/son_parser_bg.wasm")) });
const { openSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");

// Independent reference: integrate each tick at its stored tempo, then merge
// the complete Rust event stream without scheduler windows or row transitions.
function reference(doc, song) {
  const last = song.arrangement.at(-1);
  const end = last.tickPosition + last.lengthTicks;
  const ms = new Float64Array(end + 1);
  const tempos = new Map(song.tempoMap.map(change => [change.tick, change.bpm]));
  let bpm = song.tempo;
  for (let tick = 0; tick < end; tick++) {
    bpm = tempos.get(tick) ?? bpm;
    ms[tick + 1] = ms[tick] + 60_000 / (bpm * song.ticksPerBeat);
  }

  const events = song.arrangement.flatMap((row, rowIndex) =>
    doc.rowTracks(rowIndex).flatMap(track => track.events.map((event, i) => ({
      tick: row.tickPosition + event.tick,
      bytes: midiBytes(event, track.eventChannels[i]),
    }))));
  events.sort((a, b) => a.tick - b.tick);
  return { ms, end, events };
}

function midiBytes(event, channel) {
  switch (event.type) {
    case "note_on": return [0x90 + channel, event.note, event.velocity];
    case "note_off": return [(event.viaNoteOn ? 0x90 : 0x80) + channel, event.note, event.velocity ?? 0];
    case "control_change": return [0xb0 + channel, event.controller, event.value];
    case "program_change": return [0xc0 + channel, event.program];
    case "channel_pressure": return [0xd0 + channel, event.pressure];
    case "pitch_wheel": return [0xe0 + channel, event.value & 127, (event.value + 8192) >> 7];
    default: assert.fail(`Unexpected demo event: ${event.type}`);
  }
}

for (const [name, rowCount, attacks] of [
  ["DEADNITE", 22, 9437],
  ["ALEXA'S", 18, 9611], // simultaneous chains, upbeats, notes crossing rows
  ["SAVING02", 6, 3543], // 28 tempo changes, transposed drum tracks
  ["SAVINGRC", 4, 2542],
  ["DRUMMAP", 2, 94], // original-channel tracks, long gaps between attacks
]) {
  test(`${name} plays every arranged event in order under irregular timer delays`, async t => {
    const folder = name === "DEADNITE" ? "../crates/son-parser/tests/fixtures" : "../public/demos";
    const doc = await openSonDocument(readFileSync(join(__dirname, folder, `${name}.SON`)));
    const engine = new PlaybackEngine();
    t.after(() => {
      engine.destroy();
      doc.close();
    });
    const song = doc.songData();
    const { ms, end, events } = reference(doc, song);
    const synth = engine.getSynth();
    const preloaded = new Set();
    const drumKeys = new Set();
    const wallOrigin = 41750;
    let elapsed = 0;
    const audio = { get currentTime() { return 13 + elapsed / 1000; } };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(performance, "now", () => wallOrigin + elapsed);
    t.mock.method(synth, "init", () => {});
    t.mock.method(synth, "getAudioContext", () => audio);
    t.mock.method(synth, "preloadForSong", (_, drums = []) => drums.forEach(note => preloaded.add(note)));
    engine.loadSong(song, doc);
    assert.equal(engine.isUsingArrangement(), true);

    const rows = [], musical = [];
    const held = new Map();
    let eventIndex = 0, clockTick = 0, clickTick = 0, starts = 0;
    function checkTime(timestamp, tick) {
      const scheduled = timestamp - wallOrigin;
      const left = Math.floor(tick);
      const expected = tick === left ? ms[left] : ms[left] + (ms[left + 1] - ms[left]) * (tick - left);
      assert.ok(Math.abs(scheduled - expected) < 0.0001,
        `tick ${tick}: expected ${expected} ms, scheduled ${scheduled} ms`);
      assert.ok(!elapsed || scheduled > elapsed, `late scheduling at tick ${tick}`);
    }
    t.mock.method(synth, "playClick", (accent, when) => {
      checkTime(wallOrigin + (when - 13) * 1000, clickTick);
      assert.equal(accent, clickTick % song.ticksPerMeasure === 0);
      clickTick += song.ticksPerBeat;
    });
    let clickOff = false;
    engine.setMidiOutput({
      id: "test",
      clear() {
        assert.ok(!elapsed || elapsed >= ms[end], "panic cut off queued notes mid-song");
      },
      send(bytes, timestamp) {
        if (timestamp === undefined) {
          assert.ok(!elapsed || elapsed >= ms[end], "unexpected immediate MIDI during playback");
          return;
        }
        if (name === "DRUMMAP" && bytes[0] === 0x90 && bytes[1] === 55) {
          assert.deepEqual(bytes, [0x90, 55, clickOff ? 0 : 81]);
          checkTime(timestamp, clickTick);
          if (clickOff) clickTick += song.ticksPerBeat;
          clickOff = !clickOff;
          return;
        }
        const event = events[eventIndex++];
        assert.ok(event, "extra scheduled MIDI event");
        musical.push({ time: timestamp - wallOrigin, tick: event.tick, bytes });
        checkTime(timestamp, event.tick);
        assert.deepEqual(bytes, event.bytes, `event ${eventIndex} at tick ${event.tick}`);
        const [status, note] = bytes;
        const key = (status & 15) * 128 + note;
        if ((status >> 4) === 9 && bytes[2] > 0) {
          starts++;
          if (status === 0x99) drumKeys.add(note);
          held.set(key, 1);
        } else if ((status >> 4) === 8 || (status >> 4) === 9) {
          // Some rows begin with a release for a clipped earlier attack.
          held.delete(key);
        }
      },
    });
    engine.setMidiClockEnabled(true);
    engine.setMidiClockTransport({
      sendRealtime(status, timestamp) {
        if (status !== 0xf8) return;
        checkTime(timestamp, clockTick);
        clockTick += 8;
      },
    });
    engine.setCallbacks({
      onArrangementChange(index) {
        if (elapsed >= ms[end]) return; // automatic rewind
        const start = ms[song.arrangement[index].tickPosition];
        assert.ok(elapsed >= start - 0.0001 && elapsed <= start + 131, `row ${index} display drift`);
        rows.push(index);
      },
    });

    await engine.start();
    const delays = [20, 53, 119, 31, 105, 48, 72, 131];
    for (let i = 0; engine.getState() === "playing"; i++) {
      assert.ok(elapsed < ms[end] + 131, "engine ran past the final row");
      const delay = delays[i % delays.length];
      elapsed += delay;
      t.mock.timers.tick(delay);
    }
    assert.ok(elapsed >= ms[end], "engine stopped early");
    assert.equal(engine.getState(), "stopped");
    assert.deepEqual(rows, Array.from({ length: rowCount }, (_, i) => i));
    assert.equal(starts, attacks);
    assert.equal(clickOff, false);
    assert.deepEqual(oracle.fingerprint(musical), golden[name], "Notator 3.21 MIDI content");
    if (process.env.SON_321_MIDI) {
      const timing = oracle.timing(musical, oracle.capture(process.env.SON_321_MIDI, name));
      t.diagnostic(`${name} absolute time differences (ms) ${JSON.stringify(timing)}`);
      // This is a wire trace of a serial MIDI link. Also check the precise
      // scheduler deadline for every event against the integrated tempo map.
      assert.ok(timing.max < 50 && timing.p99 < 40);
      if (name === "ALEXA'S") assert.equal(timing.maxVsMidiClock, null);
      else assert.ok(timing.maxVsMidiClock !== null && timing.maxVsMidiClock < 20);
    }
    assert.equal(eventIndex, events.length);
    assert.equal(clockTick, end + (song.stopTick === end ? 8 : 0));
    assert.equal(clickTick, song.transport.playClick ? end : 0);
    assert.equal(held.size, 0, "notes left held before final panic");
    assert.deepEqual([...drumKeys].filter(note => !preloaded.has(note)), [], "missing drum preloads");
  });
}
