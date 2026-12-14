// Toggle the 3.21 Flags menu with the Atari mouse. Drive the recorder
// from a synthetic MIDI file and compare the saved track with Rust.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { wire } = require("./midi-reference.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { keyRemote, RemotePanel } = require("../../lib/midi/key-remote.ts");
const { block } = require("./buffer321.cjs");
const { plan } = require("./gesture321.cjs");
const { generate, f } = require("./remote321.cjs");
const { refresh } = require("./record-timing321.cjs");

const on = (at, k, c) => [at, 0x90 | c, k, 87];
const off = (at, k, c) => [at, 0x80 | c, k, 59];
const note = (at, k, c, len = 56) => [on(at, k, c), off(at + len, k, c)];
const first = [...note(196, 61, 5), ...note(390, 62, 6), ...note(560, 63, 7)];
const next = note(768 + 330, 64, 8);
const patterns = {
  tail: [...first, ...next],
  held: [...note(196, 61, 5, 256), ...note(540, 63, 7), ...next],
  silent: first,
  gap: [...first, ...note(1536 + 330, 64, 8)],
  early: [...first, ...note(768 + 136, 65, 10)],
  late: [...first, ...note(768 + 665, 65, 10, 26)],
  cc: [...first, [768 + 330, 0xb3, 7, 45], ...note(768 + 466, 66, 2)],
  program: [...first, [768 + 330, 0xc3, 21], ...note(768 + 466, 66, 2)],
  release: [...first, off(768 + 330, 67, 11), ...note(768 + 466, 66, 2)],
  same: [...note(196, 61, 5, 256), ...note(540, 63, 5), ...next],
  press: [...first, [768 + 330, 0xd5, 38], ...note(768 + 466, 66, 2)],
  bend: [...first, [768 + 330, 0xe5, 0, 69], ...note(768 + 466, 66, 2)],
  poly: [...first, [768 + 330, 0xa4, 45, 69], ...note(768 + 466, 66, 2)],
  programOnly: [...first, [768 + 330, 0xc3, 21]],
  pressureOnly: [...first, [768 + 330, 0xd5, 39]],
  stream: [...first, [768 + 330, 0xc3, 21], [768 + 432, 0xd4, 44]],
  firstProgram: [
    [196, 0xc3, 21],
    ...note(392, 66, 8),
    ...note(768 + 510, 73, 5),
  ],
  lastProgram: [...first, ...next, [768 + 432, 0xc3, 21]],
  afterSilent: [...first, [768 + 330, 0xc3, 21], ...note(1536 + 466, 66, 2)],
  shortThenCC: [...first, [768 + 330, 0xc3, 21], [768 + 466, 0xb6, 14, 60]],
  zero: [...first, [768 + 330, 0x97, 60, 0], ...note(768 + 466, 66, 2)],
  heldPair: [
    ...note(196, 61, 5, 256),
    ...note(265, 66, 4, 138),
    ...note(540, 63, 7),
    ...next,
  ],
  crossing: [
    ...note(200, 61, 5),
    on(510, 65, 11),
    off(768 + 151, 65, 11),
    ...note(768 + 291, 67, 7),
  ],
  three: [
    ...first,
    ...next,
    ...note(768 + 500, 66, 2),
    ...note(1536 + 455, 67, 13),
  ],
};
const cases = {};
for (const scale of [1, 2])
  for (const channel of ["fixed", "original"]) {
    for (const [name, events] of Object.entries(patterns)) {
      cases[[name, channel, scale].join("_")] = {
        name,
        scale,
        channel,
        events,
        replace: true,
      };
      if (
        ["programOnly", "pressureOnly", "stream", "tail", "silent"].includes(
          name,
        )
      )
        cases[["key", name, channel, scale].join("_")] = {
          name,
          scale,
          channel,
          events,
          replace: true,
          keyboard: true,
        };
      if (["tail", "held", "silent", "cc"].includes(name))
        cases[["add", name, channel, scale].join("_")] = {
          name,
          scale,
          channel,
          events,
          replace: false,
        };
    }
  }

