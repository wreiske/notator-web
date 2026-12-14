const {
  test,
  assert,
  act,
  h,
  $,
  click,
  button,
  mount,
  setValue,
} = require("./dom.cjs");
const {
  SysexEditorDialog,
} = require("../components/dialogs/SysexEditorDialog.tsx");
const { cases, input } = require("../tools/oracle/setup321.cjs");
const {
  openSonDocument,
  playback,
} = require("../tools/oracle/midi-corpus.cjs");

async function open(t, key) {
  const doc = await openSonDocument(await input(cases[key]));
  t.after(() => doc.close());
  return doc;
}

// First-byte times relative to the first F8 in the 3.21 setup321
// captures. The clock and transfer must both return to the score grid.
for (const [key, packets, clocks] of [
  [
    "120_2_6625",
    [
      [0, 3.016],
      [1, 2127.222],
      [28, 2205.191],
    ],
    [
      [100, 2208.431],
      [190, 3953.879],
    ],
  ],
  [
    "dense_215_2_3872",
    [
      [0, 2.988],
      [201, 1546.142],
    ],
    [
      [111, 1534.915],
      [190, 2203.125],
    ],
  ],
  [
    "empty_250_2_3344",
    [[0, 3.044]],
    [
      [100, 1124.238],
      [190, 1894.461],
    ],
  ],
]) {
  test(
    "3.21 SysEx timing with a late scheduler callback for " + key,
    async (t) => {
      const doc = await open(t, key);
      const song = doc.songData();
      const direct = await playback(doc, song, 0, 1920, []);
      const paced = await playback(doc, song, 0, 1920, [], null, direct);
      const check = (values, landmarks) => {
        for (const [i, ms] of landmarks) {
          const delta = Math.abs(values[i] - paced.pulses[0] - ms);
          assert(
            delta <= (i === 0 ? 0.2 : 4),
            `${key} at ${i} differs by ${delta} ms`,
          );
        }
      };
      check(paced.packets, packets);
      check(paced.pulses, clocks);
    },
  );
}

test("the original 1536-tick overload is reported without skipping attacks or releases", async (t) => {
  for (const [tempo, spp] of [
    [120, 19],
    [180, 29],
  ]) {
    const doc = await open(t, `bank_${tempo}_2`);
    const before = doc.toBytes();
    const timing = doc.sysexTiming(1, 0);
    assert.equal(timing.risk, "likely");
    assert.equal(timing.songPosition, spp);
    assert.equal(timing.lagLimit, 1536);
    assert.equal(doc.sysexTiming(2, 0), undefined);
    assert.deepEqual(doc.toBytes(), before);
    const song = doc.songData();
    const direct = await playback(doc, song, 0, 1920, []);
    const paced = await playback(doc, song, 0, 1920, [], null, direct);
    assert.equal(paced.packets.length, 33);
    assert.equal(paced.pulses.length, 240);
    assert.equal(direct.messages.filter((m) => m.bytes[2] === 77).length, 16);
  }
});

function editor(doc, local = false) {
  const unexpected = () =>
    assert.fail("Opening and editing must never send or request MIDI");
  return h(SysexEditorDialog, {
    open: true,
    doc,
    song: doc.songData(),
    patternIndex: 1,
    selectedTrack: 0,
    local,
    sysexEnabled: false,
    onEnableSysex: unexpected,
    onSendDump: unexpected,
    onPause: unexpected,
    onDocumentMutated() {},
    onClose() {},
  });
}
const summary = () => $('[aria-label="MIDI transfer estimate"]').textContent;

