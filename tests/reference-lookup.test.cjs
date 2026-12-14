const {
  test,
  assert,
  mount,
  h,
  $,
  button,
  setValue,
  click,
  press,
} = require("./dom.cjs");
const { replay } = require("../tools/oracle/reference321.cjs");
const { newSonDocument } = require("../lib/son-parser/wasm-adapter.ts");
const { ReferenceLookup } = require("../components/dialogs/SyncReference.tsx");

test("Both 3.21 reference lookups match 16,078 original results over fixed and changing tempos", async () => {
  assert.deepEqual(await replay(), {
    songs: 80,
    tick: 4320,
    time: 5879,
    snap: 5879,
    negative: 480,
    missing: 1793,
    sha256: "9732392e0c4e52268c6b0beeced7cc4617c4d0b74346bb94e3bc8487bd1dc6c6",
  });
});
if (process.env.SON_321_PAL_REF)
  test("The 801-point archive reference matches 4,005 original lookups", async () => {
    assert.deepEqual(
      await replay("test", undefined, process.env.SON_321_PAL_REF),
      {
        songs: 1,
        tick: 1602,
        time: 1602,
        snap: 801,
        negative: 0,
        missing: 3,
        sha256:
          "750e7f8ae8dd0f1a35a082ea8d14e85d00a0e42b62d94df8afb272cfdb7896bc",
      },
    );
  });

for (const scale of [1, 2])
  test(
    "Lookup shows pickups, frame rounding and the final boundary at scale " +
      scale,
    async (t) => {
      const doc = await newSonDocument();
      t.after(() => doc.close());
      if (scale === 2) doc.setHiRes1536(true);
      const start = 7200000;
      doc.createFixedRef(0, 384, 1200000, start, 1);
      const before = doc.toBytes();
      await mount(
        t,
        h(ReferenceLookup, {
          doc,
          reference: doc.refTrack(),
          step: 1 / scale,
          currentTick: 0,
          code: 1,
        }),
      );
      const time = () => $('[aria-label="Timecode to find"]');
      const tick = $('[aria-label="Tick to find"]');
      const output = () => $('[role="status"]').textContent;
      const find = async (sf) => {
        await setValue(time(), String(start + sf));
        await click(button("SMPTE → Tick"));
      };
      assert.equal(time().value, "01:00:00:00.00");
      await find(-6);
      assert.match(output(), /Lead-in/);
      assert.equal(tick.value, "-1");
      await find(1999);
      assert.equal(tick.value, scale === 2 ? "383.5" : "383");
      await find(2000);
      assert.match(output(), /last reference point/);
      await click($('input[type="checkbox"]'));
      assert.equal(output(), "");
      await find(59);
      assert.equal(tick.value, "0");
      await find(60);
      assert.equal(tick.value, "15");
      await setValue(time(), "bad");
      await click(button("SMPTE → Tick"));
      assert.match(output(), /format/);
      await setValue(tick, "0.25");
      await press(tick, "Enter");
      assert.match(output(), /whole/);
      await setValue(tick, "192");
      await click(button("Tick → SMPTE"));
      assert.equal(time().value, "01:00:00:12.40");
      assert.deepEqual(doc.toBytes(), before);
    },
  );