// Vary the last monitored channel of the old lap independently of the
// held chord, its release data and the input which cuts the new lap.
const heldCases = {};
for (const scale of [1, 2]) {
  for (const channel of ["fixed", "original"]) {
    const held = note(196, 61, 5, 252);
    const pair = [...held, ...note(226, 66, 4, 192)];
    const chord = [...pair, ...note(256, 58, 2, 130)];
    const pass = [...held, ...note(480, 63, 12, 36)];
    const input = [...next];
    const add = (name, events, end = input) => {
      heldCases[[name, channel, scale].join("_")] = {
        name,
        scale,
        channel,
        replace: true,
        events: [...events, ...end],
      };
    };
    add("solo", held);
    for (const c of [0, 2, 9, 14, 15])
      add("c" + c, [...held, ...note(480, 63, c)]);
    add("cc", [...pass, [560, 0xb3, 7, 90]]);
    add("prg", [...pass, [560, 0xc9, 22]]);
    add("pedal", [...pass, [560, 0xb7, 64, 127]]);
    add("pair", pair);
    add("trio", chord);
    add("trio2", [...chord, ...note(505, 65, 10)]);
    add("twice", [...pass, ...note(262, 61, 5, 138)]);
    add("twoInputs", [...pass, ...note(262, 61, 2, 138)]);
    add("foldKeys", [...pass, ...note(262, 77, 4, 138)]);
    add("sameKey", pass, note(768 + 330, 61, 5));
    add("controller", pass, [
      [768 + 330, 0xb4, 12, 34],
      ...note(768 + 434, 64, 8),
    ]);
    add("prelude", pass, [[768 + 236, 0xc9, 23], ...input]);
    add("cross", [on(196, 61, 5), on(250, 66, 4), ...note(499, 63, 7)]);
    add("silent", pair, note(1536 + 330, 64, 8));
    add("noTail", [...held, ...note(263, 66, 4, 25)]);
    add("oneLate", [on(196, 61, 5), ...note(499, 63, 7)]);
  }
}

const stopCases = {};
for (const scale of [1, 2])
  for (const offset of [
    5, 10, 14, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 35,
    38, 39, 40, 41, 42, 44, 50, 60,
  ]) {
    const key = "stop_" + offset + "_" + scale;
    stopCases[key] = {
      ...heldCases["twice_fixed_" + scale],
      stopOffset: offset,
    };
  }

const punchCases = {};
const punchStart = [
  ...note(360, 61, 5, 39),
  ...note(507, 62, 6, 39),
  ...note(620, 63, 7, 39),
];
const punchEnds = {
  middle: note(768 + 430, 64, 8),
  early: note(768 + 125, 65, 10),
  late: note(768 + 562, 65, 10),
  silent: [],
  gap: note(1536 + 430, 64, 8),
  cc: [[768 + 430, 0xb3, 7, 45], ...note(768 + 560, 66, 2)],
  program: [[768 + 430, 0xc3, 21], ...note(768 + 560, 66, 2)],
  press: [[768 + 430, 0xd3, 21], ...note(768 + 560, 66, 2)],
  bend: [[768 + 430, 0xe3, 0, 69], ...note(768 + 560, 66, 2)],
  poly: [[768 + 430, 0xa3, 60, 23], ...note(768 + 560, 66, 2)],
  third: [...note(768 + 430, 64, 8), ...note(1536 + 558, 67, 10)],
  otherFlag: note(768 + 430, 64, 8),
  settled: note(768 + 488, 64, 8),
};
for (const scale of [1, 2])
  for (const channel of ["fixed", "original"])
    for (const replace of [true, false])
      for (const [name, end] of Object.entries(punchEnds)) {
        const key = [
          "punch",
          replace ? "cut" : "add",
          name,
          channel,
          scale,
        ].join("_");
        const start =
          name === "settled"
            ? [...note(430, 61, 5, 32), ...punchStart.slice(2)]
            : punchStart;
        punchCases[key] = {
          name,
          scale,
          channel,
          events: [...start, ...end],
          replace,
          punch: true,
        };
      }