test("packet storage distinguishes marker bits and unused padding from MIDI bytes", async (t) => {
  const layout = require("../tools/oracle/packet-layout321.cjs");
  const data = await layout.source(layout.cases["1_3_5_1"]);
  const doc = await openSonDocument(data);
  t.after(() => doc.close());
  await mount(t, editor(doc, true));
  const row = () => $('[data-record="0"]');
  assert.match(row().textContent, /F0 · F7/);
  assert.match(row().textContent, /No final marker stored · 1 early marker/);
  assert.match(row().textContent, /1 short block before the end/);
  assert.match(row().textContent, /2 high bits masked · 4 nonzero padding bytes ignored/);
  assert(!button("Review 1 warning"));
  await click(row().querySelector("button"));
  const field = $("#sysex-hex-input");
  assert.equal(field.value.toUpperCase(), "F0 7D 01 02 03 04 08 09 0A 0B 0C F7");
  assert.match($("#sysex-editor-dialog").textContent, /preserve the original markers/);
  await click(button("Update Packet"));
  assert.deepEqual(Buffer.from(doc.toBytes()), data);
  await click(row().querySelector("button"));
  await setValue(field, field.value.replace("03 04", "03 0E"));
  await click(button("Update Packet"));
  const expected = Buffer.from(data);
  const at = expected.indexOf(Buffer.from("7df01e060300", "hex"));
  assert(at > 0);
  expected[at + 8] = 0x8e;
  assert.deepEqual(Buffer.from(doc.toBytes()), expected);
});

test("a damaged count blocks the whole dump until replacement and leaves the notes playable", async (t) => {
  const layout = require("../tools/oracle/packet-layout321.cjs");
  const bytes = await layout.source(layout.cases["1_3_5_1"]);
  const at = bytes.indexOf(Buffer.from("7df01e060300", "hex"));
  assert(at > 0);
  bytes[at + 7] |= 128; // first extension count 3 becomes 7
  const doc = await openSonDocument(bytes);
  t.after(() => doc.close());
  doc.setTrackNotes(1, 0, [{ key: 60, start: 350, end: 401, velocity: 90 }]);
  const before = doc.toBytes();
  const types = () => doc.patternTracks(1).flatMap(t => t.events.map(e => e.type));
  assert.deepEqual(types(), ["note_on", "note_off"]);
  const steps = doc.extractBulkDump(1, 0);
  const streams = doc.reassembleSysexStreams(1, 0);
  assert.equal(streams.length, 0);
  assert.throws(() => require("../lib/midi/bulk-transfer.ts").dumpCommands(steps, streams), /invalid extension/);
  await mount(t, h(SysexEditorDialog, { ...editor(doc, true).props, sysexEnabled: true }));
  await click(button("Review 1 warning"));
  assert.match($("#sysex-editor-dialog").textContent, /Extension 1 has count 7/);
  assert(!button("Compare transfer bytes"));
  assert(!button("Send sequence"));
  assert(button("Send").disabled);
  await click($('[data-record="0"] button'));
  assert.equal($("#sysex-hex-input").value, "");
  await click(button("Update Packet"));
  assert.deepEqual(doc.toBytes(), before);
  await setValue($("#sysex-hex-input"), "7D 01 02 03 04 08 09 0A 0B 0C");
  await click(button("Update Packet"));
  assert(!button("Review 1 warning"));
  assert(button("Compare transfer bytes"));
  assert.equal(doc.reassembleSysexStreams(1, 0).length, 2);
  assert.equal(types().filter(v => v === "sysex").length, 2);
});

test("the editor estimates a shared setup without enabling output and recalculates after an edit", async (t) => {
  const doc = await open(t, "bank_120_2");
  await mount(t, editor(doc));
  assert.match(summary(), /8,192 bytes · 2.62 s on DIN/);
  assert.match(summary(), /could skip notes/);
  assert.match(summary(), /MIDI song position 19/);
  assert.equal(button("Send sequence"), undefined);
  assert.equal(button("Send").disabled, true);
  await click(button("Edit"));
  await setValue($("#sysex-hex-input"), "F0 7d 01 F7");
  await click(button("Update Packet"));
  assert.match(summary(), /4 bytes · 1.3 ms/);
  assert.doesNotMatch(summary(), /skip notes|timing limit/);
});

