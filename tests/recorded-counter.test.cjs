const { test, assert, act, mount, h, $, button, click } = require("./dom.cjs");
const { createHash } = require("node:crypto");
const { build, plans } = require("../tools/oracle/idle321.cjs");
const {
  openSonDocument,
  playback,
} = require("../tools/oracle/midi-corpus.cjs");
const { livePlaybackSource } = require("../lib/son-parser/wasm-adapter.ts");
const { PlaybackEngine } = require("../lib/playback/engine.ts");
const { counterSchedule } = require("../lib/playback/recorded-counter.ts");
const { CounterCheck } = require("../components/dialogs/CounterCheck.tsx");

function capture(bytes, overrides = {}) {
  return JSON.stringify({
    format: "notator-3.21-counter-v1",
    songSha256: createHash("sha256").update(bytes).digest("hex"),
    seed: 432,
    start: 0,
    skips: [
      [1, 4, false],
      [2, 5, false],
      [3, 6, false],
      [4, 7, false],
      [5, 8, false],
    ],
    ...overrides,
  });
}
async function fixture(t) {
  const bytes = await build(plans.idle_120_1);
  const doc = await openSonDocument(bytes);
  const engine = new PlaybackEngine();
  const song = doc.songData();
  t.after(() => {
    engine.destroy();
    doc.close();
  });
  engine.setAtariTiming(true);
  engine.loadSong(
    song,
    livePlaybackSource(() => doc),
  );
  engine.setMidiClockEnabled(false);
  engine.setDinTiming(true, true);
  const profile = await counterSchedule(
    capture(bytes),
    bytes,
    song,
    song.tempoMap,
  );
  return { doc, song, bytes, engine, profile };
}

test("only ordered, bounded timer inputs for the loaded song can change a running status estimate", async (t) => {
  const { bytes, song, profile } = await fixture(t);
  assert.equal(profile.word, 432);
  assert.equal(profile.missed, 5);
  assert.equal(profile.wrapsAt(152), 0);
  assert.equal(profile.wrapsAt(153), 1);
  const parse = (o, s = song) =>
    counterSchedule(capture(bytes, o), bytes, s, s.tempoMap);
  assert.equal(profile.launchTick, undefined);
  assert.equal((await parse({ launchTick: 2 })).launchTick, 2);
  assert.equal((await parse({ launchTick: 2 })).startup, undefined);
  const input = { launchTick: 1, rewindTick: 4, scanCycles: 123864 };
  const measured = await parse(input);
  assert.deepEqual(measured.startup, {
    advanced: 3,
    scanMs: 123864 / (8021247 / 1000),
  });
  for (const invalid of [
    { ...input, launchTick: undefined },
    { ...input, rewindTick: undefined },
    { ...input, scanCycles: undefined },
    { ...input, scanCycles: "123864" },
    { ...input, scanCycles: 0 },
    { ...input, scanCycles: 123864.5 },
    { ...input, scanCycles: 820000 },
    { ...input, rewindTick: 0 },
    { ...input, rewindTick: 2.5 },
    { ...input, rewindTick: 44 },
    { ...input, rewindTick: 48 },
    { ...input, rewindTick: null },
    { launchTick: null },
    { launchTick: -1 },
    { launchTick: 1.5 },
    { launchTick: 48 },
    { launchTick: "2" },
    { seed: 5 },
    { start: 1 },
    { format: "notator-3.21-interrupts-v1" },
    { skips: {} },
    { skips: [[22, 0, false]] },
    {
      skips: [
        [2, 1, true],
        [1, 2, false],
      ],
    },
    {
      skips: [
        [5, 1, false],
        [5, 2, false],
      ],
    },
    { skips: [[1048577, 1, false]] },
    { skips: [[1, 1, 1]] },
    { skips: [[1, 1]] },
    { songSha256: "0000" },
  ])
    await assert.rejects(parse(invalid));
  await assert.rejects(
    parse(
      { ...input, launchTick: 2, rewindTick: 9 },
      { ...song, tempo: 180, fileTickScale: 2 },
    ),
  );
  const terminal = await parse({
    skips: [
      [song.stopTick, 1, false],
      [song.stopTick, 2, false],
    ],
  });
  assert.equal(terminal.missed, 1);
  const later = await parse(
    { start: 768, skips: [[769, 1, false]] },
    { ...song, startTick: 768 },
  );
  assert.equal(later.origin, 768);
  await assert.rejects(
    parse(
      { start: 768, launchTick: 2, skips: [[769, 1, false]] },
      { ...song, startTick: 768 },
    ),
  );
  assert.equal(later.wrapsAt(916), 0);
  assert.equal(later.wrapsAt(917), 1);
  await assert.rejects(
    counterSchedule("0".repeat(2 * 1024 * 1024 + 1), bytes, song, []),
    /2 MB/,
  );
});