// Vary the pedal and key latches independently of the timer interrupt.
const panelCases = {};
for (const scale of [1, 2])
  for (const channel of ["fixed", "original"]) {
    const pedal = (t, value) => [t, 0xb4, 65, value];
    const press = (t) => [on(t, 42, 0), off(t + 7, 42, 0)];
    const patterns = {
      down: [pedal(240, 127), pedal(278, 0)],
      soft: [pedal(240, 1), pedal(278, 0)],
      sustain: [pedal(240, 94)],
      key: press(240),
      bounce: [pedal(240, 65), pedal(242, 0), pedal(244, 41)],
      keys: [...press(240), ...press(250)],
      both: [...press(240), pedal(250, 87)],
      inverse: [pedal(240, 116), ...press(246)],
      toggle: [pedal(240, 72), pedal(255, 0), pedal(455, 74)],
      retrigger: [...press(240), ...press(422), ...press(564)],
      alternate: [pedal(240, 40), ...press(523), pedal(780, 72)],
      zero: [pedal(240, 0), pedal(257, 0), ...press(320)],
    };
    for (const [name, panel] of Object.entries(patterns))
      panelCases[["panel", name, channel, scale].join("_")] = {
        ...punchCases[["punch", "cut", "middle", channel, scale].join("_")],
        name,
        panel,
      };
  }

// The foreground display can catch or miss a rewind. Vary the right
// locator to get both behaviors without telling Rust when to quantize.
const timingCases = {};
for (const scale of [1, 2]) {
  const add = (length, name, events, q, groove, mode) => {
    const key = [length, name, scale, q, groove, mode].join("_");
    const channel = name === "three" || name === "gap" ? "original" : "fixed";
    timingCases[key] = {
      length,
      name,
      events,
      scale,
      channel,
      q,
      groove,
      mode,
      replace: true,
    };
  };
  // The short note is close enough to the new input that retiming can
  // move it to the other side of the cut. Leave the middle lap silent.
  const near = (length, earlier, cut) => [
    ...note(183, 60, 6, 58),
    ...note(earlier ? 378 : 396, 61, 7, 12),
    ...note(635, 63, 5, 45),
    ...note(2 * length + cut, 70, 4, 50),
  ];
  for (const timing of [
    [4, 0, 1],
    [10, -3, 1],
    [10, 1, 1],
    [11, 0, 1],
    [2, 0, 2],
  ]) {
    for (const name of ["tail", "three", "program"])
      add(768, name, patterns[name], ...timing);
    add(768, "moved", [...first, ...note(768 + 358, 65, 10)], ...timing);
    add(960, "earlier", near(960, true, 344), ...timing);
    add(960, "later", near(960, false, 411), ...timing);
    add(960, "gap", [...first, ...note(1920 + 330, 64, 8)], ...timing);
    add(
      960,
      "multi",
      [
        ...first,
        ...note(960 + 323, 67, 13, 48),
        ...note(960 + 550, 68, 2, 43),
        ...note(1920 + 441, 70, 9),
      ],
      ...timing,
    );
  }
  for (const length of [960, 1152])
    for (const mode of [0, 1, 3, 5]) {
      add(length, "earlier", near(length, true, 355), 2, 0, mode);
      add(length, "later", near(length, false, 411), 2, 0, mode);
    }
}

