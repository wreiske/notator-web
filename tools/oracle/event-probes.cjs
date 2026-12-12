// Synthetic files only. Exercise the web editor API, then load and re-save
// these songs with the original program via check321.py.
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
async function probe(create, scale, variant) {
  const doc = await create();
  try {
    if (scale === 2) doc.setHiRes1536(true);
    const edit = (op) => doc.applyEventEdit(1, 0, doc.eventSnapshot(1, 0), op);
    const insert = (fileTick, record) =>
      edit({ kind: "insert", fileTick, record });
    const set = (index, field, value) =>
      edit({ kind: "set", index, field, value });
    const note = (tick, key) =>
      insert(tick, {
        kind: "note",
        key,
        velocity: 92,
        channel: 3,
        length: 91 * scale,
      });
    if (variant === "notes") {
      note(-48 * scale + 1, 67);
      note(97 * scale + 1, 69);
      set(1, "data2", 42);
      set(2, "length", 101 * scale + 1);
      edit({
        kind: "shift",
        indices: [0, 1, 2],
        delta: 299 * scale,
        copy: true,
      });
      set(5, "channel", 11);
      set(4, "data1", 72);
      edit({ kind: "delete", indices: [7] });
    } else if (variant === "commands") {
      let i = 0;
      for (const [subtype, value] of [
        [1, 1145678],
        [2, -22],
        [2, 31],
        [1, 1810000],
        [3, 3],
        [4, 3],
        [5, 94],
        [10, 84],
        [50, 27],
        [100, 250],
        [100, 248],
        [101, 0],
        [101, 1],
        [100, 251],
        [100, 252],
      ]) {
        insert(1 + i++ * 48 * scale, {
          kind: "command",
          subtype,
          value,
          channel: 13,
        });
      }
    } else if (variant === "midi") {
      let i = 0;
      for (const status of [10, 11, 12, 13, 14])
        insert(1 + 48 * scale * i++, {
          kind: "midi",
          status,
          channel: 12,
          data1: 35,
          data2: status === 12 || status === 13 ? 0 : 84,
        });
      set(4, "bend", -1357);
      edit({
        kind: "shift",
        indices: [0, 1, 2, 3, 4],
        delta: 384 * scale,
        copy: true,
      });
    } else if (variant === "symbols") {
      note(1, 64);
      insert(3, {
        kind: "symbol",
        symbol: { subtype: 61, text: "Hello", value: 0 },
      });
      insert(103, {
        kind: "symbol",
        symbol: { subtype: 65, value: 64, kind: 0, lengthTicks: 384 },
      });
      edit({ kind: "text", index: 1, text: "Café" });
      edit({ kind: "shift", indices: [1, 3], delta: 482, copy: true });
    } else throw Error("Unknown variant");
    return doc.toBytes();
  } finally {
    doc.close();
  }
}
const variants = ["notes", "commands", "midi", "symbols"];
async function generate(dir) {
  require("../../tests/register.cjs");
  const { initSync } = require("../../lib/son-parser-wasm/son_parser.js");
  initSync({
    module: readFileSync(
      join(__dirname, "../../lib/son-parser-wasm/son_parser_bg.wasm"),
    ),
  });
  const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");
  mkdirSync(dir);
  for (const variant of variants)
    for (const scale of [1, 2]) {
      writeFileSync(
        join(dir, variant + "-" + 192 * scale + ".SON"),
        await probe(newSonDocument, scale, variant),
        { flag: "wx" },
      );
    }
}
if (require.main === module)
  generate(process.argv[2]).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { probe, variants };