test("a close call and a device handshake do not promise a song position", async (t) => {
  const doc = await open(t, "144.01_2_5674");
  const update = await mount(t, editor(doc, true));
  assert.match(summary(), /Near the Notator 3.21 timing limit/);
  assert.doesNotMatch(summary(), /MIDI song position/);
  const other = await open(t, "bank_180_2");
  other.addSysexHandshake(1, 0, 1, { kind: "waitEox", timeoutUnits: 10 });
  await update(editor(other, true));
  assert.match(summary(), /Device replies/);
  assert.doesNotMatch(summary(), /MIDI song position/);
  assert.equal(button("Send sequence").disabled, true);
});

test("Edit wait keeps the original time, changes both columns and undoes as a single edit", async (t) => {
  const h = require("../tools/oracle/handshake-edit321.cjs");
  const doc = await openSonDocument(await h.source(h.wire["2_126_128"]));
  t.after(() => doc.close());
  const events = () => doc.eventSnapshot(1, 0).events;
  const before = events();
  await mount(t, editor(doc));
  const panel = () => $("#sysex-handshake-editor");
  const row = () => $('[data-record="1"]');
  const start = () => click(row().querySelector("button"));
  assert.match(row().textContent, /Stored 128 · 3.21 counts 0/);
  await start();
  assert.equal(document.activeElement, panel().querySelector("select"));
  const field = panel().querySelector("input");
  assert.equal(panel().querySelectorAll("input").length, 1);
  assert.equal(field.value, "128");
  assert.equal(field.max, "255");
  for (const bad of ["", "256", "2.5", "-1"]) {
    await setValue(field, bad);
    assert(button("Update Handshake").disabled);
  }
  await setValue(field, "129");
  await setValue(panel().querySelector("select"), "waitBytesRestart");
  assert.match(panel().textContent, /counts 1 reply byte\./);
  await click(button("Update Handshake"));
  const changed = events()[1];
  assert.deepEqual([changed.fileTick, changed.data1, changed.data2, changed.channel], [46, 127, 1, 8]);
  assert.match(row().textContent, /Wait and restart/);
  assert.match(row().textContent, /Stored 129 · 3.21 counts 1/);
  assert.equal(doc.atariDumpPlan(1, 0)[1].action.count, 1);
  await click(button("Undo handshake edit"));
  assert.deepEqual(events(), before);
  await start();
  await click(button("Cancel edit"));
  assert.deepEqual(events(), before);
  await start();
  doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), {kind:"set",index:1,field:"data2",value:3});
  await click(button("Update Handshake"));
  assert.match(document.body.textContent, /changed/i);
  assert.equal(events()[1].data2, 3);
});

test("the handshake composer explains 3.21 timeouts and remembers each command’s own range", async (t) => {
  const doc = await open(t, "tiny_60_1");
  await mount(t, editor(doc));
  const kind = $('option[value="waitEox"]').closest("select");
  const field = $('input[max="255"]');
  assert.equal(kind.value, "waitEox");
  assert.equal(field.value, "128");
  assert.match(document.body.textContent, /1,800 ms/);
  await setValue(field, "10");
  assert.match(document.body.textContent, /70 ms/);
  await setValue(kind, "waitBytesRestart");
  assert.equal(field.max, "127");
  assert.equal(field.value, "3");
  assert.match(document.body.textContent, /1.25 seconds per reply byte/);
  await setValue(kind, "waitEox");
  assert.equal(field.value, "10");
  await click(button("Add Handshake"));
  assert.match(document.body.textContent, /immediate timeout in 3.21/);
  assert.equal(
    doc.extractBulkDump(1, 0).find((s) => s.step === "handshake").handshake
      .timeoutUnits,
    10,
  );
});