async function source({
  scale,
  channel,
  length = 768,
  q,
  groove,
  replace,
  events,
  keyboard,
  punch,
  panel,
  stopOffset,
  name,
}) {
  const doc = await openSonDocument(
    await generate(scale === 2, channel, 36, 65),
  );
  try {
    doc.setTransport({
      ...doc.songData().transport,
      cycle: true,
      rightLocator: length,
    });
    if (punch)
      doc.setTrackNotes(1, 0, [
        { start: 32, end: 116, key: 70, velocity: 90 },
        { start: 470, end: 520, key: 71, velocity: 80 },
        { start: 920, end: 976, key: 72, velocity: 70 },
      ]);
    if (groove === 1) {
      doc.setTrackNotes(
        2,
        0,
        [0, 74, 128, 203, 259, 341, 389, 473, 544, 608, 703, 748].map(
          (start, i) => ({
            start,
            end: start + 19,
            key: 67,
            velocity: i % 2 ? 110 : 66,
          }),
        ),
      );
      doc.setUserGroove(0, {
        pattern: 2,
        track: 0,
        dynamic: 10,
        range: 88,
        strength: 85,
      });
    }
    const song = Buffer.from(doc.toBytes());
    if (q !== undefined) {
      const offset = song.readUInt32BE(1024 + 4 * 32);
      song[offset + 4] = q;
      song[offset + 8] = groove & 255;
    }
    // Re-open Flags after the click to capture the actual check mark,
    // then dismiss on track 1 before opening the input stream.
    const toggle =
      ((punch ? name === "otherFlag" : replace)
        ? "354,26 @35 l L @75 356,8 @45 "
        : "") + (punch && !replace ? "354,42 @35 l L @75 356,8 @45 " : "");
    let gestures = plan({
      actions: "354,8 @45 " + toggle + "c 300,108 @32 l L @55",
    });
    if (keyboard)
      gestures = JSON.stringify([
        ...JSON.parse(gestures),
        [296, "keypress 114"],
      ]);
    // Active Sensing filler supplies gaps between MIDI events. The
    // actual captured sample times, including wraps, drive comparison.
    const stop =
      Math.max(1, Math.floor(events.at(-1)[0] / length)) * length + 708;
    const remote = (t, key, len = 38) => [
      [t, 0x90, key, 95],
      [t + len, 0x80, key, 33],
    ];
    const messages = [
      ...(punch
        ? [...remote(0, 36), ...remote(116, 39), ...(panel ?? remote(240, 42))]
        : remote(0, 37, 96)),
      ...events,
    ].sort((a, b) => a[0] - b[0]);
    if (!keyboard)
      messages.push(
        [stop, 0x90, 38, 95],
        [stop + (stopOffset ?? (punch ? 120 : 40)), 0x80, 38, 33],
      );
    const parts = [f(1000)];
    let index = 0;
    for (const [tick, ...message] of messages) {
      const pos = Math.round((tick * 3125) / 384);
      assert(pos >= index);
      parts.push(f(pos - index), Buffer.from(message));
      index = pos + message.length;
    }
    parts.push(f(620));
    return { song, gestures, input: Buffer.concat(parts) };
  } finally {
    doc.close();
  }
}
async function record(dir, spec) {
  const { song, gestures, input } = await source(spec);
  for (const [suffix, data] of [
    ["SON", song],
    ["json", gestures],
    ["bin", input],
  ])
    fs.writeFileSync(dir + "." + suffix, data, { flag: "wx" });
  execFileSync(
    "python3",
    [
      "-B",
      join(__dirname, "midi321.py"),
      dir + ".SON",
      "--work",
      dir,
      "--input",
      dir + ".bin",
      "--editor",
      dir + ".json",
      "--save-result",
      "--record-ticks",
      ...(spec.mode !== undefined
        ? ["--quantize-mode", String(spec.mode)]
        : []),
      "--seconds",
      spec.length > 768 ? "12" : "9",
    ],
    {
      timeout: 45000,
      env: {
        ...process.env,
        ORACLE_MONITOR_CLOCK: "1",
        ...(spec.punch && { ORACLE_PUNCH: "1", ORACLE_PANEL_CLOCK: "1" }),
      },
    },
  );
}

function pendingNotes(pass, from = 0) {
  return (
    pass?.events.flatMap((e, j) =>
      (e.type === "note_on" || e.type === "note_off") && e.tick >= from
        ? [
            {
              tick: e.tick,
              bytes: [
                (e.type === "note_on" || e.viaNoteOn ? 0x90 : 0x80) |
                  (pass.eventChannels?.[j] ?? pass.channel),
                e.note,
                e.velocity,
              ],
            },
          ]
        : [],
    ) ?? []
  );
}

