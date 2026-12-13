const test = require("node:test");
const assert = require("node:assert/strict");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { source } = require("../tools/oracle/ripple321.cjs");
const { suggestChannelMap } = require("../lib/midi/auto-map.ts");
const { analyzeDeviceSetup } = require("../lib/midi/device-setup.ts");
const { autoMap, setSound, songMap } = require("../lib/midi/channel-map.ts");
const { suggestOpeningMap } = require("../lib/midi/opening-map.ts");

const patch = (comment, program = 11) => ({
  type: "program_change",
  tick: 0,
  program,
  comment,
});
const note = { type: "note_on", tick: 32, note: 48, velocity: 90 };
function data(name, text, setup = {}, extra = []) {
  const tracks = [
    {
      name: "Setup",
      channel: 2,
      trackIndex: 0,
      played: [patch(text)],
      ...setup,
    },
    { name, channel: 2, trackIndex: 1, played: [note] },
    ...extra,
  ];
  return {
    tracks,
    patterns: [{ index: 1, tracks }],
    activePatternIndex: 1,
    instrumentNames: [],
    arrangement: [],
    channelConfig: {
      channels: Array.from({ length: 16 }, (_, i) => i),
      programs: Array(16).fill(0),
      volumes: Array(16).fill(96),
      pans: Array(16).fill(64),
    },
  };
}

test("program annotations reach the live player view, evidence and label search after reloading", async (t) => {
  const d = await openSonDocument(await source({ status: 12 }));
  t.after(() => d.close());
  const view = (doc) =>
    doc.playerSong().tracks[0].played.find((e) => e.type === "program_change");
  assert.equal(view(d).comment, undefined);
  const snapshot = d.eventSnapshot(1, 0);
  const pc = snapshot.events.find((e) => e.status === 12);
  d.applyEventEdit(1, 0, snapshot, {
    kind: "comment",
    index: pc.index,
    text: "Slap bass",
  });
  assert.equal(view(d).comment, "Slap bass");
  const re = await openSonDocument(d.toBytes());
  t.after(() => re.close());
  assert.deepEqual(view(re), view(d));
  const setup = analyzeDeviceSetup(re.playerSong());
  assert.ok(
    setup.channels.some((c) =>
      c.evidence.some((info) => info.includes("PC 7 · Slap bass")),
    ),
  );
  d.applyEventEdit(1, 0, d.eventSnapshot(1, 0), { kind: "undo" });
  assert.equal(view(d).comment, undefined);
});

test("one unambiguous program comment can supply a voice for review without changing explicit or manual settings", () => {
  for (const [name, sound] of [
    ["Slap Bass", 36],
    ["Organ 2", 16],
    ["Choir", 52],
    ["Brass", 61],
    ["Piano", 0],
    ["Drum Kit", "kit"],
  ]) {
    const s = data("Part", name);
    const hints = suggestChannelMap(s);
    const hint = hints[2];
    assert.equal(hint.fromComment, true, name);
    assert.equal(hint.names[0], name);
    assert.equal(hint.drum ? sound === "kit" : hint.program === sound, true);
    assert.equal(hint.hasProgramChange, true);
    assert.equal(suggestOpeningMap(s), null);
    const cfg = s.channelConfig;
    const pinned = setSound(songMap(cfg), 2, 73, cfg);
    assert.equal(autoMap(pinned, hints, cfg).config.programs[2], 73);
    assert.equal(cfg.programs[2], 0);
  }
  const lead = data("Bass", "", {
    channel: 6,
    leadIn: [patch("Slap Bass")],
    leadInChannels: [2],
    played: [],
  });
  assert.equal(suggestChannelMap(lead)[2].program, 36);
});

test("comments do not cross outputs, mute, loops or changing programs, and contradictions stay unresolved", () => {
  const get = (s) => suggestChannelMap(s)[2];
  for (const opts of [
    { params: { muted: true } },
    { params: { port: 1 } },
    { loopTicks: 48, played: [{ ...patch("Piano"), tick: 48 }] },
    { playedChannels: [3] },
    { played: [patch("Guitar", 1), patch("Guitar", 3)] },
  ])
    assert.equal(get(data("Part", "Piano", opts)).program, null);
  assert.equal(
    get(
      data("Part", "Organ", {}, [
        {
          name: "",
          trackIndex: 2,
          channel: 2,
          params: { port: 1 },
          played: [note],
        },
      ]),
    ).program,
    null,
  );
  const masked = data("Part", "Piano");
  masked.arrangement = [{ chains: [{ pattern: 1, muteMask: 1 }] }];
  assert.equal(get(masked).program, null);
  assert.equal(get(data("Part", "Slap Bass/Guitar")).conflict, true);
  assert.equal(get(data("Choir", "Organ")).conflict, true);
  assert.equal(
    get(data("Part", "", { played: [patch("Organ"), patch("Piano")] }))
      .conflict,
    true,
  );
  assert.equal(get(data("Part", "Piano", { name: "HR-16" })).drum, true);
});