test("a shared song can rehearse chained device replies without touching the song or ports", async (t) => {
  const { source } = require("../tools/oracle/transfer321.cjs");
  const file = await source("cr", 2);
  const doc = await openSonDocument(file);
  t.after(() => doc.close());
  await mount(t, editor(doc));
  const check = $('[aria-label="Offline transfer check"]');
  await click(check.querySelector("summary"));
  const result = () => check.querySelector('[role="status"]').textContent;
  const rows = check.querySelector('[aria-label="3.21 transfer order"]');
  assert.match(rows.textContent, /Tick 6Continue · 5 data bytes · F7 · saved at 192/);
  assert.match(rows.textContent, /Tick 6F0 · 5 data bytes · F7 · saved at 302/);
  assert.match(result(), /19 bytesNo timeout/);
  assert.match(result(), /Serial MIDI · 19 bytesSequence completes/);
  await click(button("First reply only"));
  assert.match(result(), /19 bytesContinues after 1 timeout/);
  assert.match(result(), /12 bytesStops at wait 2/);
  await click(button("No replies"));
  assert.match(result(), /19 bytesContinues after 2 timeouts/);
  assert.match(result(), /7 bytesStops at wait 1.*sends F7/);
  await click(button("All replies"));
  assert.equal(button("All replies").getAttribute("aria-pressed"), "true");
  assert.equal(button("Choose serial MIDI adapter and send"), undefined);
  assert.deepEqual(Buffer.from(doc.toBytes()), file);
});

test("hex replies keep line boundaries, silent waits and partial data without inferring bytes", () => {
  const { parseReplies } = require("../lib/midi/transfer-check.ts");
  assert.deepEqual(
    parseReplies("  \n0xf0, 7d f8 0A0bF7\r\n-\rF07d 90 30 40").rows,
    [
      { bytes: 6, counted: 4, f7: true, interrupted: false },
      { bytes: 0, counted: 0, f7: false, interrupted: false },
      { bytes: 5, counted: 5, f7: false, interrupted: true },
    ],
  );
  for (const invalid of ["F", "0X", "0x-1", "F0,,F7", "f0;f7", "ab0", "gh"]) {
    const value = parseReplies("fd\n" + invalid);
    assert.match(value.error, /Line 2/);
    assert.deepEqual(value.rows, []);
  }
  assert(parseReplies("FF\n".repeat(4097)).error);
  assert(parseReplies("FF".repeat(140000)).error);
});

test("reply status, Song Position and discarded data reproduce the two sets of 3.21 wait traces", async () => {
  const { samples } = require("../tools/oracle/reply-state321.cjs");
  const { generate } = require("../tools/oracle/bulk321.cjs");
  const { AtariReplyState, stReplyByte } = require("../lib/midi/bulk-transfer.ts");
  const { parseReplies, transferCheck } = require("../lib/midi/transfer-check.ts");
  const traces = require("./fixtures/reply-state321.json");
  let calls = 0, corrected = 0, timed = 0;
  const hex = (arr) => Buffer.from(arr).toString("hex");
  assert.equal(Object.keys(samples).length, 88);
  for (const [key, s] of Object.entries(samples)) {
    const [ends, timeouts] = traces[key.split("_")[0]];
    const state = new AtariReplyState();
    const bytes = [...s.reply, ...(s.second ?? [])];
    let discard = s.ignore ?? 0;
    const hits = bytes.filter((b) => {
      const end = state.push(b, discard > 0);
      if (discard && stReplyByte(b)) discard--;
      return end;
    });
    assert.equal(hex(hits), ends, key);
    const doc = await openSonDocument(await generate(s));
    try {
      const plan = doc.atariDumpPlan(1, 0);
      const text = s.secondEox ? [s.reply, s.second].map(hex).join("\n") : hex(bytes);
      const check = (carry) => transferCheck(
        doc.extractBulkDump(1, 0),
        doc.reassembleSysexStreams(1, 0),
        plan,
        parseReplies(text, carry, plan).rows,
      ).original.timeouts;
      assert.equal(check(true), timeouts, key);
      calls += hits.length;
      timed += timeouts;
      corrected += check(false) - timeouts;
    } finally {
      doc.close();
    }
  }
  assert.deepEqual([calls, timed, corrected], [84, 30, 18]);
});