// C:1b076 reads one key. C:1b084 reads the pedal separately. Run the
// real input filters and panel latches at these times. The dispatch
// markers are sampled before C:11350 and C:11220 write any state. The
// next interrupt at N:15fd0 sees the pending request. Never use the
// observed gate value or time to open or close a take in this pass.
async function predictPanel(dir, song, trace, messages, counts) {
  const panel = JSON.parse(fs.readFileSync(join(dir, "panel.json"), "utf8"));
  const remote = new RemotePanel();
  const doc = await openSonDocument(song);
  const flags = doc.songFlags();
  const predicted = [];
  let command,
    point = 0,
    input = 0,
    armed = false,
    desired = false,
    gate = false;
  const isGate = ([k]) => k === "open" || k === "shut";
  try {
    for (let i = 0; i <= trace.length; ++i) {
      while (point < panel.length && panel[point][0] === i) {
        const [, kind, tick] = panel[point++];
        if (kind === "keyPoll" || kind === "pedalPoll") {
          const key = remote.poll(kind === "keyPoll" ? "key" : "pedal");
          if (key === "Punch") armed = !armed;
          if (key === "Drop" || key === "Stop") command = key;
        } else if (kind === "dispatch") {
          if (command === "Stop") desired = false;
          if (command === "Drop" && armed) desired = !desired;
          command = undefined;
        } else if (kind === "beat" && gate !== desired) {
          gate = desired;
          predicted.push([gate ? "open" : "shut", tick]);
        }
      }
      if (i === trace.length) break;
      const event = trace[i];
      if (event[0] === "midi") {
        const { bytes } = messages[input++];
        keyRemote(doc, flags, { data: bytes }, (key, source) =>
          remote.press(key, source),
        );
      }
      if (!isGate(event)) predicted.push(event);
    }
    assert.equal(point, panel.length);
    assert.deepEqual(predicted, trace, "3.21 gate order and file ticks");
    const edges = predicted.filter(isGate);
    counts.panelTakes = (counts.panelTakes ?? 0) + 1;
    counts.transitions = (counts.transitions ?? 0) + edges.length;
    counts.silent = (counts.silent ?? 0) + Number(!edges.length);
    return predicted;
  } finally {
    doc.close();
  }
}

