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
const { TransferCheck } = require("../components/dialogs/TransferCheck.tsx");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const { cases, generate } = require("../tools/oracle/transfer-end321.cjs");
const { source } = require("../tools/oracle/transfer321.cjs");
const { transferCheck } = require("../lib/midi/transfer-check.ts");
const {
  firstDifference,
  readTransferCapture,
  openTransferCapture,
  transferBytes,
  MAX_CAPTURE,
} = require("../lib/midi/transfer-bytes.ts");
const fixture = require("./fixtures/transfer-end321.json");

function extract(doc) {
  return {
    steps: doc.extractBulkDump(1, 0),
    streams: doc.reassembleSysexStreams(1, 0),
    plan: doc.atariDumpPlan(1, 0),
  };
}
function preview({ steps, streams, plan }, choice = "all") {
  return transferBytes(
    steps,
    streams,
    plan,
    transferCheck(steps, streams, plan, choice),
  );
}
const hex = (data) => Buffer.from(data).toString("hex");

test("the E list keeps eight bits but the 3.21 reply counter reads seven", async () => {
  const { wire, source } = require("../tools/oracle/handshake-edit321.cjs");
  const { original } = require("../tools/oracle/transfer321.cjs");
  const saved = require("./fixtures/handshake-wire321.json");
  assert.equal(Object.keys(saved).length, 32);
  assert.deepEqual(Object.keys(saved), Object.keys(wire));
  for (const [name, p] of Object.entries(wire)) {
    const file = await source(p);
    const doc = await openSonDocument(file);
    try {
      const parts = extract(doc);
      const { steps, plan } = parts;
      const { gates } = original(steps, plan, p.scale);
      assert.deepEqual([hex(preview(parts).original), gates], saved[name], name);
      assert.equal(steps[1].storedValue, p.raw >= 128 ? p.raw : undefined);
      assert.equal(steps[1].handshake.count, p.raw & 127);
      assert.equal(gates[0][1], p.raw & 127);
      assert.deepEqual(Buffer.from(doc.toBytes()), file);
    } finally {
      doc.close();
    }
  }
});

test("3.21 reads each SysEx block count independently of its marker and padding", async () => {
  const layout = require("../tools/oracle/packet-layout321.cjs");
  const { original } = require("../tools/oracle/transfer321.cjs");
  const saved = require("./fixtures/packet-layout321.json");
  assert.equal(Object.keys(saved).length, 288);
  assert.deepEqual(Object.keys(saved), Object.keys(layout.cases));
  for (const [name, p] of Object.entries(layout.cases)) {
    const file = await layout.source(p);
    const doc = await openSonDocument(file);
    try {
      const parts = extract(doc);
      const { steps, plan } = parts;
      const { gates } = original(steps, plan, p.scale);
      const capture = preview(parts).original;
      assert.deepEqual([hex(capture), gates], saved[name], name);
      const { message } = steps[0];
      assert.equal(message.hasEox, !!(p.flags & 2));
      assert.equal(message.data.length, 2 + p.first + p.last);
      assert.deepEqual(message.storage, {
        records: 2,
        earlyMarkers: p.flags & 1,
        shortBlocks: +(p.first < 6),
        masked: +(p.first >= 3) + +(p.last >= 3),
        padding: 12 - p.first - p.last,
        invalid: undefined,
      });
      assert(doc.updateSysexPacket(1, 0, 0, message.data));
      assert.deepEqual(Buffer.from(doc.toBytes()), file);
    } finally {
      doc.close();
    }
  }
});

