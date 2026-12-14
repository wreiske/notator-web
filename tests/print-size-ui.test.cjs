const {
  test,
  assert,
  act,
  mount,
  window,
  h,
  $,
  all,
  button,
  setValue,
  click,
} = require("./dom.cjs");
const { PrintSizeCheck } = require("../components/score/PrintSizeCheck.tsx");
const { imageProfile } = require("../lib/score/img.ts");

test("printed size preview rejects clipped pages, accepts comma decimals and keeps one setup for the job", async (t) => {
  const original = window.HTMLCanvasElement.prototype.getContext;
  let draws = 0;
  window.HTMLCanvasElement.prototype.getContext = () => ({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {
      draws++;
    },
  });
  t.after(() => {
    window.HTMLCanvasElement.prototype.getContext = original;
  });
  const profile = imageProfile("img72", "a4", 72);
  const bits = new Uint8Array(
    Math.ceil(profile.printer.width / 8) * profile.printer.height,
  );
  bits[0] = 128;
  let sent;
  const ui = (page) =>
    h(PrintSizeCheck, {
      page,
      total: 2,
      profile,
      bits,
      save: async (settings) => {
        sent = settings;
        return "Page 2. The right edge needs 0.3 mm more space.";
      },
    });
  const rerender = await mount(t, ui(1));
  assert(!$("canvas"));
  await act(async () => {
    await click($("summary"));
    await new Promise((r) => setTimeout(r, 15));
  });
  assert($("canvas"));
  assert.equal(draws, 1);
  const [across, down, margin, right, lower] = all("input");
  const [paper, rotation] = all("select");
  const submit = () => button("Save print copy (.PDF)");
  await setValue(across, "");
  assert(submit().disabled);
  await setValue(across, "98,0");
  await setValue(down, "102");
  await setValue(margin, "50");
  assert(submit().disabled);
  assert.match($("[role=status]").textContent, /left edge/);
  await setValue(margin, "2");
  assert(!submit().disabled);
  await click(all("summary")[1]);
  await setValue(right, "0.5");
  await setValue(lower, "-2");
  assert.equal(sent, undefined);
  assert.equal(draws, 1);
  await act(async () => submit().click());
  assert.deepEqual(sent, {
    stock: "a4",
    landscape: false,
    across: 98,
    down: 102,
    margin: 2,
    right: 0.5,
    lower: -2,
  });
  assert.match($("[role=alert]").textContent, /Page 2/);
  await rerender(ui(2));
  assert.equal(across.value, "98,0");
  await setValue(rotation, "wide");
  assert.equal(across.value, "100");
  assert.equal(right.value, "0");
  assert(!$("[role=alert]"));
  await setValue(across, "97");
  await setValue(paper, "letter");
  assert.equal(across.value, "100");
  await setValue(margin, "8");
  await click(button("Reset measurements"));
  assert.equal(margin.value, "0");
  assert.equal(paper.value, "letter");
  assert.equal(rotation.value, "wide");
  assert(bits[0] === 128 && bits.subarray(1).every((b) => b === 0));
});