async function replay(dir, spec, clocked = false, panelCounts) {
  const { song, gestures, input } = await source(spec);
  assert.deepEqual(fs.readFileSync(dir + ".SON"), song);
  assert.deepEqual(fs.readFileSync(dir + ".bin"), input);
  assert.equal(fs.readFileSync(dir + ".json", "utf8"), gestures);
  const doc = await openSonDocument(song);
  try {
    const trace = JSON.parse(fs.readFileSync(join(dir, "record.json"), "utf8"));
    const messages = wire(join(dir, "input.txt")).messages;
    const actions = panelCounts
      ? await predictPanel(dir, song, trace, messages, panelCounts)
      : trace;
    if (spec.panel) return;
    const stop = messages.length - (spec.keyboard ? 0 : 2);
    assert.deepEqual(messages[0].bytes, [0x90, spec.punch ? 36 : 37, 95]);
    if (spec.punch) {
      assert.deepEqual(messages[2].bytes, [0x90, 39, 95]);
      assert.deepEqual(messages[4].bytes, [0x90, 42, 95]);
    }
    if (!spec.keyboard) assert.deepEqual(messages[stop].bytes, [0x90, 38, 95]);
    let i = 0,
      wraps = 0;
    const attack = ([s, , v]) => s >> 4 === 9 && v > 0;
    const noteMessage = ([s]) => [8, 9].includes(s >> 4);
    const notes = [];
    const send = (packets) => {
      for (const { bytes } of packets)
        if (noteMessage(bytes)) notes.push(bytes);
    };
    const boundary = (step) => {
      if (!clocked) return;
      const ticks = [];
      let pending = true,
        beforePoll = false;
      for (let j = step + 1; j < actions.length; ++j) {
        const [kind, at] = actions[j];
        if (kind === "midi" || kind === "close") break;
        if (kind === "poll") pending = false;
        if (kind === "seal") {
          if (pending) beforePoll = true;
          break;
        }
        if (kind === "release") {
          if (pending) beforePoll = true;
          ticks.push(at / spec.scale);
        }
      }
      doc.recordAtariBoundaryClock(ticks, beforePoll);
    };
    // The first source note plays before Drop. The second is in
    // the open gate. The third lies beyond the right locator.
    let scheduled = spec.punch
      ? [{ tick: 32, bytes: [spec.channel === "fixed" ? 0x96 : 0x90, 70, 90] }]
      : [];
    const length = spec.length ?? 768;
    let pass,
      edits = 0;
    doc.recordStart(spec.punch ? "punch" : "fresh", 1, 0, false, 0, spec.mode);
    doc.recordCycleReplace(spec.replace);
    const openings = actions.filter(([kind]) => kind === "open");
    const closings = actions.filter(([kind]) => kind === "shut");
    if (spec.punch) {
      assert.equal(openings.length, 1);
      // Stop may exit before the next N:15fe0 poll sees a closed
      // gate. The final N:145ce then closes the recording itself.
      assert(closings.length <= 1);
    }
    for (const [step, [kind, tick]] of actions.entries()) {
      if (["poll", "service", "release", "seal"].includes(kind)) continue;
      if (kind === "open") doc.recordPunchIn(tick / spec.scale);
      // Compare the actual MIDI OUT stream as well as the saved block.
      // The fixtures avoid attacks coincident with the cut.
      while (scheduled.length && scheduled[0].tick * spec.scale < tick)
        notes.push(scheduled.shift().bytes);
      if (kind === "display" || kind === "ready") {
        const update = doc.recordObservePosition(tick / spec.scale);
        if (update) {
          edits++;
          const [phase, sorted] =
            actions
              .slice(step + 1)
              .find(([k]) => ["display", "sorted", "ready"].includes(k)) ?? [];
          assert.equal(phase, "sorted", "missing sort clock");
          if (scheduled.length) {
            refresh(
              pass,
              doc.recordPreview(0, length),
              update,
              tick / spec.scale,
              sorted / spec.scale,
            );
            scheduled = pendingNotes(pass, tick / spec.scale);
          }
        }
      }
      if (spec.keyboard && kind === "close" && tick !== 752 * spec.scale - 1) {
        doc.recordPunchOut(tick / spec.scale);
        break;
      }
      if (kind === "close" && i <= stop) {
        boundary(step);
        send(doc.recordCycleWrap().noteOffs);
        wraps++;
        pass = doc.recordPreview(0, length);
        scheduled = pendingNotes(pass);
      }
      if (kind !== "midi") continue;
      if (!spec.punch && i === 0) doc.recordPunchIn(tick / spec.scale);
      if (i === stop) {
        // The wire reaches N:1829a before the Key Remote decoder.
        // In the app, transport keys are instead consumed upstream.
        boundary(step);
        const remote = doc.recordIngestMidi(
          0,
          tick / spec.scale,
          messages[i].bytes,
        );
        assert.equal(remote.control, "keyRemote");
        send(remote.thru);
        const end = spec.punch
          ? (closings[0] ?? actions.findLast(([k]) => k === "close"))[1]
          : tick;
        assert(end >= tick);
        if (clocked) {
          // A final release may reach the ACIA before the record buffer
          // is sealed. Let Rust decide whether Key Remote consumed it.
          const last = actions.findIndex(([k], j) => j > step && k === "midi");
          const seal = actions.findIndex(([k], j) => j > step && k === "seal");
          if (last > 0 && last < seal) {
            boundary(last);
            send(
              doc.recordIngestMidi(
                0,
                actions[last][1] / spec.scale,
                messages[i + 1].bytes,
              ).thru,
            );
          }
        }
        send(doc.recordPunchOut(end / spec.scale));
        break;
      }
      if (i >= (spec.punch ? 6 : clocked ? 1 : 2)) {
        boundary(step);
        const result = doc.recordIngestMidi(
          0,
          tick / spec.scale,
          messages[i].bytes,
        );
        if (result.cycleCut) scheduled = [];
        send(result.thru);
      } else doc.thruProcessMidi(1, 0, 0, messages[i].bytes);
      i++;
    }
    assert.equal(i, stop);
    assert.equal(
      wraps,
      Math.max(1, Math.floor(spec.events.at(-1)[0] / length)),
    );
    const layers = doc.recordLayerState();
    assert.equal(layers >= 0, !spec.replace && spec.channel === "fixed");
    doc.recordCommit();
    const actual = block(Buffer.from(doc.toBytes()), 32);
    const ref = block(fs.readFileSync(join(dir, "result.SON")), 32);
    assert(ref.length > 44);
    const wireNotes = wire(join(dir, "midi.txt"))
      .messages.map((m) => m.bytes)
      .filter(noteMessage);
    const attacks = notes.filter(attack);
    const wireAttacks = wireNotes.filter(attack);
    return {
      actual,
      ref,
      actions,
      attacks,
      wireAttacks,
      edits,
      notes,
      wireNotes,
    };
  } finally {
    doc.close();
  }
}
// A fixed channel on the ST can leave a held key with two releases.
// Account for the exact records generated by N:14d30 and the subsequent
// orphan repair separately, without normalizing either file.
function heldReleases(track) {
  const other = [track.subarray(0, 44)],
    offs = [],
    attacks = new Map();
  for (let p = 44; p < track.length; p += 6) {
    const key = track[p],
      channel = track[p + 5] & 15;
    const tick = (track.readUInt32BE(p) & 0xfffff) - 7680;
    if (track[p + 1] >> 4 === 9) {
      if (track[p + 4] >> 1 === 0 && [61, 66].includes(key)) {
        offs.push([key, channel, tick]);
        continue;
      }
      attacks.set(key, { tick, channel });
    }
    other.push(track.subarray(p, p + 6));
  }
  return { other: Buffer.concat(other), offs, attacks };
}

