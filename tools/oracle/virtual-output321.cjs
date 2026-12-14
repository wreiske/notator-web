// Local macOS test. The only output is a newly created, receive-only
// CoreMIDI destination. No physical ports, MIDI input, sound or SysEx.
// The browser can fetch only the local export and generated launch probes.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { tmpdir } = require("node:os");
const { execFileSync, spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { chromium } = require("playwright-core");
const { song } = require("./launch321.cjs");
const { wire } = require("./midi-reference.cjs");

async function sink(exe, label) {
  execFileSync("xcrun", [
    "clang",
    "-O2",
    "-Wno-deprecated-declarations",
    join(__dirname, "core-midi-sink.c"),
    "-framework",
    "CoreMIDI",
    "-framework",
    "CoreFoundation",
    "-o",
    exe,
  ]);
  const child = spawn(exe, [label], { stdio: ["pipe", "pipe", "inherit"] });
  const done = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  assert.equal((await lines.next()).value, "ready " + label);
  async function read() {
    child.stdin.write("r");
    const packets = [];
    for (;;) {
      const { value: line, done } = await lines.next();
      assert(!done, "CoreMIDI destination stopped");
      if (line === "end") return packets;
      // CoreMIDI coalesces multiple messages with the same timestamp.
      const [callback, stamp, hex] = line.split(" ");
      const data = Buffer.from(hex, "hex");
      for (let start = 0; start < data.length;) {
        const status = data[start];
        const size = status >= 248 ? 1 : 3; // These probes use only F2, notes, CC and real time.
        assert(
          [0xf2, 0xf8, 0xfa, 0xfc].includes(status) ||
            [9, 11].includes(status >> 4),
        );
        assert(start + size <= data.length);
        packets.push({
          time: +stamp,
          callback: +callback,
          bytes: [...data.subarray(start, start + size)],
        });
        start += size;
      }
    }
  }
  return {
    read,
    async close() {
      child.stdin.end();
      assert.equal((await done)[0], 0);
    },
  };
}

async function pageFor(browser, label, bytes, din, counter) {
  const p = await browser.newPage({
    permissions: ["midi", "midi-sysex"],
    serviceWorkers: "block",
    viewport: { width: 1440, height: 960 },
  });
  p.setDefaultTimeout(7000);
  const origin = "http://127.0.0.1";
  const root = resolve("out");
  await p.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== origin) return r.abort();
    if (u.pathname.startsWith("/demos/"))
      return r.fulfill({
        body: bytes,
        contentType: "application/octet-stream",
      });
    const path = resolve(
      root,
      "." + decodeURI(u.pathname) + (u.pathname === "/player" ? ".html" : ""),
    );
    if (
      !path.startsWith(root + "/") ||
      !fs.statSync(path, { throwIfNoEntry: false })?.isFile()
    )
      return r.abort();
    return r.fulfill({ path });
  });
  await p.addInitScript((label) => {
    const request = navigator.requestMIDIAccess.bind(navigator);
    window.log = [];
    Object.defineProperty(navigator, "requestMIDIAccess", {
      value: async () => {
        const access = await request({ sysex: false });
        const matches = [...access.outputs.values()].filter(
          (o) => o.name === label,
        );
        if (matches.length !== 1) throw Error("Missing test destination");
        const native = matches[0];
        await native.open();
        const port = {
          id: native.id,
          name: label,
          state: "connected",
          type: "output",
          manufacturer: "",
          send(data, at) {
            if (
              native.name !== label ||
              native.state !== "connected" ||
              data.includes(240)
            )
              throw Error("Test port unavailable");
            window.log.push([performance.now(), at, ...data]);
            if (!window.scheduled && data[0] >> 4 === 9 && data[2]) {
              window.scheduled = true;
              setTimeout(() => {
                window.stopAt = performance.now();
                document.querySelector("#transport-stop").click();
              }, window.delay);
            }
            native.send(data, at);
          },
        };
        if (native.clear) port.clear = () => native.clear();
        return {
          inputs: new Map(),
          outputs: new Map([[native.id, port]]),
          sysexEnabled: false,
        };
      },
    });
  }, label);
  await p.goto(origin + "/player?demo=alexa");
  await p.locator("#transport-start").waitFor();
  if (await p.locator("dialog[open]").count()) await p.keyboard.press("Escape");
  async function choose(menu, text) {
    await p.locator("#menu-" + menu).click();
    await p.getByText(text, { exact: false }).first().click();
  }
  await choose("midi", "MIDI Settings & 6-Port");
  const select = p.locator("#midi-output-select");
  await select.selectOption({ label });
  await p.locator("#midi-settings-close").click();
  if (din) {
    await choose("flags", "MIDI output timing");
    await choose("flags", "DIN running status");
  }
  if (counter) {
    await choose("midi", "Studio check");
    const panel = p.locator("#studio-check");
    const details = panel
      .locator("details")
      .filter({ hasText: "Atari running status" });
    await details.locator("summary").click();
    await panel.getByLabel("3.21 counter recording").setInputFiles(counter);
    await details.getByRole("button", { name: "Use recorded counter" }).click();
    await details.getByText(/Start uses this recording/).waitFor();
    await p.keyboard.press("Escape");
  }
  await p.waitForTimeout(100);
  return p;
}

