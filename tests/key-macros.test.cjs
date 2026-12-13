const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { cases, area, src, apply } = require("../tools/oracle/macros321.cjs");
const { openSonDocument } = require("../tools/oracle/midi-corpus.cjs");
const {
  KeyBindings,
  atariKey,
  keyForCharacter,
  keyId,
  assignable,
  keyLabel,
  nameSequence,
  shiftMask,
  readKey,
  trackNumber,
  remainingKeys,
  reviewMacro,
} = require("../lib/notator/atari-keys.ts");
const saved = require("./fixtures/macros321.json");
const trigger = atariKey("KeyB", 1),
  ctx = { slot: 2, tracks: 16 };
const keys = (...body) => ({
  trigger,
  actions: body.map((k) => ({
    type: "key",
    key: typeof k === "string" ? atariKey(k) : k,
  })),
});

test("Macros • original File → Save SONG fingerprints match the full 1000-byte block", async () => {
  let n = 0;
  for (const [name, edits, preset] of cases) {
    if (name === "pointer") continue;
    const d = await openSonDocument(await src(preset));
    try {
      const bank = apply(d, edits);
      const bytes = Buffer.from(d.toBytes());
      assert.equal(
        createHash("sha256").update(area(bytes)).digest("hex"),
        saved[name],
        name,
      );
      const reloaded = await openSonDocument(bytes);
      assert.deepEqual(reloaded.keyMacros(), bank, name);
      assert(bytes.equals(reloaded.toBytes()));
      reloaded.close();
      n++;
    } finally {
      d.close();
    }
  }
  assert.equal(n, 31);
});

test("Macros • preserve pointer coordinates, wait residue, and trailing cells on a keyboard edit", async (t) => {
  const bytes = await src();
  const data = area(bytes);
  data.write("011e0041912d008918a30007112d00890000000000000000", 0, "hex");
  data[989] = 77;
  const d = await openSonDocument(bytes);
  t.after(() => d.close());
  const a = d.keyMacros();
  assert.deepEqual(a.entries[0].actions, [
    { type: "pointer", x: 301, y: 137, buttons: 2, modifiers: 0 },
    { type: "wait", count: 7 },
    { type: "pointer", x: 301, y: 137, buttons: 0, modifiers: 0 },
  ]);
  assert(!reviewMacro(a.entries[0], ctx).plan);
  const b = d.recordKeys(a.revision, trigger, nameSequence("DEADNITE"));
  assert.equal(b.entries.length, 2);
  assert.deepEqual(b.entries[0], a.entries[0]);
  const next = Buffer.from(d.toBytes());
  assert.equal(area(next)[989], 77);
  area(next).set(data);
  assert(bytes.equals(next));
  assert.throws(() => d.recordKeys(a.revision, trigger, []), /changed/);
  const full = Buffer.from(d.toBytes());
  assert.throws(
    () =>
      d.recordKeys(b.revision, trigger, Array(248).fill(atariKey("ArrowDown"))),
    /fit/,
  );
  assert(full.equals(d.toBytes()));
});

test("Macros • unrecognized or truncated records cannot turn into commands", async () => {
  for (const lead of [
    "548f23c00005b048",
    "0102002101000000",
    "0102002108008000",
    "0102002108000100",
  ]) {
    const bytes = await src(),
      data = area(bytes);
    data.fill(8);
    data.write(lead, 0, "hex");
    const d = await openSonDocument(bytes);
    assert.throws(() => d.keyMacros(), /Unrecognized/);
    assert.throws(() => d.recordKeys("ok", trigger, []));
    assert(bytes.equals(d.toBytes()));
    d.close();
  }
});

