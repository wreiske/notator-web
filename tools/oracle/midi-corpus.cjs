// Offline differential test. The Atari writes to a file via midi321.py.
// The browser scheduler runs against a virtual clock and memory-only MIDI outputs.
// No song names, dumps, or notes are written to the console.
const {
  readFileSync,
  existsSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
} = require("node:fs");
const { join, resolve } = require("node:path");
const { createHash } = require("node:crypto");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const assert = require("node:assert/strict");
require("../../tests/register.cjs");
const { wire } = require("./midi-reference.cjs");
const { checkStatus } = require("./status321.cjs");
const { PlaybackEngine } = require("../../lib/playback/engine.ts");
const { AtariRunningStatus, AtariServiceCounter } = require("../../lib/playback/midi-wire.ts");
const { counterSchedule } = require("../../lib/playback/recorded-counter.ts");
const { drumDefaults } = require("../../lib/midi/channel-map.ts");
const { suggestOpeningMap } = require("../../lib/midi/opening-map.ts");
const { TempoClock } = require("../../lib/playback/tempo-clock.ts");
const {
  openSonDocument,
  livePlaybackSource,
} = require("../../lib/son-parser/wasm-adapter.ts");
require("../../lib/son-parser-wasm/son_parser.js").initSync({
  module: readFileSync(
    join(__dirname, "../../lib/son-parser-wasm/son_parser_bg.wasm"),
  ),
});

const atari = process.env.NOTATOR_CLOCK !== "exact";
const extended = process.env.NOTATOR_OPEN_RUN === "1";
const running = process.env.NOTATOR_DIN === "running";
// About ten minutes per open run, with a one-second retry at a cut.
const openSeconds = 599;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function sequence(song, doc) {
  const arrange = song.arrangeMode && song.arrangement.length > 0;
  const start = arrange ? song.startTick : 0;
  const stop = arrange ? song.stopTick : null;
  const last = arrange && song.arrangement.at(-1);
  const end = last
    ? last.tickPosition + last.lengthTicks
    : Math.max(
        song.totalTicks,
        song.tracks32Mode
          ? (song.patterns[song.activePatternIndex + 1]?.totalTicks ?? 0)
          : 0,
      );
  // Use one nominal, score-based observation range for both rate
  // settings. This also fixes the inclusive cut for clockless recordings
  // whose last click is precisely on the requested second.
  const clock = new TempoClock(
    arrange ? song.tempoMap : doc.patternTempoMap(song.activePatternIndex),
    song.tempo,
    song.ticksPerBeat,
  );
  return { start, stop, end, clock };
}

async function record(job, doc, song) {
  const { start, end, clock } = sequence(song, doc);
  const duration = clock.seconds(end) - clock.seconds(start);
  const seconds = extended ? openSeconds : Math.max(18, Math.ceil(duration) + 13);
  assert.ok(seconds <= 1499, "This piece exceeds the 1500-second recorder limit");
  const flags = doc.notepad()?.autoOpen ? ["--dismiss"] : [];
  for (const length of [seconds, seconds + 1]) {
    const folder = join(mkdtempSync(join(job.work, ".capture-")), "recording");
    await execFile(
      "python3",
      [
        "-B",
        join(__dirname, "midi321.py"),
        job.src,
        "--work",
        folder,
        "--seconds",
        String(length),
        ...flags,
      ],
      { timeout: process.env.ORACLE_STATUS === "counter" ? 755000 : 155000 },
    );
    const path = join(folder, "midi.txt");
    try {
      const { messages, clocks } = wire(path);
      if (extended && length === seconds && clocks.length) {
        // A capture can also finish *between* messages in its last pulse.
        // If the next event belongs to that interval, record a fresh run
        // with a longer tail. Compare the entire new capture as usual.
        const end = Math.max(0, start) + clocks.length * 8;
        const run = await playback(doc, song, start, end);
        if (messages[0]?.bytes[0] === 242) messages.shift();
        if (run.messages.length > messages.length &&
            run.messages[messages.length].tick >= end - 8) {
          for (const [i, m] of messages.entries()) {
            const sent = run.messages[i].bytes;
            assert.ok(sent.length === m.bytes.length && sent.every((v, k) => v === m.bytes[k]),
              "Different prefix at " + i);
          }
          console.warn(job.id, "ended inside the last pulse, extending by one second");
          continue;
        }
      }
    } catch (error) {
      if (length > seconds || !error.message.includes("ended during"))
        throw error;
      console.warn(job.id, "ended mid-message, extending by one second");
      continue;
    }
    writeFileSync(
      join(folder, "capture.json"),
      JSON.stringify({
        sha256: job.sha256,
        seconds: length,
        wire: digest(readFileSync(path)),
      }),
    );
    renameSync(folder, job.dest);
    return;
  }
}