test("three-packet chains match 3.21 byte for byte and identify every skipped wait", async () => {
  const { original } = require("../tools/oracle/transfer321.cjs");
  const chains = require("../tools/oracle/packet-chain321.cjs");
  const { transferRows } = require("../lib/midi/transfer-rows.ts");
  const saved = require("./fixtures/packet-chain321.json");
  assert.deepEqual(Object.keys(chains.cases), Object.keys(saved));
  const totals = { bytes: 0, waits: 0, open: 0, skipped: 0, continued: 0, early: 0 };
  for (const [name, p] of Object.entries(chains.cases)) {
    const file = await chains.source(p);
    const doc = await openSonDocument(file);
    try {
      const parts = extract(doc);
      const { steps, plan } = parts;
      const { gates } = original(steps, plan, p.scale);
      const capture = preview(parts).original;
      assert.deepEqual([hex(capture), gates], saved[name], name);
      assert.deepEqual(preview(parts, "none").original, capture);
      totals.bytes += capture.length;
      totals.waits += gates.length;
      const rows = transferRows(steps, plan);
      for (const [i, length] of p.sizes.entries()) {
        const row = rows[i * 2];
        const short = length === 2;
        const early = i > 0 && p.sizes[i - 1] !== 2;
        const continued = early && p.kinds[i - 1] === "c";
        assert.equal(!!row.warning, short);
        assert.equal(row.tick < row.saved, early);
        assert.equal(row.continued, continued);
        totals.open += +short;
        totals.early += +early;
        totals.continued += +continued;
        if (i < 2) {
          const wait = rows[i * 2 + 1];
          assert.equal(wait.warning, short ? "Wait skipped" : undefined);
          if (short) totals.skipped++;
          else assert.equal(wait.tick, row.tick);
        }
      }
      assert.deepEqual(Buffer.from(doc.toBytes()), file);
    } finally {
      doc.close();
    }
  }
  assert.deepEqual(totals, {
    bytes: 4848, waits: 288, open: 216, skipped: 144, continued: 144, early: 288,
  });
});

test("36 track ends reproduce all 300 bytes, including the final incomplete and duplicate endings, offline only", async () => {
  assert.deepEqual(Object.keys(cases), Object.keys(fixture));
  let total = 0;
  for (const [name, p] of Object.entries(cases)) {
    const song = await generate(p);
    const doc = await openSonDocument(song);
    try {
      const parts = extract(doc);
      assert.deepEqual(
        parts.plan.at(-1).endData,
        p.type === 15 ? [p.a, p.b] : undefined,
      );
      const { original, browser, rows } = preview(parts);
      total += original.length;
      assert.equal(hex(original), fixture[name], name);
      assert.equal(rows.at(-1).end, original.length);
      assert.equal(rows.at(-1).eventIndex, 1);
      assert.equal(rows.at(-1).tick, 6);
      const missed = preview(parts, "none");
      assert.deepEqual(missed.original, original);
      // Never turn a marker into a second device command.
      assert.deepEqual(missed.browser, browser);
      if (p.shape === "rd") {
        assert.equal(hex(browser), "f07d28060708f7");
        assert.equal(firstDifference(original, browser), 7);
      } else assert.equal(browser, undefined);
      assert.deepEqual(Buffer.from(doc.toBytes()), song);
    } finally {
      doc.close();
    }
  }
  assert.equal(total, 300);
});

test("the serial preview stops at a missed split, closes it and leaves the offline Atari stream untouched", async (t) => {
  const d = await openSonDocument(await source("cr", 2));
  t.after(() => d.close());
  const data = extract(d);
  const all = preview(data),
    first = preview(data, "first"),
    silent = preview(data, "none");
  assert.deepEqual(all.original, all.browser);
  assert.deepEqual(all.original, first.original);
  assert.deepEqual(all.original, silent.original);
  assert.equal(first.browser.length, 12);
  assert.equal(firstDifference(all.original, first.browser), 12);
  assert.equal(hex(silent.browser), "f07d28060708f7");
  assert.equal(firstDifference(all.original, silent.browser), 6);
  assert.equal(firstDifference(all.original, all.browser), -1);
  assert.equal(firstDifference(all.original.slice(0, 2), all.original), 2);
  assert.throws(
    () => preview({ ...data, steps: data.steps.slice(1) }),
    /changed/,
  );
});