async function play(p, packets, delay) {
  await packets.read();
  await p.evaluate((ms) => {
    window.delay = ms;
    window.log = [];
    window.stopAt = 0;
    window.scheduled = false;
  }, delay);
  await p.locator("#transport-start").click();
  await p.waitForFunction(() => window.stopAt > 0);
  // Cover the entire old 150 ms lookahead, including a late sent Stop.
  await p.waitForTimeout(225);
  const [at, log] = await p.evaluate(() => [window.stopAt, window.log]);
  const stream = await packets.read();
  const start = stream.findIndex((m) => m.bytes[0] === 250);
  const silence = stream.findIndex(
    (m, i) => i > start && m.bytes[0] === 176 && m.bytes[1] === 64,
  );
  const stop = stream.findIndex((m, i) => i > start && m.bytes[0] === 252);
  assert(start >= 0 && silence > start && stop > silence);
  const stale = stream
    .slice(silence + 1)
    .filter((m) => m.bytes[0] >> 4 !== 11 && m.bytes[0] !== 252);
  const stopCall = log.find(([t, , s]) => t >= at && s === 252);
  const released = log.find(([t, , s, c]) => t >= at && s === 176 && c === 64);
  assert(stopCall && released);
  return {
    stream: stream.slice(0, silence),
    stale,
    late: stream.length - stop - 1,
    tail: Math.max(0, (stopCall[1] ?? stopCall[0]) - released[0]),
    log,
  };
}

function distribution(data) {
  const sorted = [...data].sort((a, b) => a - b);
  const at = (f) => +sorted[Math.floor((sorted.length - 1) * f)].toFixed(3);
  return { count: data.length, median: at(0.5), p99: at(0.99), max: at(1) };
}

async function stopCheck(browser, label, packets) {
  const p = await pageFor(browser, label, await song(60, 1, 1), false);
  const delays = [
    1, 4, 7, 11, 14, 18, 22, 24, 26, 28, 29, 31, 36, 41, 43, 47, 50, 53, 56, 58,
    60, 61, 66, 69, 72, 74, 77, 82, 85, 92, 113, 129, 145, 161, 164, 171, 178,
    212, 300, 489, 505, 625, 997, 1010, 1217, 1329, 1557, 1831,
  ];
  const tails = [];
  let stale = 0,
    late = 0;
  for (const d of [...delays, ...delays]) {
    const r = await play(p, packets, d);
    assert(r.stream.some((m) => m.bytes[0] >> 4 === 9 && m.bytes[2]));
    tails.push(r.tail);
    stale += r.stale.length;
    late += r.late;
    await p.locator("#transport-stop").click();
    await p.waitForTimeout(90);
  }
  await p.close();
  console.log({ stale, late, tailMs: distribution(tails) });
  assert.equal(stale, 0);
  assert.equal(late, 0);
}