test("Macros • case, distinct Shift keys, number row, keypad and track boundaries", () => {
  assert.deepEqual(keyForCharacter("K"), { scan: 37, modifiers: 2, ascii: 75 });
  assert.deepEqual(keyForCharacter("k"), {
    scan: 37,
    modifiers: 0,
    ascii: 107,
  });
  let mask = shiftMask(0, "ShiftRight", true);
  const incoming = { code: "KeyB", shiftKey: true };
  assert.deepEqual(readKey(incoming, mask), trigger);
  assert.equal(keyLabel(trigger), "R Shift + B");
  mask = shiftMask(mask, "ShiftLeft", true);
  mask = shiftMask(mask, "ShiftRight", false);
  const left = readKey(incoming, mask);
  assert(!assignable(left));
  assert.notEqual(keyId(left), keyId(trigger));
  assert(assignable(atariKey("F2", 2)));
  assert.equal(trackNumber(atariKey("Digit1"), 0, 16), null);
  assert.equal(trackNumber(atariKey("Numpad1"), 9, 16), 0);
  assert.equal(trackNumber(atariKey("Numpad6", 2), 9, 16), 15);
  assert.equal(trackNumber(atariKey("Numpad0", 2), 0, 16), 9);
  assert.equal(trackNumber(atariKey("ArrowDown"), 15, 16), 15);
  assert.equal(trackNumber(atariKey("ArrowUp"), 0, 16), 0);
  assert.equal(trackNumber(atariKey("ArrowDown"), 15, 32), 16);
  assert.equal(nameSequence("123456789"), null);
  assert.equal(nameSequence("🎷"), null);
  assert.equal(
    remainingKeys({ capacity: 249, entries: [], used: 0 }, trigger),
    247,
  );
});

test("Macros • review full sequence before any operation, including the manual's E then M", () => {
  const jump = keys("KeyE", "KeyM");
  assert(!reviewMacro(jump, ctx).plan);
  assert.equal(reviewMacro(jump, { ...ctx, events: true }).plan.open, "rmg");
  assert.equal(reviewMacro(keys("KeyE", "KeyK"), ctx).plan.open, "matrix");
  const names = keys(
    "ArrowDown",
    ...nameSequence("KICK"),
    "ArrowDown",
    ...nameSequence("SNARE"),
    ...nameSequence("Verse", true),
  );
  assert.deepEqual(reviewMacro(names, ctx).plan.changes, [
    { slot: 3, pattern: false, name: "KICK" },
    { slot: 4, pattern: false, name: "SNARE" },
    { slot: 4, pattern: true, name: "Verse" },
  ]);
  assert(
    !reviewMacro(keys("ArrowDown", "KeyO", atariKey("KeyS", 8)), ctx).plan,
  );
  assert(!reviewMacro(keys("ArrowDown", trigger), ctx).plan);
  assert(!reviewMacro(keys(...nameSequence("bass"), "KeyC"), ctx).plan);
  assert(!reviewMacro(keys(...nameSequence("bass").slice(0, -1)), ctx).plan);
  assert(!reviewMacro(keys({ scan: 50, ascii: 0, modifiers: 0 }), ctx).plan);
});

test("Macros • a song cannot enable itself, reuse approval on another page, or change a binding in place", async (t) => {
  const doc = await openSonDocument(await src());
  t.after(() => doc.close());
  const bindings = new KeyBindings();
  const a = apply(doc, [[trigger, [atariKey("KeyE"), atariKey("KeyM")]]]);
  const entry = a.entries[0],
    eventCtx = { ...ctx, events: true };
  assert(!bindings.match(doc, trigger, eventCtx));
  assert(!bindings.enable(doc, entry, ctx));
  assert(bindings.enable(doc, entry, eventCtx));
  assert(!bindings.match(doc, trigger, ctx));
  assert.equal(bindings.match(doc, trigger, eventCtx).open, "rmg");
  const copy = await openSonDocument(doc.toBytes());
  t.after(() => copy.close());
  assert(!bindings.match(copy, trigger, eventCtx));
  apply(doc, [[trigger, [atariKey("KeyJ")]]]);
  assert(!bindings.match(doc, trigger, eventCtx));
  apply(doc, [[trigger, entry.actions.map((a) => a.key)]]);
  assert(!bindings.match(doc, trigger, eventCtx));
});

test("Macros • apply several names atomically and initialize empty tracks", async (t) => {
  const d = await openSonDocument(await src());
  t.after(() => d.close());
  const original = Buffer.from(d.toBytes());
  const labels = [
    { pattern: 1, track: 1, name: "Kick" },
    { pattern: 1, name: "Verse" },
  ];
  assert.throws(() =>
    d.nameParts([...labels, { pattern: 1, track: 16, name: "Wrong" }]),
  );
  assert(original.equals(d.toBytes()));
  d.nameParts(labels);
  assert.equal(
    d.playerSong().patterns.find((p) => p.index === 1).name,
    "Verse",
  );
  const b = Buffer.from(d.toBytes()),
    start = b.readUInt32BE(1024 + 4 * 33);
  assert.equal(b.subarray(start + 22, start + 30).toString(), "Kick    ");
});