test("the first timer read predicts Start and position order for 192 Atari launches", async () => {
  const { cases, build } = require("../tools/oracle/click321.cjs");
  const { keys, delays } = require("../tools/oracle/start-phase321.cjs");
  const readings = require("./fixtures/start-phase321.json");
  assert.deepEqual(Object.keys(readings), keys);
  let count = 0,
    changed = 0;
  for (const key of keys) {
    const bytes = await build(cases[key]);
    const doc = await openSonDocument(bytes);
    try {
      const song = doc.songData();
      const end = song.stopTick + 1;
      const direct = await playback(doc, song, 0, end, []);
      assert.equal(readings[key].length, delays.length);
      for (const [launchTick, pointer] of readings[key]) {
        const counter = await counterSchedule(
          capture(bytes, { launchTick, skips: [] }),
          bytes,
          song,
          song.tempoMap,
        );
        const trace = [];
        await playback(
          doc,
          song,
          0,
          end,
          trace,
          (engine) => {
            engine.useDinCounter(counter);
          },
          { ...direct, runningStatus: true, spp: pointer ? [0] : [] },
        );
        assert.deepEqual(
          trace
            .filter((m) => [242, 250].includes(m.bytes[0]))
            .map((m) => m.bytes),
          pointer ? [[242, 0, 0], [250]] : [[250]],
          key,
        );
        changed += Number(pointer !== direct.spp.length);
        count++;
      }
    } finally {
      doc.close();
    }
  }
  assert.deepEqual([count, changed], [192, 2]);
});

test("90 Start rewinds predict the first and 24th Atari clock pulses from the first transport byte", async () => {
  const { song } = require("../tools/oracle/launch321.cjs");
  const { cases } = require("../tools/oracle/rewind321.cjs");
  const data = require("./fixtures/rewind321.json");
  assert.deepEqual(Object.keys(data), cases);
  for (const key of cases) {
    const [launchTick, rewindTick, scanCycles, first, last] = data[key];
    const bytes = await song(...key.split("_").map(Number));
    const doc = await openSonDocument(bytes);
    try {
      const s = doc.songData();
      const counter = await counterSchedule(
        capture(bytes, { launchTick, rewindTick, scanCycles, skips: [] }),
        bytes,
        s,
        s.tempoMap,
      );
      const direct = await playback(doc, s, 0, 192, []);
      const { pulses } = await playback(
        doc,
        s,
        0,
        192,
        [],
        (engine) => engine.useDinCounter(counter),
        { ...direct, runningStatus: true, spp: launchTick >= 2 ? [0] : [] },
      );
      assert.equal(pulses.length, 24);
      const ms = (lines) => (lines * 224000) / 8021247;
      assert(Math.abs(pulses[0] - ms(first)) < 0.59, key + " first clock");
      assert(Math.abs(pulses[23] - ms(last)) < 0.22, key + " last clock");
    } finally {
      doc.close();
    }
  }
});

