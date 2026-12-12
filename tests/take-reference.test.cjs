// The remote321 fixture comparison drives the decoder and Rust methods
// directly. Here we also feed the observed input to the live scheduler,
// including the real web recorder, lookahead, and audible clock.
const test = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const { wire } = require("../tools/oracle/midi-reference.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const { recordingBackend } = require("../lib/playback/recording.ts");
const { keyRemote } = require("../lib/midi/key-remote.ts");
const { setup } = require("./playback-fixture.cjs");

const root = process.env.SON_321_REMOTE;
test("3.21 MIDI input through the player", { skip: !root }, async (t) => {
  let saved = 0,
    max = 0,
    checked = 0;
  for (const scale of [1, 2])
    for (const kind of [
      "record",
      "previous",
      "next",
      "merge",
      "pedal",
      "pickup",
      "cycle",
      "punch",
      "original",
      "fixed",
      "layers",
    ]) {
      const name = kind + scale;
      await t.test(name, async (t) => {
        const dir = join(root, name);
        const doc = await openSonDocument(readFileSync(dir + ".SON"));
        const expected = await openSonDocument(
          readFileSync(join(dir, "result.SON")),
        );
        const input = wire(join(dir, "input.txt"));
        const out = wire(join(dir, "midi.txt"));
        const song = doc.songData();
        const flags = doc.songFlags();
        // One shared alignment. There is no per-message, per-row or
        // per-loop clock correction. Before the count-in the clock is idle.
        // The launch pulse can be late on a busy Atari (the second
        // interval is often half a pulse). Anchor on the eighth full interval.
        const zero =
          out.clocks[8] - ((song.transport.countInTicks + 64) / 384) * 1000;
        const { engine, pump } = setup(t, [[]]);
        t.after(() => {
          expected.close();
          doc.close();
        });
        let selected = 0;
        engine.setAtariTiming(true);
        engine.loadSong(
          song,
          livePlaybackSource(() => doc),
        );
        engine.setRecordingBackend(
          recordingBackend({
            doc: () => doc,
            song: () => doc.songData(),
            selected: () => selected,
            output: (p) => engine.liveMessage(p.bytes, p.port),
            refresh: () => engine.refreshSong(doc.songData()),
            error: assert.fail,
            notice() {},
          }),
        );
        const messages = [];
        engine.setMidiOutput({
          send(bytes, time = performance.now()) {
            if ([8, 9].includes(bytes[0] >> 4)) messages.push({ bytes, time });
          },
          clear() {},
        });
        let now = 0,
          step = 0;
        for (const { bytes: data, time } of input.messages) {
          const stamp = Math.max(0, time - zero);
          let until = stamp;
          // Deliberately deliver note messages after reception. The timestamp
          // stays fixed, as it would for a delayed Web MIDI callback.
          if ((data[0] & 15) !== 0 && data[0] < 0xb0) until += 14;
          while (now + 96 < until) {
            now += [28, 85, 53, 34][step++ % 4];
            pump(now / 1000);
          }
          now = Math.max(now, until);
          pump(now / 1000);
          let command;
          if (
            keyRemote(doc, flags, { data }, (action) => {
              command = action;
            })
          ) {
            switch (command) {
              case "Record":
                engine.setRecordMode("fresh");
                engine.setRecordArmed(true);
                await engine.start();
                break;
              case "Start":
                await engine.start();
                break;
              case "Stop":
                engine.stop();
                break;
              case "Next track":
                selected++;
                break;
              case "Previous track":
                selected--;
                break;
              case "Drop":
                engine.toggleDrop();
                break;
              case "Cycle":
                engine.setCycle(true);
                break;
              case "Punch":
                engine.setPunchActive(true);
                break;
              case undefined:
                break;
              default:
                assert.fail(command);
            }
          } else if (!engine.recordIncomingMidi(data, 0, stamp, true)) {
            for (const m of doc.thruProcessMidi(1, selected, 0, data).thru)
              engine.liveMessage(m.bytes, m.port);
          }
        }
        assert.equal(engine.getState(), "stopped");
        const compare = (m) => m[1] !== 70 && m[1] !== 71;
        const attacks = out.messages
          .map((m) => m.bytes)
          .filter((b) => [8, 9].includes(b[0] >> 4) && compare(b));
        assert.deepEqual(
          messages
            .sort((a, b) => a.time - b.time)
            .map((m) => m.bytes)
            .filter(compare),
          attacks,
        );
        checked += attacks.length;
        const events = (d) => d.eventSnapshot(1, selected).events;
        const a = events(expected),
          b = events(doc);
        const pairs = ({ status, data1, data2, channel }) => [
          status,
          data1,
          data2,
          channel,
        ];
        assert.deepEqual(b.map(pairs), a.map(pairs));
        for (const [i, e] of a.entries()) {
          const err = Math.abs(e.fileTick - b[i].fileTick);
          max = Math.max(max, err);
          assert.ok(
            err <= 5,
            `${name} event ${i} at ${b[i].fileTick}, expected ${e.fileTick}`,
          );
          saved++;
        }
      });
    }
  t.diagnostic(JSON.stringify({ saved, checked, max }));
});