test("offline reply continuity is optional and never changes a shared song", async (t) => {
  const { generate } = require("../tools/oracle/bulk321.cjs");
  const file = await generate({ eox: 128, secondEox: 128, scale: 1 });
  const doc = await openSonDocument(file);
  t.after(() => doc.close());
  await mount(t, editor(doc));
  const check = $('[aria-label="Offline transfer check"]');
  await click(check.querySelector("summary"));
  await click(button("Test reply bytes"));
  const state = () => check.querySelector('[role="status"]').textContent;
  await setValue(check.querySelector("textarea"), "F0 7D F7\n90 30 40");
  assert.match(state(), /1 timeout.*Stops at wait 2/);
  const carry = check.querySelector('input[type="checkbox"]');
  await click(carry);
  assert.match(state(), /No timeout.*Stops at wait 2/);
  assert.match(check.textContent, /New status interrupted SysEx/);
  await click(carry);
  assert.match(state(), /1 timeout.*Stops at wait 2/);
  assert.deepEqual(Buffer.from(doc.toBytes()), file);
});

test("paste one reply per wait without sending, changing the song or reusing excess bytes", async (t) => {
  const { source } = require("../tools/oracle/transfer321.cjs");
  const file = await source("cr", 2);
  const doc = await openSonDocument(file);
  t.after(() => doc.close());
  await mount(t, editor(doc));
  const check = $('[aria-label="Offline transfer check"]');
  await click(check.querySelector("summary"));
  await click(button("Test reply bytes"));
  const result = () => check.querySelector('[role="status"]')?.textContent;
  const field = check.querySelector("textarea");
  await click(button("Try example"));
  assert.match(result(), /Stops at wait 2/);
  assert.match(check.textContent, /4 counted out of 5/);
  await setValue(field, "f0 7d f7\n0xc0 23");
  assert.match(result(), /1 timeout.*Stops at wait 1.*1 more needed/);
  await setValue(field, "f0 7d 04 f7\n0xc0 23");
  assert.match(result(), /No timeout.*Sequence completes/);
  await setValue(field, "90 7d 02\nZ5");
  assert.match(check.querySelector('[role="alert"]').textContent, /Line 2/);
  assert.equal(result(), undefined);
  await click(button("Clear replies"));
  assert.equal(field.value, "");
  assert.match(result(), /2 timeouts/);
  assert.deepEqual(Buffer.from(doc.toBytes()), file);
});

test("the offline check flags the original's incomplete or extra bytes and invalid splits", async (t) => {
  const { source } = require("../tools/oracle/transfer321.cjs");
  let update;
  for (const [key, warning] of [
    ["sc", /two-byte payload leaves the packet open.*wait outside a packet chain is ignored/],
    ["rd", /read the track end as data.*Web MIDI · 7 bytes/],
    ["rl", /interrupted restart adds an extra F7/],
    ["cd", /missing an adjacent packet/],
  ]) {
    const file = await source(key, 1);
    const doc = await openSonDocument(file);
    t.after(() => doc.close());
    if (!update) update = await mount(t, editor(doc));
    else await update(editor(doc));
    const check = $('[aria-label="Offline transfer check"]');
    assert.match(check.textContent, /3.21 handles this sequence differently/);
    assert.match(check.textContent, warning);
    assert.deepEqual(Buffer.from(doc.toBytes()), file);
  }
});