test("a scan must agree with the contiguous interrupted services and stop when depth clears", async (t) => {
  const { bytes, song } = await fixture(t);
  const input = { launchTick: 1, rewindTick: 4, scanCycles: 123864 };
  const read = (openingScan, more = {}) =>
    counterSchedule(
      capture(bytes, { ...input, openingScan, ...more }),
      bytes,
      song,
      song.tempoMap,
    );
  const trace = { heads: [0, 0, 2, 3, 3], drain: 3 };
  const full = (await read(trace)).startup.opening;
  assert.equal(full.waitingTicks, 3);
  assert.equal(full.earliest(0), 0);
  assert(full.earliest(3) > 3);
  assert.equal(full.earliest(27), 27);
  const short = { heads: [0, 1], drain: 2 };
  const pending = await read(short, {
    skips: [
      [1, 5, false],
      [2, 6, false],
      [3, 0, true],
      [4, 1, true],
    ],
  });
  assert.equal(pending.startup.opening.waitingTicks, 1);
  const partial = { heads: [0, 1, 2, 3, 4], drain: 6 };
  assert.equal((await read(partial)).startup.opening.waitingTicks, 0);
  await assert.rejects(
    read(trace, { rewindTick: undefined, scanCycles: undefined }),
  );
  await assert.rejects(
    read(trace, {
      skips: [
        [1, 4, false],
        [2, 5, false],
        [3, 0, true],
        [4, 1, true],
        [5, 2, true],
      ],
    }),
  );
  for (const value of [
    short,
    {},
    null,
    [],
    { heads: [], drain: 1 },
    { ...trace, drain: 2 },
    { ...trace, drain: 2.5 },
    { ...trace, drain: 7 },
    { ...trace, heads: [0, 2, 1, 2, 3] },
    { ...trace, heads: [0, 3, 3, 3, 3] },
    { ...trace, heads: [0, -1, 2, 2, 3] },
    { ...trace, heads: [0, 0.2, 2, 2, 3] },
    { ...trace, heads: [0, 0, 0, 0, 1, 1] },
  ])
    await assert.rejects(read(value), /opening scan/);
});

test("first-scan positions bound all 2,160 clock and 6,660 channel writes without supplying MIDI to the engine", async () => {
  const { song } = require("../tools/oracle/launch321.cjs");
  const { cases } = require("../tools/oracle/rewind321.cjs");
  const fixture = require("./fixtures/first-scan321.json");
  assert.deepEqual(Object.keys(fixture), cases);
  let deferred = 0,
    clocks = 0,
    notes = 0;
  for (const key of cases) {
    const [inputs, clockRef, noteRef] = fixture[key];
    const bytes = await song(...key.split("_").map(Number));
    const doc = await openSonDocument(bytes);
    try {
      const s = doc.songData();
      const counter = await counterSchedule(
        capture(bytes, inputs),
        bytes,
        s,
        s.tempoMap,
      );
      deferred += counter.startup.opening.waitingTicks;
      const direct = await playback(doc, s, 0, 192, []);
      const { pulses, packets } = await playback(
        doc,
        s,
        0,
        192,
        [],
        (e) => e.useDinCounter(counter),
        {
          ...direct,
          runningStatus: true,
          spp: inputs.launchTick >= 2 ? [0] : [],
        },
      );
      const check = (actual, lines, max) => {
        assert.equal(actual.length, lines.length);
        for (const [i, value] of actual.entries())
          assert(
            Math.abs(value - (lines[i] * 224000) / 8021247) < max,
            key + " index " + i,
          );
      };
      check(pulses, clockRef, 1.24);
      check(packets, noteRef, 1.31);
      clocks += pulses.length;
      notes += packets.length;
    } finally {
      doc.close();
    }
  }
  assert.deepEqual(
    { clocks, notes, deferred },
    { clocks: 2160, notes: 6660, deferred: 174 },
  );
});

