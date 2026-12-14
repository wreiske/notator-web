// Replay the incoming bytes through the actual Web Streams sender. The
// port is always in memory. Never connect an instrument for this test.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { generate, keys, input, serial, cases: bulk } = require("./bulk321.cjs");
const { cases: replies } = require("./replies321.cjs");
const { samples: status } = require("./reply-state321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { wire } = require("./midi-reference.cjs");
const { dumpCommands } = require("../../lib/midi/bulk-transfer.ts");
const {
  canReviewReplies,
  sendSerialDump,
} = require("../../lib/midi/serial-dump.ts");
const flush = () => new Promise(setImmediate);
// Explicitly exercise both sides of the asynchronous write barrier.
// No timeout result is an input. Advance the pending clock only when
// every supplied fragment has already reached the adapter.
async function duplex(commands, answers, early, stopAt = 0, automatic = false) {
  const writes = [],
    issues = [],
    waits = [];
  let reader,
    timer,
    request,
    now = 0,
    done = false,
    error,
    closed = 0,
    listening = true;
  const ctrl = new AbortController();
  const saved = {
    start: global.setTimeout,
    clear: global.clearTimeout,
    now: performance.now,
  };
  const port = {
    open: async ({ baudRate }) => assert.equal(baudRate, 31250),
    close: async () => {
      closed++;
    },
    readable: new ReadableStream({
      start(c) {
        reader = c;
      },
      cancel() {
        listening = false;
      },
    }),
    writable: new WritableStream({
      async write(chunk) {
        const part = answers[writes.length];
        writes.push(Array.from(chunk));
        if (!part?.length) return;
        const emit = () => {
          // A zero-budget EOX wait can finish the whole transfer
          // before a late reply has even reached the adapter.
          if (!listening) return;
          for (let i = 0; i < part.length; i += 7)
            reader.enqueue(Uint8Array.from(part.slice(i, i + 7)));
        };
        if (early) {
          emit();
          await flush();
        } else setImmediate(emit);
      },
    }),
  };
  try {
    performance.now = () => now;
    global.setTimeout = (fire, ms) => (timer = { fire, due: now + ms });
    global.clearTimeout = (id) => {
      if (timer === id) timer = undefined;
    };
    const sending = sendSerialDump(
      commands,
      (text) => waits.push(text),
      ctrl.signal,
      { requestPort: async () => port },
      automatic
        ? {
            mode: "continue",
            report(issue) {
              issues.push(issue);
              if (stopAt && issues.length === stopAt) ctrl.abort();
            },
          }
        : (issue, resume) => {
            assert(!request);
            request = { issue, resume, sent: writes.length };
            issues.push(issue);
          },
    )
      .catch((e) => (error = e))
      .finally(() => (done = true));
    for (let i = 0; !done && i < 100; i++) {
      await flush();
      await flush();
      await flush();
      if (done) break;
      if (request) {
        const { sent, resume } = request;
        assert.equal(writes.length, sent);
        assert(!timer);
        request = undefined;
        if (stopAt && issues.length === stopAt) {
          ctrl.abort();
          await sending;
          resume(); // stale button
        } else {
          resume();
          resume();
        } // second click cannot acknowledge the next wait
      } else if (timer) {
        const { fire, due } = timer;
        now = due;
        timer = undefined;
        fire();
      }
    }
    assert(done, "adapter stalled");
    await sending;
    assert(!timer && !port.readable.locked && !port.writable.locked);
    assert.equal(closed, 1);
    if (stopAt) assert.equal(error?.name, "AbortError");
    else if (error) throw error;
    return { written: writes.flat(), issues, waits: waits.length };
  } finally {
    ctrl.abort();
    global.setTimeout = saved.start;
    global.clearTimeout = saved.clear;
    performance.now = saved.now;
  }
}
async function compare(path, s) {
  const file = await generate(s);
  assert.deepEqual(fs.readFileSync(path + ".SON"), file);
  assert.deepEqual(fs.readFileSync(path + ".bin"), input(s));
  assert.equal(fs.readFileSync(path + ".json", "utf8"), keys);
  const doc = await openSonDocument(file);
  try {
    const steps = doc.extractBulkDump(1, 0),
      plan = doc.atariDumpPlan(1, 0);
    const hasWait = Boolean(s.continue || s.restart || s.eox !== undefined);
    const eligible = canReviewReplies(steps, plan);
    assert.equal(eligible, hasWait && s.size !== 2);
    if (!eligible) return { outside: 1 };
    const commands = dumpCommands(steps, doc.reassembleSysexStreams(1, 0));
    const fileOut = join(path, "midi.txt");
    const rx = serial(join(path, "input.txt"));
    const first = serial(fileOut).find((p) => p.byte === 240).time;
    const sent = wire(fileOut)
      .messages.filter((p) => p.bytes[0] === 240)
      .flatMap((p) => p.bytes);
    assert.deepEqual(
      rx.map((p) => p.byte),
      [...(s.reply || []), ...(s.second || [])].filter((b) => b !== 254),
    );
    // These songs issue a wait after the first complete or split write.
    // Additional input either completes that reply or answers the second
    // request. Discard a response that predates the first outgoing byte.
    const incoming = rx.filter((p) => p.time >= first).map((p) => p.byte);
    const parts =
      s.secondEox === undefined
        ? [incoming]
        : [incoming.slice(0, s.reply.length), incoming.slice(s.reply.length)];
    const slow = await duplex(commands, parts, false);
    const fast = await duplex(commands, parts, true);
    assert.deepEqual(fast, slow);
    assert.deepEqual(fast.written, sent);
    for (const early of [true, false])
      assert.deepEqual(await duplex(commands, parts, early, 0, true), fast);
    const trace = JSON.parse(fs.readFileSync(join(path, "setup.json")));
    const expected = [];
    for (const e of trace) {
      if (e.branch === "end" && e.waiting && e.input !== 247)
        expected.push(["interrupted", e.input]);
      if (e.branch === "byteTimeout") expected.push(["timeout", undefined]);
      if (e.branch === "eoxTimeout")
        expected.push([s.eox < 128 ? "immediate" : "timeout", undefined]);
    }
    assert.deepEqual(
      fast.issues.map((v) => [v.reason, v.status]),
      expected,
    );
    assert.equal(
      fast.waits,
      trace.filter((e) => e.branch.endsWith("Done")).length,
    );
    let stops = 0,
      closes = 0;
    for (const [i, issue] of fast.issues.entries()) {
      const stop = await duplex(commands, parts, true, i + 1);
      assert.deepEqual(stop.issues, fast.issues.slice(0, i + 1));
      const prefix = commands
        .filter((m) => m.kind === "packet")
        .slice(0, issue.wait)
        .flatMap((m) => m.bytes);
      if (s.continue && issue.wait === 1) {
        prefix.splice(6);
        prefix.push(247);
        closes++;
      }
      assert.deepEqual(stop.written, prefix);
      const cancel = await duplex(commands, parts, true, i + 1, true);
      assert.deepEqual(cancel, stop);
      stops++;
    }
    assert.deepEqual(Buffer.from(doc.toBytes()), file);
    return {
      runs: 1,
      waits: fast.waits,
      bytes: sent.length,
      inputs: incoming.length,
      interrupted: expected.filter((x) => x[0] === "interrupted").length,
      timeout: expected.filter((x) => x[0] === "timeout").length,
      immediate: expected.filter((x) => x[0] === "immediate").length,
      stops,
      closes,
    };
  } finally {
    doc.close();
  }
}
async function main() {
  const [dir, group, ...ids] = process.argv.slice(2);
  const choices = { bulk, replies, status }[group];
  assert(
    choices && dir,
    "review321.cjs CAPTURES bulk|replies|status [keys...]",
  );
  const totals = {};
  const cases = ids.length
    ? ids
    : Object.keys(choices).filter((k) => fs.existsSync(join(dir, k + ".SON")));
  assert(cases.length);
  for (const key of cases) {
    try {
      const result = await compare(join(dir, key), choices[key]);
      for (const [k, v] of Object.entries(result))
        totals[k] = (totals[k] || 0) + v;
    } catch (e) {
      console.error(
        key,
        e.message.slice(0, 160),
        e.stack.split("\n").find((v) => v.includes("review321")),
      );
      process.exitCode = 1;
    }
  }
  console.log(totals);
}
if (require.main === module) void main();
module.exports = { duplex };