test("DT1 checks a complete draft across waits and only changes the selected packet after Update", async (t) => {
  const { source, cases } = require("../tools/oracle/packet-chain321.cjs");
  const doc = await openSonDocument(await source(cases["2_cc_26"]));
  t.after(() => doc.close());
  // The address spans a pause and the last packet holds the checksum.
  for (const [i, data] of [
    [0, [0x41, 0x10, 0x42, 0x12, 0x40]],
    [2, [0x11, 0x00, 0x00]],
    [4, [0x20, 0x01, 0x00]],
  ])
    assert(doc.updateSysexPacket(1, 0, i, data));
  const before = Buffer.from(doc.toBytes());
  await mount(t, editor(doc));
  const field = () => $("#sysex-hex-input");
  const result = () => $("#sysex-checksum-result")?.textContent;
  const edit = (i) => click($(`[data-record="${i}"]`).querySelector("button"));
  const check = () => click(button("Check Roland DT1"));
  await edit(2);
  await check();
  assert.match(
    result(),
    /GS DT1 · 3 packets · address 40 11 00 · 3 data bytes.*Expected 0E, found 00.*packet #4/,
  );
  assert.equal(button("Use 0E in draft"), undefined);
  await setValue(field(), "11 00");
  await check();
  assert.match(result(), /No complete 3.21 message/);
  await edit(4);
  assert.equal(result(), undefined);
  await check();
  await click(button("Use 0E in draft"));
  assert.equal(field().value, "20 01 0E");
  assert.equal(result(), undefined);
  await check();
  assert.match(result(), /Checksum 0E matches/);
  assert.deepEqual(Buffer.from(doc.toBytes()), before);
  await click(button("Update Packet"));
  assert.equal(result(), undefined);
  assert.deepEqual(doc.extractBulkDump(1, 0)[4].message.data, [32, 1, 14]);
  await edit(0);
  await check();
  assert.match(result(), /Checksum 0E matches/);
  await click(button("Cancel Edit"));
  assert.equal(result(), undefined);
});

test("checksum calculators reject invalid bytes and never assume every long SysEx has a Roland header", async (t) => {
  const doc = await open(t, "bank_120_2");
  const before = Buffer.from(doc.toBytes());
  await mount(t, editor(doc));
  const field = $("#sysex-hex-input");
  const type = async (text) =>
    act(async () => {
      await setValue(field, text);
    });
  const result = () => $("#sysex-checksum-result").textContent;
  const calculate = (name) => act(async () => { button(name).click(); });
  const check = () => calculate("Check Roland DT1");
  await check();
  assert.match(result(), /MT-32 DT1.*Checksum 7F matches/);
  await type("F0 7D 01 02 03 04 05 06 F7");
  await check();
  assert.match(result(), /Expected a Roland DT1/);
  await calculate("XOR Checksum");
  assert.match(result(), /all 7 entered data bytes.*7A hex/);
  await calculate("7-bit complement");
  assert.match(result(), /all 7 entered data bytes.*6E hex/);
  for (const bad of [
    "",
    "F0 f7",
    "00,ZZ,01",
    "00 88",
    "F0 01 f7 00 f7",
    "01 0xF0 02",
  ]) {
    await type(bad);
    await calculate("XOR Checksum");
    assert.match(result(), /7-bit hex bytes/);
  }
  await type("41 10 2B 12 01 00 00 7F 00");
  await check();
  assert.match(result(), /U-20\/U-220 DT1.*Checksum 00 matches/);
  await type("41 10 2B 12 01 00 00 7F");
  await check();
  assert.match(result(), /address bytes/);
  assert.deepEqual(Buffer.from(doc.toBytes()), before);
});

test("packet rows distinguish a final record from an F7 and point to unread waits", async (t) => {
  const { source, cases } = require("../tools/oracle/packet-chain321.cjs");
  const open = async (name) => {
    const data = await source(cases[name]);
    const doc = await openSonDocument(data);
    t.after(() => doc.close());
    return { doc, data };
  };
  const { doc, data } = await open("1_cc_0");
  const update = await mount(t, editor(doc));
  const region = () => $('[aria-label="Saved packets and waits"]');
  const row = (i) => region().querySelector(`[data-record="${i}"]`);
  assert.match(row(0).textContent, /F0 · no F7/);
  assert.match(row(1).textContent, /Wait skipped/);
  assert.doesNotMatch(region().textContent, /\(EOX\)/);
  const warn = button("Review 5 warnings");
  for (const i of [0, 1, 2, 3, 4, 0]) {
    await click(warn);
    assert.equal(row(i).getAttribute("aria-current"), "step");
  }
  assert.deepEqual(Buffer.from(doc.toBytes()), data);
  const good = await open("2_cr_26");
  await update(editor(good.doc));
  assert.match(row(0).textContent, /F0 · pause/);
  assert.match(row(2).textContent, /Continuation.*Continue · F7/);
  assert.match(row(4).textContent, /F0 · F7.*3.21 reads this at tick 6/);
  assert.equal(region().querySelector("[aria-current]"), null);
  await click(row(2).querySelector("button"));
  assert.equal($("#sysex-mfg-badge").textContent, "Continuation");
  assert.doesNotMatch($("#sysex-hex-input").value, /F0|F7/i);
  await click(button("Update Packet"));
  assert.deepEqual(Buffer.from(good.doc.toBytes()), good.data);
});