test("the timer recording is scoped to this playback and clears on music or clock changes", async (t) => {
  const { engine, profile, song } = await fixture(t);
  assert.equal(engine.counterBlocker(), undefined);
  for (const [action, reset] of [
    [() => engine.toggleSolo(32), () => engine.toggleSolo(32)],
    [() => engine.toggleMute(32), () => engine.toggleMute(32)],
    [() => engine.setLoop(true), () => engine.setLoop(false)],
    [() => engine.setSyncMode("mtc"), () => engine.setSyncMode("internal")],
    [() => engine.setTempo(123), () => engine.setTempo(song.tempo)],
    [() => engine.setAtariTiming(false), () => engine.setAtariTiming(true)],
    [
      () => engine.setDinTiming(true, false),
      () => engine.setDinTiming(true, true),
    ],
    [() => engine.setClickEnabled(true), () => engine.setClickEnabled(false)],
    [() => engine.setCycle(true), () => engine.setCycle(false)],
  ]) {
    engine.useDinCounter(profile);
    assert.equal(engine.getDinCounter(), profile);
    action();
    assert.equal(engine.getDinCounter(), undefined);
    assert.throws(() => engine.useDinCounter(profile));
    reset();
  }
  engine.useDinCounter(profile);
  engine.refreshSong(song, "notation");
  assert.equal(engine.getDinCounter(), profile);
  engine.refreshSong(song, "music");
  assert(!engine.getDinCounter());
});

test("Studio check verifies and applies a local counter without sending, and restores the estimate", async (t) => {
  const { engine, song, doc, bytes } = await fixture(t);
  const ui = () => h(CounterCheck, { engine, song, doc, busy: false });
  const redraw = await mount(t, ui());
  await click($("summary"));
  const input = $("input");
  async function run(fn) {
    await act(async () => {
      fn();
    });
    const start = performance.now();
    while (button("Check counter…")?.disabled) {
      assert(performance.now() - start < 3000, "counter digest did not finish");
      await act(async () => {
        await new Promise(setImmediate);
      });
    }
  }
  async function read(text) {
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ size: text.length, text: async () => text }],
    });
    await run(() =>
      input.dispatchEvent(new Event("change", { bubbles: true })),
    );
  }
  await read(capture(bytes, { songSha256: "0000" }));
  assert.match($('[role="alert"]').textContent, /different song/);
  await read(
    capture(bytes, {
      launchTick: 2,
      rewindTick: 4,
      scanCycles: 123864,
      openingScan: { heads: [0, 0, 2, 3, 3], drain: 3 },
    }),
  );
  assert(!engine.getDinCounter());
  assert.match($("dl").textContent, /432/);
  assert.match($("dl").textContent, /2 ticks · Clock off/);
  assert.match($("dl").textContent, /2 ticks · 15.44 ms to scan/);
  assert.match($("dl").textContent, /File ticks held for the next scan3/);
  await run(() => button("Use recorded counter").click());
  assert.equal(engine.getDinCounter().missed, 5);
  assert.equal(engine.getState(), "stopped");
  assert.match($("summary").textContent, /Recorded/);
  await click(button("Use estimated counter"));
  assert(!engine.getDinCounter());
  assert(!button("Use estimated counter"));
  engine.setDinTiming(false);
  await redraw(ui());
  assert(!$("input"));
  assert(Buffer.from(doc.toBytes()).equals(bytes));
});

test("a slow counter read cannot follow a song switch, a closed window or a return to full status", async (t) => {
  const { engine, song, doc, bytes } = await fixture(t);
  const ui = (selected = song) =>
    h(CounterCheck, { engine, song: selected, doc, busy: false });
  const redraw = await mount(t, ui());
  const slow = async () => {
    let finish;
    const text = new Promise((resolve) => {
      finish = resolve;
    });
    const input = $("input");
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [{ size: 112, text: () => text }],
    });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert(button("Check counter…").disabled);
    return async () => {
      await act(async () => {
        finish(capture(bytes));
        await new Promise(setImmediate);
      });
      assert(!$("dl"));
      assert(!$('[role="alert"]'));
      assert(!button("Use recorded counter"));
      assert(!engine.getDinCounter());
    };
  };
  const switched = await slow();
  await redraw(ui({ ...song }));
  await switched();
  const disabled = await slow();
  engine.setDinTiming(true, false);
  await redraw(ui());
  engine.setDinTiming(true, true);
  await redraw(ui());
  await disabled();
  const closed = await slow();
  await redraw(null);
  await closed();
});
