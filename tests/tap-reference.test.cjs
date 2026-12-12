const test = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const { cases } = require("../tools/oracle/tap321.cjs");
const { wire } = require("../tools/oracle/midi-reference.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");

const root = process.env.SON_321_TAP;
test(
  "3.21 tap interpreter at the same ST timer and playhead inputs",
  { skip: !root },
  async (t) => {
    let checks = 0,
      saved = 0,
      starts = 0;
    for (const scale of [1, 2])
      for (const [id, opt] of Object.entries(cases)) {
        const name = id + scale;
        await t.test(name, async (t) => {
          const dir = join(root, name);
          const doc = await openSonDocument(readFileSync(dir + ".SON"));
          const expected = await openSonDocument(
            readFileSync(join(dir, "result.SON")),
          );
          t.after(() => {
            doc.close();
            expected.close();
          });
          const commands = JSON.parse(
            readFileSync(join(dir, "taps.json"), "utf8"),
          );
          const source = wire(join(dir, "input.txt"));
          const reference = wire(join(dir, "midi.txt"));
          let playing = false,
            index = 0,
            bpm = doc.songData().tempo;
          const config = doc.tempoInterpreter();
          const positions = [];
          if (opt.record) {
            doc.recordStart("fresh", 1, 0, false, 0);
            doc.recordInPattern(false, 0, 1536, 0);
            doc.recordPunchIn(0);
          }
          for (const {
            bytes: [status, key, vel],
          } of source.messages) {
            if (
              !doc.acceptsTempoTap(0, status, key, vel) ||
              (opt.start && playing)
            )
              continue;
            const input = commands[index++];
            assert.ok(input, "No reference tap at " + index);
            assert.equal(input.playing, playing);
            const r = doc.tapTempo(
              input.hz200 * 5,
              input.fileTick / scale,
              playing,
            );
            checks++;
            if (key === 36 || key === 37) {
              doc.tapTempoReset();
              if (key === 36) playing = true;
              continue;
            }
            if (r.startPlayback) {
              assert.ok(!playing);
              playing = true;
              starts++;
            }
            if (r.bpm100 != null) bpm = r.bpm100 / 100;
            if (
              opt.record &&
              playing &&
              r.commandTick != null &&
              config.recordTempo
            ) {
              assert.ok(doc.recordTempo(r.commandTick, bpm));
            }
            if (opt.record && playing && key !== 38) {
              // Late taps move the clock before packing. Early taps retain
              // their receipt timestamp and change tempo at the next interrupt.
              const pos = Math.min(
                input.fileTick,
                (r.snappedTick ?? Infinity) * scale,
              );
              positions.push([pos, key, vel, status & 15]);
            }
          }
          assert.equal(index, commands.length, "hardware detector");
          assert.equal(playing, reference.transport.includes(250), "Start");
          assert.ok(
            Math.abs(bpm - expected.songData().tempo) < 0.001,
            "final tempo " + bpm + " vs " + expected.songData().tempo,
          );
          if (!opt.record) return;
          doc.recordPunchOut(1536);
          doc.recordCommit();
          const stored = await openSonDocument(doc.toBytes());
          t.after(() => stored.close());
          const events = (d) => d.eventSnapshot(1, 0).events;
          const tempos = (d) =>
            events(d)
              .filter((e) => e.status === 7)
              .map((e) => [e.fileTick, e.data1, e.commandValue]);
          assert.deepEqual(
            tempos(stored),
            tempos(expected),
            "recorded commands",
          );
          assert.deepEqual(
            positions,
            events(expected)
              .filter((e) => e.status === 9)
              .map((e) => [e.fileTick, e.data1, e.data2, e.channel]),
            "attack positions",
          );
          saved += tempos(stored).length;
        });
      }
    t.diagnostic(JSON.stringify({ checks, saved, starts }));
  },
);
