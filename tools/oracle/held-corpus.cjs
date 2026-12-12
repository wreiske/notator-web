// Independently fold the finite MIDI stream up to a series of edit points.
// Check the seekable Rust projection on synthetic and private *.in.SON inputs.
const fs = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");

async function compare(dirs) {
  let files = 0,
    rows = 0,
    checks = 0,
    held = 0,
    carried = 0,
    stacks = 0;
  for (const dir of dirs)
    for (const file of fs
      .readdirSync(dir)
      .filter((f) => /\.in\.son$/i.test(f))
      .sort()) {
      const doc = await openSonDocument(fs.readFileSync(join(dir, file)));
      try {
        const song = doc.songData(),
          scale = song.fileTickScale;
        files++;
        let lanes = new Map();
        for (const [row, entry] of song.arrangement.entries()) {
          rows++;
          const tracks = doc.rowTracks(row);
          const ids = tracks.map((t) => t.chain * 2048 + t.slot);
          lanes = new Map(ids.map((id) => [id, lanes.get(id) ?? new Map()]));
          const indices = tracks.map(() => 0);
          const end = Math.round(entry.lengthTicks * scale);
          const times = new Set([
            0,
            1,
            Math.floor(end / 3),
            Math.floor(end / 2),
            end - 1,
            end,
          ]);
          for (const t of tracks) {
            const attack = t.events.find((e) => e.type === "note_on");
            if (attack) times.add(attack.tick * scale + 1);
          }
          for (const tick of [...times].sort((a, b) => a - b)) {
            if (tick < 0 || tick > end) continue;
            const expected = [];
            for (const [n, t] of tracks.entries()) {
              const keys = lanes.get(ids[n]);
              while (
                indices[n] < t.events.length &&
                t.events[indices[n]].tick * scale < tick
              ) {
                const i = indices[n]++,
                  e = t.events[i];
                if (e.type !== "note_on" && e.type !== "note_off") continue;
                const id = t.eventChannels[i] * 128 + e.note;
                const active = keys.get(id)?.[0] ?? 0;
                if (e.type === "note_on" && e.velocity)
                  keys.set(id, [active + 1, true]);
                else if (active > 1) keys.set(id, [active - 1, false]);
                else keys.delete(id);
              }
              for (const [id, [voices, device]] of keys) {
                expected.push([
                  t.chain,
                  t.slot,
                  id >> 7,
                  id & 127,
                  voices,
                  device,
                ]);
                if (!tick) carried++;
                if (voices > 1) stacks++;
              }
            }
            const actual = doc.heldBefore(row, 0, tick, 0);
            assert.deepEqual(
              actual.sort(),
              expected.sort(),
              `file ${files} row ${row} tick ${tick}`,
            );
            checks++;
            held += expected.length;
          }
          for (const [i, track] of tracks.entries())
            if (!track.continues) lanes.delete(ids[i]);
        }
      } finally {
        doc.close();
      }
    }
  assert.ok(checks);
  console.log({ files, rows, checks, held, carried, stacks });
}
compare(process.argv.slice(2)).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