function compare(
  spec,
  { actual, ref, actions, attacks, wireAttacks, edits },
  counts,
) {
  const collision =
    spec.replace &&
    spec.name === "heldPair" &&
    spec.channel === "fixed" &&
    spec.scale === 1 &&
    wireAttacks.length === 5;
  if (collision) {
    // In one timing of this cut, 3.21 stores but does not monitor the
    // incoming attack, and even saves the Key Remote Stop release.
    assert.equal(attacks.length, 6);
    assert.deepEqual(attacks.at(-1), [0x96, 64, 87]);
    assert.deepEqual(attacks.slice(0, -1), wireAttacks);
    counts.unmonitored++;
  } else assert.deepEqual(attacks, wireAttacks);
  counts.attacks += wireAttacks.length;
  if (spec.punch) {
    const midi = actions.filter(([k]) => k === "midi");
    const gate = actions.find(([k]) => k === "open")[1];
    const delay = (gate - midi[4][1]) / spec.scale;
    counts.minGate = Math.min(counts.minGate ?? Infinity, delay);
    counts.maxGate = Math.max(counts.maxGate ?? 0, delay);
    if (gate > midi[6][1]) counts.beforeGate = (counts.beforeGate ?? 0) + 1;
  }
  counts.tracks++;
  if (actual.equals(ref)) counts.exact++;
  if (spec.mode !== undefined) {
    assert.equal(edits, actions.filter(([kind]) => kind === "sorted").length);
    counts.events = (counts.events ?? 0) + (ref.length - 44) / 6;
    counts.edits = (counts.edits ?? 0) + edits;
    counts.live = (counts.live ?? 0) + Number(edits > 0);
    if (actual.equals(ref)) return;
    // Quantizing the attack and release independently can stretch
    // the short note across the cut. Require the measured stray release
    // and repair, and every other MIDI record in its original order.
    assert.equal(spec.name, "earlier");
    assert.equal(spec.q, 2);
    assert([3, 5].includes(spec.mode));
    assert.equal(actions.filter(([kind]) => kind === "release").length, 1);
    const web = heldReleases(actual),
      st = heldReleases(ref);
    assert.deepEqual(web.other, st.other);
    assert.deepEqual(st.offs, [
      [61, 5, 288 * spec.scale],
      [61, 7, 384 * spec.scale],
    ]);
    assert.deepEqual(web.offs, [[61, 7, spec.scale === 1 ? 384 : 576]]);
    counts.held++;
    counts.extraReleases++;
    return;
  }
  if (!spec.replace || !["held", "same", "heldPair"].includes(spec.name)) {
    assert.deepEqual(actual, ref);
    return;
  }
  counts.held++;
  const browser = heldReleases(actual);
  const atari = heldReleases(ref);
  const cut = atari.attacks.get(64).tick;
  if (collision) {
    const flagged = Buffer.from(browser.other);
    const newAttack = 44 + 2 * 6;
    assert.equal(flagged[newAttack], 64);
    flagged[newAttack + 5] |= 0x10;
    const remoteOff = Buffer.from([38, 0x80, 0, 0, 0x43, 0x10]);
    const [kind, tick] = actions.findLast(([k]) => k === "midi");
    assert.equal(kind, "midi");
    remoteOff.writeUInt32BE(0x26800000 + 7680 + tick, 0);
    const tail = actions.slice(
      actions.findLastIndex(([k]) => k === "midi") + 1,
    );
    const retained =
      !actions.some(([k]) => k === "poll") || tail[0]?.[0] === "seal";
    assert.deepEqual(
      retained ? Buffer.concat([flagged, remoteOff]) : flagged,
      atari.other,
    );
  } else assert.deepEqual(browser.other, atari.other);
  const keys = spec.name === "heldPair" ? [61, 66] : [61];
  const stale = spec.channel === "fixed" && spec.name !== "same";
  assert.deepEqual(
    browser.offs.sort(),
    keys.map((k) => [k, atari.attacks.get(k).channel, cut]),
  );
  const repairs = atari.offs.filter((o) => o[2] < cut);
  assert.deepEqual(
    repairs,
    stale
      ? keys.map((k) => {
          const a = atari.attacks.get(k);
          return [k, a.channel, a.tick + 48 * spec.scale];
        })
      : [],
  );
  counts.extraReleases += repairs.length;
  const releases = atari.offs.filter((o) => o[2] >= cut);
  assert.deepEqual(
    releases.map(([key, ch]) => [key, ch]).sort(),
    keys.map((k) => [k, stale ? 7 : atari.attacks.get(k).channel]),
  );
  const samples = actions
    .filter(([k]) => k === "release")
    .map(([, tick]) => tick);
  if (collision) assert.deepEqual(samples, [cut, cut]);
  assert.deepEqual(
    releases.map((o) => o[2]),
    samples,
  );
  for (const tick of samples)
    counts.maxReleaseLag = Math.max(counts.maxReleaseLag, tick - cut);
}

