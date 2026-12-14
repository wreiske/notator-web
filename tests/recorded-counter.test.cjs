const { test, assert, act, mount, h, $, button, click } = require("./dom.cjs");
const { createHash } = require("node:crypto");
const { build, plans } = require("../tools/oracle/idle321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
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
  for (const invalid of [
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
  assert.equal(later.wrapsAt(916), 0);
  assert.equal(later.wrapsAt(917), 1);
  await assert.rejects(
    counterSchedule("0".repeat(2 * 1024 * 1024 + 1), bytes, song, []),
    /2 MB/,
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
  await read(capture(bytes));
  assert(!engine.getDinCounter());
  assert.match($("dl").textContent, /432/);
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
