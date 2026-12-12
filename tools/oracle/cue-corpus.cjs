// Check the player’s Catch and Cue coordinates independently against the
// finite Rust arrangement output. Supply local folders of *.in.SON files.
const fs = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { openSonDocument } = require("./midi-corpus.cjs");
const {
  eventTimeline,
  eventChain,
  eventQueues,
  followEvent,
  eventSourceTick,
  eventCueTick,
} = require("../../lib/notator/event-playback.ts");

async function compare(dirs) {
  const count = {
    files: 0,
    rows: 0,
    parts: 0,
    attacks: 0,
    looping: 0,
    repeated: 0,
    pickups: 0,
    secondary: 0,
    delay: 0,
    ghost: 0,
    high: 0,
    recovered: 0,
  };
  for (const dir of dirs)
    for (const name of fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".in.SON"))
      .sort()) {
      const doc = await openSonDocument(fs.readFileSync(join(dir, name)));
      try {
        const s = doc.songData(),
          cache = new Map();
        count.files++;
        for (const [i, row] of s.arrangement.entries()) {
          count.rows++;
          for (const pt of doc.rowTracks(i)) {
            const hits = pt.events.filter(
              (e) => e.type === "note_on" && e.velocity,
            );
            if (!hits.length) continue;
            const part = row.chains.find((c) => c.chain === pt.chain);
            const upper = pt.indexInPattern >= 16;
            const pattern = part.pattern + Number(upper);
            const track = s.patterns[pattern].tracks.find(
              (t) => t.slot === pt.slot,
            );
            assert(track);
            if (track.recovered) {
              count.recovered += hits.length;
              continue;
            }
            const id = pt.slot * 4 + pt.chain;
            if (!cache.has(id)) {
              // indexInPattern is compact. Always use the physical slot when opening E.
              const snap = doc.eventSnapshot(pattern, track.trackIndex);
              const timeline = eventChain(
                eventTimeline(
                  { ...s, activePatternIndex: part.pattern },
                  { ...track, trackIndex: track.trackIndex + (upper ? 16 : 0) },
                  snap,
                  true,
                  row.tickPosition,
                  (j) => s.arrangement[j].lengthTicks,
                ),
                pt.chain,
              );
              const attacks = snap.events.filter(
                (e) => e.status === 9 && e.data2 > 0,
              );
              const queue = eventQueues(attacks, snap);
              const positions = [queue.initial, queue.repeated].map(
                (rows) => new Map(rows.map((p) => [p.tick, p.row])),
              );
              cache.set(id, { timeline, queue, positions });
            }
            const { timeline, queue, positions } = cache.get(id);
            count.parts++;
            for (const e of hits) {
              const tick = e.tick + row.tickPosition;
              const source = eventSourceTick(timeline, tick);
              const repeated =
                timeline.loop > 0 &&
                (e.tick + part.offsetTicks) * timeline.scale -
                  track.params.delay >=
                  timeline.edge;
              const expected = positions[+repeated].get(source);
              assert(
                expected != null,
                `${name}, row ${i}, slot ${pt.slot}, chain ${pt.chain}, tick ${tick}`,
              );
              assert.equal(followEvent(timeline, tick, queue), expected);
              assert.equal(eventCueTick(timeline, tick, source), tick);
              count.attacks++;
              if (timeline.loop) count.looping++;
              if (repeated) count.repeated++;
              if (source < 0) count.pickups++;
              if (track.params.ghostOf) count.ghost++;
              if (timeline.scale > 1) count.high++;
              if (track.params.delay) count.delay++;
              if (part.pattern !== row.patternIndex) count.secondary++;
            }
          }
        }
      } finally {
        doc.close();
      }
    }
  assert(count.files && count.attacks);
  return count;
}
if (require.main === module) compare(process.argv.slice(2)).then(console.log);
module.exports = { compare };
