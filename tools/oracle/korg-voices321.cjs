// Original M1 edit buffers and a song with synthetic memory contents.
// Only for the file-backed MIDI adapter. Never send these to hardware.
const assert = require("node:assert/strict");
const { checkBank } = require("./bank-playback321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { song } = require("./launch321.cjs");
const { m1Audition, m1Libraries } = require("../../lib/midi/korg-m1.ts");
function pack(id, prefix, data) {
  const p = [240, 66, 48, 25, id, ...prefix];
  for (let i = 0; i < data.length; i += 7) {
    const group = data.subarray(i, i + 7);
    p.push(
      group.reduce((mask, v, j) => mask | ((v >> 7) << j), 0),
      ...group.map((v) => v & 127),
    );
  }
  return p.concat(247);
}
function program(n) {
  const d = Buffer.alloc(143);
  d.write("Wave " + n);
  const dual = n < 50;
  d.set(
    [
      +dual,
      +(n % 7 === 0),
      n,
      (n % 3) - 1,
      dual ? n + 50 : 0,
      1 - (n % 3),
      (n % 25) - 12,
      ((7 * n) % 101) - 50,
      n % 36,
    ],
    10,
  );
  d[32] = (n % 25) - 12;
  for (const offset of [0, 40]) {
    const j = n + offset;
    d.set([54 + (j % 46), 60, 25, 20, 0, 0, (j % 20) - 10], 71 + offset);
    d.set([3, 68, 20, -35, 30, 12, 35, -8], 78 + offset);
    d.set(
      [75 + (j % 25), 59, 10 - (j % 20), ((j * 3) % 199) - 99, 17, 32],
      86 + offset,
    );
    d.set([j % 32, 97, j % 18, 74, j % 46, 50, 11 + (j % 36)], 92 + offset);
    d.set([0, 0, 0x44, 0x82], 99 + offset);
  }
  return d;
}
function combination(n) {
  const d = Buffer.alloc(124);
  d.write("Set " + n);
  d[10] = 4;
  for (let i = 0; i < 8; i++)
    d.set(
      [
        i + n,
        85,
        3 - i,
        2 * i - 6,
        i + 1,
        100,
        20,
        127,
        1,
        1,
        i < 3 ? i + 1 : 16,
      ],
      36 + 11 * i,
    );
  return d;
}
function memory(count, separate) {
  const header = count === 50 ? 2 : 0;
  const programs = Buffer.concat(
    Array.from({ length: count }, (_, i) => program(i)),
  );
  const combos = Buffer.concat(
    Array.from({ length: count }, (_, i) => combination(i % 40)),
  );
  const global = Buffer.alloc(861);
  global.set([-6, 2]);
  global.set([4, 40, 3, -3, 0, 0, 0], 21);
  if (separate)
    return [
      pack(81, [header], global),
      pack(77, [header], combos),
      pack(76, [header], programs),
    ];
  return [
    pack(
      80,
      [header, 3, 0],
      Buffer.concat([global, combos, programs, Buffer.alloc(1522 + 12)]),
    ),
  ];
}
async function input(n, scale, edit = program, controls = []) {
  assert(Number.isInteger(n) && n >= 0 && n <= 67);
  const full = n >= 64,
    count = n < 66 ? 50 : 100,
    separate = !!(n % 2);
  const tempo = !full ? 120 : count === 50 ? 32 : 25;
  const packets = full
    ? [...memory(count, separate), [240, 66, 48, 25, 78, 0, 0, 247]]
    : [pack(64, [], edit(n))];
  const d = await openSonDocument(await song(tempo, scale, 0));
  try {
    const end = d.arrangeEntries().at(-1);
    while (d.arrangeEntries().length > 1) assert(d.deleteArrangeEntry(1));
    const stopTick = full ? 1080 : 1344;
    assert(d.insertArrangeEntry({ ...end, tick: stopTick }) >= 0);
    d.createTrack(1, 0);
    for (const [i, p] of packets.entries())
      assert(d.addSysexPacket(1, 0, 2 * i, p) >= 0);
    const channel = (slot, ch) => {
      const t = d
        .songData()
        .patterns[1].tracks.find((t) => t.trackIndex === slot);
      d.setTrackParams(1, slot, { ...t.params, channel: ch + 1 });
    };
    channel(0, 0);
    if (full) d.insertEvent(1, 0, 12, 706, 1, 0, 0);
    for (const c of full ? [1, 2, 3] : [0]) {
      if (c) d.createTrack(1, c);
      const base = full ? 732 : 282;
      for (const [kind, t, b, v] of [
        [11, 0, 7, 100],
        [14, 16, 0, 80],
        [11, 54, 64, 127],
        [13, 76, 70, 0],
        [11, 96, 64, 0],
        [14, 120, 0, 64],
        [12, 135, 4 + c, 0],
        [11, 166, 10, 68 + 3 * c],
        [14, 200, 0, 32],
        [14, 264, 0, 64],
        ...controls,
      ])
        d.insertEvent(1, c, kind, t + base + 2 * c, b, v, 0);
      d.setTrackNotes(
        1,
        c,
        [1, 32, 64, 90, 100, 127].map((velocity, j) => ({
          key: 46 + 3 * j + c,
          velocity,
          start: base + 4 + 4 * c + j * (full ? 48 : 160),
          end: base + 4 * c + (full ? 42 : 136) + j * (full ? 48 : 160),
        })),
      );
      channel(c, c);
    }
    return {
      bytes: Buffer.from(d.toBytes()),
      packets,
      stopTick,
      seconds: !full ? 6 : count === 50 ? 14 : 23,
      profiles(s) {
        const [lib] = m1Libraries(s.korgM1);
        assert(lib, s.korgM1.warnings.join(" "));
        if (!full) {
          assert(lib.buffer);
          const p = lib.programs[0];
          assert.equal(p.oscillators.length, n < 50 ? 2 : 1);
          if (n < 50)
            assert.equal(p.oscillators[1].detune, ((7 * n) % 101) - 50);
          const { parts, warnings } = m1Audition(lib, "program", 0);
          assert.deepEqual(warnings, []);
          assert.equal(parts[0].layers.length, p.oscillators.length);
          return parts;
        }
        assert.equal(lib.programs.length, count);
        assert.equal(lib.selected, 1, lib.reason);
        assert.equal(lib.parts.length, 3);
        return lib.parts.map(({ profile, channel }) => {
          assert(profile?.m1);
          return { ...profile, port: 0, channel };
        });
      },
    };
  } finally {
    d.close();
  }
}
module.exports = { input, program, pack };
if (require.main === module)
  void checkBank(
    Array.from({ length: 64 }, (_, i) => i),
    input,
  );