test("raw and Hatari captures retain interrupted packets, ignore clocks and reject malformed inputs", async () => {
  const fragment = Buffer.from("f07d01f8f7f7f0fe024f", "hex");
  const expected = "f07d01f7f7f0024f";
  const midi = Buffer.from([
    0xfa,
    0x90,
    0x40,
    0x41,
    ...fragment,
    0x80,
    0x30,
    0,
  ]);
  const input = midi.map((_, i) => i);
  const log = Buffer.from(
    [...input]
      .map((i) => i + ".00 " + midi[i].toString(16).padStart(2, "0"))
      .join("\r\n"),
  );
  for (const [bytes, name] of [
    [fragment, "test.syx"],
    [fragment, "test.BIN"],
    [log, "midi.TXT"],
  ]) {
    assert.equal(
      hex(await openTransferCapture(new File([bytes], name))),
      expected,
    );
  }
  for (const text of ["f0", "21 f", "! F7", "12 02 F7", "12 0xf0", "1.0x F0"])
    assert.throws(
      () => readTransferCapture(Buffer.from(text), true),
      /time and one hex/,
    );
  assert.throws(() => readTransferCapture(midi), /raw SysEx/);
  assert.throws(() => readTransferCapture(Buffer.from([248, 254])), /No SysEx/);
  assert.throws(
    () => readTransferCapture(Buffer.alloc(MAX_CAPTURE + 1)),
    /4 MiB/,
  );
  await assert.rejects(
    openTransferCapture({
      size: MAX_CAPTURE + 1,
      arrayBuffer() {
        assert.fail("size checked before read");
      },
    }),
    /4 MiB/,
  );
});
const view = () => $('[aria-label="Transfer bytes"]');
const toggle = () => click(button("Compare transfer bytes"));
const importFile = async (file) => {
  const picker = $('input[aria-label="SysEx capture"]');
  Object.defineProperty(picker, "files", { configurable: true, value: [file] });
  await act(async () =>
    picker.dispatchEvent(new Event("change", { bubbles: true })),
  );
};
test("compare capture jumps to the differing byte and clears stale reads on track changes", async (t) => {
  const file = await generate(cases.rd_1_2);
  const doc = await openSonDocument(file);
  const other = await openSonDocument(await source("cr", 1));
  t.after(() => {
    doc.close();
    other.close();
  });
  const data = extract(doc);
  const update = await mount(t, h(TransferCheck, data));
  assert.match($("ol").textContent, /track end as data · 53 10/);
  assert(!view());
  await toggle();
  assert.match(view().textContent, /3.21 and Web MIDIByte 8/);
  assert.match(view().textContent, /Byte 8 · 3.21 event 2 · tick 6/);
  await click(button("Next"));
  assert.match(view().textContent, /Bytes 9–10/);
  await click(button("Previous"));
  const bytes = Buffer.from(fixture.rd_1_2, "hex");
  await importFile(new File([bytes], "m.syx"));
  assert.match(view().textContent, /Capture and 3.21 · All bytes match/);
  bytes[9]++;
  await importFile(new File([bytes], "m.syx"));
  assert.match(view().textContent, /Byte 10 · 3.21 event 2 · tick 6/);
  await click(button("3.21 and Web MIDI · First difference at byte 8"));
  assert.match(view().textContent, /Bytes 1–8/);
  await click(button("Clear capture"));
  assert.doesNotMatch(view().textContent, /Capture and/);
  await importFile(new File(["oops"], "bad.txt"));
  assert.match(
    view().querySelector('[role="alert"]').textContent,
    /time and one hex/,
  );
  let finish;
  await importFile({
    size: 10,
    name: "later.bin",
    arrayBuffer: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  assert(button("Reading…").disabled);
  const next = extract(other);
  await update(h(TransferCheck, next));
  await act(async () => finish(bytes));
  assert.doesNotMatch(view().textContent, /Capture and|Reading/);
  assert.match(view().textContent, /3.21 and Serial MIDI · All bytes match/);
  await setValue(view().querySelector('[aria-label="Byte position"]'), "18");
  assert.match(view().textContent, /Bytes 17–19/);
  await click(button("No replies"));
  assert.match(view().textContent, /3.21 and Serial MIDIByte 7/);
  await toggle();
  assert(!view());
  assert.deepEqual(Buffer.from(doc.toBytes()), file);
});
test("ordinary packets can be compared without rehearsing a handshake", async (t) => {
  const { input, cases } = require("../tools/oracle/setup321.cjs");
  const doc = await openSonDocument(await input(cases.tiny_60_1));
  t.after(() => doc.close());
  await mount(t, h(TransferCheck, extract(doc)));
  assert(!button("No replies"));
  await toggle();
  assert.match(view().textContent, /3.21 and Web MIDI · All bytes match/);
});