async function launchCheck(browser, label, packets, dir, keys) {
  const messages = [],
    clocks = [],
    callbacks = [],
    missed = [];
  let count = 0,
    skipped = 0,
    late = 0,
    stale = 0;
  for (const name of fs
    .readdirSync(dir)
    .filter((n) => /^\d+(\.\d+)?_[12]_\d+\.SON$/.test(n))
    .sort()) {
    const key = name.slice(0, -4);
    if (keys.length && !keys.includes(key)) continue;
    const [tempo, scale, tracks] = key.split("_").map(Number);
    assert([1, 4, 16].includes(tracks));
    const bytes = await song(tempo, scale, tracks);
    assert.deepEqual(bytes, fs.readFileSync(join(dir, name)));
    const ref = wire(join(dir, key, "midi.txt"));
    const counter =
      process.env.ORACLE_REPLAY === "1"
        ? join(dir, key, "counter.json")
        : undefined;
    const p = await pageFor(browser, label, bytes, true, counter);
    const run = await play(p, packets, Math.ceil(75000 / tempo + 210));
    await p.close();
    count++;
    late += run.late;
    stale += run.stale.length;
    const clock = run.stream.filter((m) => m.bytes[0] === 248);
    const notes = run.stream.filter((m) => m.bytes[0] >> 4 === 9);
    const expected = ref.messages.filter((m) => m.bytes[0] >> 4 === 9);
    if (counter) {
      const positions = (list) =>
        list.filter((m) => m.bytes[0] === 242).map((m) => m.bytes);
      assert.deepEqual(
        positions(run.stream),
        positions(ref.messages),
        key + " startup pointer",
      );
    }
    const offset = clock[0].time - ref.clocks[0];
    if (process.env.SON_MIDI_DETAILS) {
      fs.writeFileSync(
        join(process.env.SON_MIDI_DETAILS, key + ".json"),
        JSON.stringify({ ref, run }),
      );
    }
    assert(clock.length >= 24 && ref.clocks.length >= 24, key);
    if (
      JSON.stringify(notes.map((m) => m.bytes)) !==
      JSON.stringify(expected.map((m) => m.bytes))
    ) {
      const mismatch = notes.findIndex(
        (m, i) => String(m.bytes) !== String(expected[i]?.bytes),
      );
      console.log({
        key,
        observed: notes.length,
        expected: expected.length,
        mismatch,
        actual: notes[mismatch]?.bytes,
        original: expected[mismatch]?.bytes,
      });
      skipped++;
      continue;
    }
    for (const [now, at, status] of run.log) {
      if (status === 240) throw Error("Unexpected SysEx");
      if (at != null && at > 0) missed.push(Math.max(0, now - at));
    }
    for (let i = 0; i < 24; i++)
      clocks.push(Math.abs(clock[i].time - offset - ref.clocks[i]));
    for (const [i, m] of notes.entries())
      messages.push(Math.abs(m.time - offset - expected[i].time));
    for (const m of run.stream) callbacks.push(Math.abs(m.callback - m.time));
    if (count % 15 === 0) console.log({ count, skipped });
  }
  assert(count > 0);
  console.log({ count, skipped, late, stale });
  for (const [series, list] of Object.entries({
    messages,
    clocks,
    callbacks,
    missed,
  }))
    if (list.length) console.log(series, distribution(list));
  assert.equal(skipped + late + stale, 0);
}

async function main() {
  const [dir, ...keys] = process.argv.slice(2);
  assert(
    process.platform === "darwin" && dir,
    "Run with 'stop' or a launch321.cjs capture directory on macOS",
  );
  assert(fs.existsSync("out/player.html"), "Build the player first");
  const scratch = fs.mkdtempSync(join(tmpdir(), "midi-"));
  const label = "NotatorTest" + randomUUID().slice(0, 12);
  try {
    const packets = await sink(join(scratch, "sink"), label);
    try {
      const browser = await chromium.launch({
        executablePath:
          process.env.SON_CHROME ??
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        args: ["--mute-audio"],
      });
      try {
        console.log(browser.version());
        if (dir === "stop") await stopCheck(browser, label, packets);
        else await launchCheck(browser, label, packets, dir, keys);
      } finally {
        await browser.close();
      }
    } finally {
      await packets.close();
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
void main();