test("only a local, deliberate serial send offers Continue once and returns focus to Stop on the next decision", async (t) => {
  const { act, document } = require("./dom.cjs");
  const { generate } = require("../tools/oracle/bulk321.cjs");
  const doc = await openSonDocument(
    await generate({ eox: 0, secondEox: 128, scale: 1 }),
  );
  t.after(() => doc.close());
  let requests = 0,
    closed = 0;
  const writes = [];
  const existing = Object.getOwnPropertyDescriptor(navigator, "serial");
  Object.defineProperty(navigator, "serial", {
    configurable: true,
    value: {
      requestPort: async () => {
        requests++;
        let input;
        return {
          open: async ({ baudRate }) => assert.equal(baudRate, 31250),
          readable: new ReadableStream({
            start(c) {
              input = c;
            },
          }),
          writable: new WritableStream({
            write(bytes) {
              writes.push([...bytes]);
              if (bytes[2] === 66)
                input.enqueue(Uint8Array.of(240, 125, 0x90, 33, 67));
            },
          }),
          close: async () => {
            closed++;
          },
        };
      },
    },
  });
  t.after(() => {
    if (existing) Object.defineProperty(navigator, "serial", existing);
    else delete navigator.serial;
  });
  const send = "Choose adapter and send with review";
  const update = await mount(t, editor(doc));
  assert.equal(button(send), undefined);
  const view = editor(doc, true);
  let pauses = 0;
  await update(
    h(SysexEditorDialog, { ...view.props, onPause: () => pauses++ }),
  );
  const wait = () =>
    act(async () => {
      await new Promise(setImmediate);
    });
  const go = async (name) => {
    await click(button(name));
    await wait();
  };
  assert.equal(requests, 0);
  await go(send);
  assert.equal(pauses, 1);
  assert.equal(writes.length, 1);
  const panel = () => $('[aria-label="Review device reply"]');
  assert.match(panel().textContent, /wait 1.*below 128/);
  assert.equal(document.activeElement, button("Stop transfer"));
  await go("Continue once");
  assert.equal(writes.length, 2);
  assert.match(panel().textContent, /wait 2.*Status 90/);
  assert.equal(document.activeElement, button("Stop transfer"));
  await go("Stop transfer");
  assert.equal(closed, 1);
  assert(!panel());
  assert.equal(writes.length, 2);
  await go(send);
  await go("Continue once");
  await go("Continue once");
  assert.equal(writes.length, 5);
  assert.match(
    $("#sysex-editor-dialog").textContent,
    /finished with 2 exceptions/,
  );
  assert.equal(closed, 2);
  const auto = '#serial-auto-continue';
  assert.equal($(auto).checked, false);
  await click($(auto));
  assert.equal(requests, 2);
  assert(!button(send));
  assert.match($("#serial-continuation-note").textContent,/missing or interrupted/);
  await go("Choose adapter and send despite missing replies");
  assert.equal(closed, 3);
  assert.equal(writes.length, 8);
  assert(!panel());
  assert.match($("#sysex-editor-dialog").textContent,/finished with 2 exceptions/);
  assert.equal($(auto).checked, false);
  await go(send);
  assert(panel());
  await update(editor(doc));
  await wait();
  assert.equal(requests, 4);
  assert.equal(closed, 4);
  assert.equal(writes.length, 9);
  assert(!panel());
  assert(!button(send));
  assert(!$(auto));
});