async function openJob(job, fn) {
  const bytes = readFileSync(job.src);
  assert.equal(digest(bytes), job.sha256, "The input differs from check321.py");
  const doc = await openSonDocument(bytes);
  try {
    const song = doc.songData();
    assert.ok(
      !song.transport.cycle,
      "Disable cycling before capturing a linear reference",
    );
    return await fn(job, doc, song);
  } finally {
    doc.close();
  }
}

async function main() {
  const [input, output, action, ...ids] = process.argv.slice(2);
  if (!input || !output || !["record", "compare"].includes(action))
    throw Error(
      "Usage: node tools/oracle/midi-corpus.cjs RESAVE-DIRECTORY CAPTURE-DIRECTORY record|compare [001 002 ...]",
    );
  const work = resolve(output);
  const manifest = readJson(join(input, "manifest.json"));
  const jobs = [];
  for (const id of ids.length ? ids : Object.keys(manifest).sort()) {
    assert.match(id, /^[0-9]{3}$/);
    assert.match(manifest[id], /^[0-9a-f]{64}$/);
    const job = {
      id,
      sha256: manifest[id],
      work,
      src: resolve(input, id + ".in.SON"),
      dest: join(work, id),
    };
    if (extended) {
      const { stop } = await openJob(job, (_, doc, song) => sequence(song, doc));
      if (stop != null) continue;
      if (existsSync(job.dest)) {
        const previous = readJson(join(job.dest, "capture.json"));
        assert.ok(previous.seconds >= openSeconds, "Choose a fresh endurance capture folder");
      }
    }
    jobs.push(job);
  }
  assert.ok(jobs.length);
  if (action === "record") {
    mkdirSync(work, { recursive: true });
    const queue = jobs.slice();
    let failed = 0;
    async function worker() {
      while (queue.length) {
        const job = queue.shift();
        try {
          if (existsSync(job.dest)) {
            assert.equal(
              readJson(join(job.dest, "capture.json")).sha256,
              job.sha256,
              "Choose a fresh capture folder",
            );
            continue;
          }
          await openJob(job, record);
          console.log(job.id, "recorded");
        } catch (e) {
          console.error(job.id, e.message);
          failed++;
        }
      }
    }
    await Promise.all([worker(), worker()]);
    assert.equal(failed, 0, "Incomplete recordings");
  } else {
    await compare(jobs);
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { playback, openSonDocument, sequence };
async function playback(doc, song, start, end, trace, configure, pacedLike, includeLocate = false, jump) {
  let time = 0,
    late = 0,
    step = 0;
  const engine = new PlaybackEngine(),
    synth = engine.getSynth(),
    old = performance.now;
  const measure = pacedLike && (running || pacedLike.runningStatus === true);
  const size = AtariRunningStatus.prototype.size;
  let sent;
  const actual = [],
    immediate = [],
    transport = [],
    clocks = [],
    spp = [];
  const ctx = {
    get currentTime() {
      return 11 + time / 1000;
    },
  };
  const sink = {
    id: "A",
    clear() {},
    send(bytes, when) {
      if (when === undefined) {
        immediate.push(bytes);
        if (!includeLocate || time !== 0) return;
        when = time;
      }
      if (when + 0.00001 < time) late++;
      const packet = { time: when, bytes };
      if (measure && bytes[0] < 0xf0) sent = packet;
      actual.push(packet);
      trace?.push(packet);
    },
  };
  const spare = { id: "other", send() {}, clear() {} };
  try {
    performance.now = () => time;
    // The virtual sink runs immediately before the reservation in flush().
    // Observe the player's decisions, including forced releases, without
    // adding any test callback to production. This replay runs serially.
    if (measure) AtariRunningStatus.prototype.size = function (...args) {
      const result = size.apply(this, args);
      if (sent) {
        assert.equal(args[0], sent.bytes[0], "Unexpected output before reservation");
        sent.reserved = result;
        sent = null;
      }
      return result;
    };
    for (const key of [
      "init",
      "panic",
      "playClick",
      "resetControllers",
      "preloadForSong",
    ])
      synth[key] = () => {};
    synth.getAudioContext = () => ctx;
    engine.setAtariTiming(atari);
    engine.loadSong(
      song,
      livePlaybackSource(() => doc),
    );
    engine.setMidiOutput(sink, (port) => (port === 0 ? sink : spare));
    engine.setLocateChaseProvider((tick, arr, pat) =>
      doc.locateChase(tick, arr, pat, false),
    );
    engine.setEndingMode("untilStop");
    engine.setMidiClockEnabled(!doc.songFlags().midiClockTxOff);
    if (song.transport.midiTiming?.clockPort)
      engine.setMidiClockTransport({ sendSpp() {}, sendRealtime() {} });
    else
      engine.setMidiClockTransport({
        sendSpp: (b, ts) => {
          spp.push(b);
          trace?.push({ time: ts ?? time, bytes: [0xf2, b & 127, b >> 7] });
        },
        sendRealtime: (b, ts) => {
          if (b === 248) clocks.push(ts);
          else transport.push(b);
          trace?.push({ time: ts ?? time, bytes: [b] });
        },
      });
    if (pacedLike) engine.setDinTiming(true, measure);
    configure?.(engine);
    immediate.length = 0;
    await engine.start(false, jump);
    assert.equal(engine.getState(), "playing");
    const clock = engine.clock;
    const zero = clock.seconds(start);
    const finish = (clock.seconds(end) - zero) * 1000;
    while (engine.getState() === "playing" && time < finish + 200) {
      clearTimeout(engine.schedulerTimer);
      time += [20, 23, 106, 38, 131, 31, 80, 44, 94][step++ % 9];
      engine.scheduleLoop();
    }
    if (trace) trace.sort((a, b) => a.time - b.time);
    if (pacedLike) {
      // A serial dispatch timestamp is no longer a musical tick. Compare
      // one-to-one in physical send order against the verified direct run.
      // Open recordings end at a finite observation cut.
      const closed = engine.getState() === "stopped";
      assert.equal(closed, pacedLike.closed, "Cable drain at Stop");
      assert.equal(late, 0, "Late cable packet");
      assert.deepEqual(transport, pacedLike.transport);
      assert.deepEqual(spp, pacedLike.spp);
      if (!closed) {
        actual.splice(pacedLike.messages.length);
        clocks.splice(pacedLike.clocks.length);
      }
      assert.equal(
        actual.length,
        pacedLike.messages.length,
        "Cable message count",
      );
      assert.equal(clocks.length, pacedLike.clocks.length, "Cable pulse count");
      for (let i = 0; i < actual.length; i++)
        assert.deepEqual(
          actual[i].bytes,
          pacedLike.messages[i].bytes,
          "Cable message " + i,
        );
      let ready = 0;
      for (const { time, bytes, reserved } of trace) {
        if (bytes[0] !== 0xf8 && bytes[0] > 0xf0 &&
            !(includeLocate && [0xf2, 0xfb].includes(bytes[0]))) continue;
        assert.ok(time >= ready - 1e-6, "Overlapping cable packets");
        if (measure && bytes[0] < 0xf0)
          assert.ok(reserved === bytes.length || reserved === bytes.length - 1);
        ready = time + (reserved ?? bytes.length) * 0.32;
      }
      return {
        packets: actual.map((m) => m.time), pulses: clocks,
        reserved: measure ? actual.filter(m => m.bytes[0] < 0xf0).map(m => m.reserved) : undefined,
      };
    }
    const scale = song.fileTickScale || 1;
    for (const m of actual) {
      const pos = clock.tick(zero + m.time / 1000) * scale;
      m.tick = Math.round(pos) / scale;
      assert.ok(
        Math.abs(Math.round(pos) - pos) < 0.0001,
        "Off-grid scheduling",
      );
    }
    actual.sort((a, b) => a.time - b.time);
    let closed = engine.getState() === "stopped";
    return {
      messages: actual.filter(
        (m) => m.tick < end || (closed && m.tick === end),
      ),
      clocks: clocks.filter(
        (t) => t < finish - 0.0001 || (closed && Math.abs(t - finish) < 0.0001),
      ),
      immediate: immediate.slice(),
      transport: transport.slice(),
      spp,
      late,
      closed,
    };
  } finally {
    if (measure) AtariRunningStatus.prototype.size = size;
    engine.destroy();
    performance.now = old;
  }
}

function summarize(times) {
  times.sort((a, b) => a - b);
  const value = (f) =>
    Number((times[Math.floor((times.length - 1) * f)] ?? 0).toFixed(3));
  return {
    samples: times.length,
    median: value(0.5),
    p99: value(0.99),
    max: value(1),
  };
}

// Compare dispatch deadlines separately from first-byte times on a DIN
// link. The Web MIDI calls include status bytes. Model a simple FIFO
// transmitting one 10-bit frame at 31,250 baud, including F8. No assumed
// running-status compression, priority, or clock interleaving inside F0.
// FA/FB and the initial SPP form the lead-in, before the alignment pulse.
function serialTimes(trace, browser) {
  const packets = [],
    pulses = [];
  let ready = 0;
  for (const { time, bytes } of trace) {
    const status = bytes[0];
    if (status !== 0xf8 && status >= 0xf1) continue;
    const list = status === 0xf8 ? pulses : packets;
    const events = status === 0xf8 ? browser.clocks : browser.messages;
    if (list.length >= events.length) continue; // lookahead past the cut
    const event = events[list.length];
    assert.equal(
      time,
      event.time ?? event,
      "Wire order differs from timestamp order",
    );
    if (status !== 0xf8) assert.equal(bytes, event.bytes);
    const start = Math.max(time, ready);
    list.push(start);
    ready = start + bytes.length * 0.32;
  }
  assert.equal(packets.length, browser.messages.length);
  assert.equal(pulses.length, browser.clocks.length);
  return { packets, pulses };
}

async function compare(jobs) {
  const results = {
    clock: atari ? "Atari ST" : "exact",
    runs: 0,
    stops: 0,
    messages: 0,
    noteOns: 0,
    dumps: 0,
    dumpBytes: 0,
    clockPulses: 0,
    zeroPositionBeforeStart: 0,
  };
  const checkCable = !!process.env.NOTATOR_DIN;
  const statusBytes = { channelMessages: 0, omitted: 0, extraStatus: 0, missedStatus: 0 };
  const scheduled = { channelMessages: 0, omitted: 0, extraStatus: 0, missedStatus: 0 };
  const dispatch = running && process.env.ORACLE_STATUS ? { totals: {}, inferred: {}, missed: {} } : null;
  const counter = running && process.env.ORACLE_STATUS === "counter" ? {
    runs: 0, pickups: 0, servicesMissed: 0, channels: 0, omitted: 0,
    estimate: 0, startWord: 0, recorded: 0, exact: 0, reasons: {},
  } : null;
  const cableErrors = [],
    cableClocks = [],
    directErrors = [],
    directClocks = [];
  const relative = [],
    absolute = [],
    setup = [],
    clockless = [],
    serial = [],
    serialClocks = [],
    durations = [],
    afterBeat = [],
    serialAfterBeat = [];
  const combined = createHash("sha256");
  for (const job of jobs) {
    try {
      await openJob(job, async ({ dest, sha256 }, doc, song) => {
        const meta = readJson(join(dest, "capture.json")),
          path = join(dest, "midi.txt");
        assert.equal(meta.sha256, sha256, "Different source song");
        assert.equal(digest(readFileSync(path)), meta.wire, "Damaged capture");
        // The independent decoder sees the status byte on the raw ACIA
        // trace, before it restores the complete channel message.
        const model = new AtariRunningStatus();
        const lengths = [];
        const original = wire(path, running ? (status, size, sent) => {
          if (status >= 0xf0) return model.reset();
          const expected = model.size(status, size) === size;
          lengths.push([size, sent, status, !expected]);
          statusBytes.channelMessages++;
          if (!sent) statusBytes.omitted++;
          if (expected && !sent) statusBytes.extraStatus++;
          if (!expected && sent) statusBytes.missedStatus++;
        } : undefined);
        const { messages, clocks, transport } = original;
        const { start, stop, clock } = sequence(song, doc);
        // Compare open rows/patterns until the end of the recorded pulse train.
        // For a clock routed off Port A, use the requested capture duration.
        const end =
          stop ??
          (clocks.length
            ? Math.max(0, start) + clocks.length * 8
            : Math.floor(clock.tick(clock.seconds(start) + meta.seconds)) + 1);
        const trace = [];
        const browser = await playback(doc, song, start, end, trace);
        const { packets, pulses } = serialTimes(trace, browser);
        if (song.korgM1) {
          // Local bank interpretations must leave physical instruments'
          // MIDI data and deadlines alone, including timed patch changes.
          const profiles = suggestOpeningMap(song)?.map.profiles.filter(
            (p) => p.m1,
          );
          if (profiles?.length) {
            const mapped = await playback(
              doc,
              song,
              start,
              end,
              null,
              (engine) =>
                engine.applyChannelConfig(
                  song.channelConfig,
                  drumDefaults(song.channelConfig),
                  new Set(),
                  profiles,
                ),
            );
            assert.deepEqual(
              mapped,
              browser,
              "M1 profiles changed hardware output",
            );
          }
        }
        assert.equal(browser.late, 0, "Past-due timestamp");
        assert.equal(browser.closed, stop != null, "Stop marker");
        assert.deepEqual(browser.transport, transport, "Start/Continue/Stop");
        assert.equal(browser.clocks.length, clocks.length, "F8 count");
        const spp = [];
        const launchSpp = [];
        if (messages[0]?.bytes[0] === 242) {
          const [, lo, hi] = messages.shift().bytes;
          const value = lo + (hi << 7);
          launchSpp.push(value);
          // 3.21 can emit an extra zero SPP just before FA depending on
          // when the key press reaches the emulator. Count it separately.
          if (!value && transport[0] === 250 && !browser.spp.length)
            results.zeroPositionBeforeStart++;
          else spp.push(value);
        }
        assert.deepEqual(browser.spp, spp, "Song position");
        if (browser.closed) {
          results.stops++;
          const panic = messages.splice(-16).map((m) => m.bytes);
          assert.deepEqual(
            panic,
            Array.from({ length: 16 }, (_, i) => [176 + i, 123, 0]),
            "Terminal All Notes Off",
          );
          assert.deepEqual(
            browser.immediate.filter((b) => b[1] === 123).slice(-16),
            panic,
          );
        }
        // Live Stop/seek/unload also clear sustain to protect real hardware.
        for (const [s, c, v] of browser.immediate)
          assert.ok(
            (s & 240) === 176 && [64, 123].includes(c) && v === 0,
            "Unexpected immediate send",
          );
        assert.equal(
          browser.messages.length,
          messages.length,
          "Scheduled message count",
        );
        if (checkCable) {
          const paced = await playback(
            doc,
            song,
            start,
            end,
            [],
            null,
            browser,
          );
          if (running) {
            // The live Stop controller sweep is sent immediately, outside
            // the queued stream. Compare only scheduled channel messages.
            assert.equal(paced.reserved.length, lengths.length - (browser.closed ? 16 : 0));
            for (const [i, reserved] of paced.reserved.entries()) {
              const [full, sent] = lengths[i];
              scheduled.channelMessages++;
              if (!sent) scheduled.omitted++;
              if (reserved === full && !sent) scheduled.extraStatus++;
              if (reserved < full && sent) scheduled.missedStatus++;
            }
            if (counter && start < 0) counter.pickups++;
            else if (counter) {
              const schedule = await counterSchedule(
                readFileSync(join(dest, "counter.json"), "utf8"), doc.toBytes(), song,
                song.arrangeMode && song.arrangement.length
                  ? song.tempoMap : doc.patternTempoMap(song.activePatternIndex),
              );
              const run = (profile) => playback(doc, song, start, end, [],
                (engine) => engine.useDinCounter(profile),
                profile.launchTick === undefined ? browser : { ...browser, spp: launchSpp });
              const seeded = await run(new AtariServiceCounter(schedule.word,[],schedule.origin));
              const recorded = await run(schedule);
              const errors = (result) => result.reserved.filter((n,i) => {
                const [full, sent] = lengths[i];
                return n !== full - +!sent;
              }).length;
              const audit = checkStatus(dest, lengths, recorded.reserved);
              for (const [reason,n] of Object.entries(audit.missed))
                counter.reasons[reason] = (counter.reasons[reason] || 0) + n;
              counter.runs++;
              counter.servicesMissed += schedule.missed;
              counter.channels += recorded.reserved.length;
              counter.omitted += recorded.reserved.filter((_,i) => !lengths[i][1]).length;
              counter.estimate += errors(paced);
              counter.startWord += errors(seeded);
              counter.recorded += errors(recorded);
              if (!errors(recorded)) counter.exact++;
              else console.warn(job.id, errors(recorded), "counter discrepancies");
            }
            if (dispatch) {
              const audit = checkStatus(dest, lengths, paced.reserved);
              for (const [key, totals] of Object.entries(dispatch))
                for (const [name, count] of Object.entries(audit[key]))
                  totals[name] = (totals[name] ?? 0) + count;
            }
          }
          for (const [times, errors, periods] of [
            [paced, cableErrors, cableClocks],
            [{ packets, pulses }, directErrors, directClocks],
          ]) {
            const reference =
              (clocks[0] ?? messages[0]?.time) -
              (times.pulses[0] ?? times.packets[0]);
            for (const [i, m] of messages.entries())
              errors.push(Math.abs(m.time - reference - times.packets[i]));
            for (const [i, t] of clocks.entries())
              periods.push(Math.abs(t - reference - times.pulses[i]));
          }
        }
        const baseline = clocks.length
          ? clocks[0] - (start < 0 ? browser.clocks[0] : 0)
          : messages[0]?.time - browser.messages[0]?.time;
        const hash = createHash("sha256");
        for (const [i, m] of messages.entries()) {
          const actual = browser.messages[i];
          assert.ok(
            m.bytes.length === actual.bytes.length &&
              m.bytes.every((v, k) => v === actual.bytes[k]),
            "Different message at index " + i + " (tick " + actual.tick + ")",
          );
          hash.update(Buffer.from(m.bytes));
          if (m.bytes[0] >> 4 === 9 && m.bytes[2]) results.noteOns++;
          const dump = m.bytes[0] === 240;
          if (dump) {
            results.dumps++;
            results.dumpBytes += m.bytes.length;
          }
          // A multi-KiB dump occupies a serial link and can hold up F8.
          // Keep every measurement, but report dump starts separately.
          const deviation = Math.abs(m.time - baseline - actual.time);
          absolute.push(deviation);
          serial.push(Math.abs(m.time - baseline - packets[i]));
          if (!clocks.length) {
            clockless.push(deviation);
            continue;
          }
          // There is no ST F8 during a pickup. Those messages still
          // participate in every byte and launch-relative comparison.
          if (actual.tick < 0) continue;
          const beat = (actual.tick - Math.max(0, start)) / 8,
            j = Math.floor(beat);
          assert.ok(j >= 0 && j < clocks.length, "Missing F8 position");
          const pulse =
            clocks[j] + (beat - j) * ((clocks[j + 1] ?? clocks[j]) - clocks[j]);
          (dump ? setup : relative).push(Math.abs(m.time - pulse));
        }
        for (let i = 0; i < clocks.length; i++)
          serialClocks.push(Math.abs(clocks[i] - baseline - pulses[i]));
        if (clocks.length > 25) {
          const elapsed = clocks.at(-1) - clocks[24];
          afterBeat.push(
            Math.abs(elapsed - (browser.clocks.at(-1) - browser.clocks[24])),
          );
          serialAfterBeat.push(
            Math.abs(elapsed - (pulses.at(-1) - pulses[24])),
          );
        }
        if (clocks.length > 1)
          durations.push(
            Math.abs(
              clocks.at(-1) -
                clocks[0] -
                (browser.clocks.at(-1) - browser.clocks[0]),
            ),
          );
        results.runs++;
        results.messages += messages.length;
        results.clockPulses += clocks.length;
        combined.update(hash.digest());
      });
    } catch (e) {
      console.error(job.id, e.message);
      process.exitCode = 1;
    }
  }
  console.log(
    JSON.stringify(
      {
        ...results,
        sequence: combined.digest("hex"),
        clockRelativeMs: summarize(relative),
        dumpStartVsClockMs: summarize(setup),
        firstToLastPulseMs: summarize(durations),
        afterFirstBeatToLastPulseMs: summarize(afterBeat),
        alignedWireMs: summarize(absolute),
        dinFifoMs: summarize(serial),
        dinClockMs: summarize(serialClocks),
        dinAfterFirstBeatToLastPulseMs: summarize(serialAfterBeat),
        withoutClockMs: summarize(clockless),
        ...(running ? { statusBytes, scheduled } : {}),
        ...(dispatch ? { dispatch } : {}),
        ...(counter ? { counter } : {}),
        ...(checkCable
          ? {
              directFromFirstPulseMs: summarize(directErrors),
              cableFromFirstPulseMs: summarize(cableErrors),
              directClockFromFirstPulseMs: summarize(directClocks),
              cableClockFromFirstPulseMs: summarize(cableClocks),
            }
          : {}),
      },
      null,
      2,
    ),
  );
}