async function main() {
  const [root, action, ...names] = process.argv.slice(2);
  const suites = {
    held: heldCases,
    stop: stopCases,
    punch: punchCases,
    panel: panelCases,
    timing: timingCases,
  };
  const all = Object.hasOwn(suites, names[0]) ? suites[names[0]] : cases;
  if (all !== cases) names.shift();
  const keys = names.length ? names : Object.keys(all);
  if (action === "list") {
    console.log(keys.join("\n"));
    return;
  }
  assert(root && ["record", "compare", "clock"].includes(action));
  const gateClock =
    all === panelCases || (action === "clock" && all === punchCases);
  const clocked =
    !gateClock &&
    (action === "clock" || all === heldCases || all === stopCases);
  fs.mkdirSync(root, { recursive: true });
  const counts = {
    tracks: 0,
    exact: 0,
    attacks: 0,
    held: 0,
    ...(clocked
      ? { offs: 0, events: 0, edits: 0 }
      : { unmonitored: 0, extraReleases: 0, maxReleaseLag: 0 }),
  };
  for (const key of keys) {
    assert(Object.hasOwn(all, key), key);
    const dir = join(resolve(root), key);
    if (action === "record") await record(dir, all[key]);
    else {
      try {
        const result = await replay(
          dir,
          all[key],
          clocked,
          gateClock ? counts : undefined,
        );
        if (all === panelCases) continue;
        if (clocked) {
          const { actual, ref, actions, notes, wireNotes, attacks, edits } =
            result;
          assert(
            actions.some(([k]) => k === "poll"),
            "Record again with the monitor clock",
          );
          assert.deepEqual(actual, ref);
          assert.deepEqual(notes, wireNotes);
          const count = actions.filter(([kind]) => kind === "release").length;
          counts.tracks++;
          counts.attacks += attacks.length;
          counts.offs += wireNotes.length - attacks.length;
          counts.held += count;
          counts.events += (ref.length - 44) / 6;
          counts.edits += edits;
          counts.exact++;
        } else compare(all[key], result, counts);
      } catch (e) {
        console.error(key);
        throw e;
      }
    }
  }
  if (action !== "record") {
    const { panelTakes, transitions, silent } = counts;
    console.log(
      all === panelCases ? { panelTakes, transitions, silent } : counts,
    );
  }
}
if (require.main === module) void main();
module.exports = {
  source,
  cases,
  punchCases,
  panelCases,
  timingCases,
  heldCases,
  stopCases,
  replay,
};
