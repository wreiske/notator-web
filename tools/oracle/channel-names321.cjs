// A..D use nine-byte header records. The 32 E/F names share an
// eight-byte table in Setup. Give every cell a different label.
const assert = require("node:assert/strict");
const {
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdirSync,
} = require("node:fs");
const { resolve, join } = require("node:path");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const { plan } = require("./gesture321.cjs");
const { openSonDocument } = require("./midi-corpus.cjs");
const { newSonDocument } = require("../../lib/son-parser/wasm-adapter.ts");

const ports = "ABCDEF",
  characters = ports + "0123456789";
function label(port, ch) {
  const i = ((ch - 1) * 5) % 16;
  return (
    characters.repeat(2).slice(i, i + 5) +
    ports[port] +
    String(ch).padStart(2, "0")
  );
}
function offset(file, port, ch) {
  return port < 4
    ? 100 + 9 * (port * 16 + ch)
    : file.readUInt32BE(1024 + 7 * 4) +
        44 +
        0x4e8 +
        128 * (port - 4) +
        8 * (ch - 1);
}
async function prepare() {
  const doc = await newSonDocument();
  try {
    doc.setArrangeMode(false);
    const src = Buffer.from(doc.toBytes());
    const expected = Buffer.from(src);
    for (let p = 0; p < 6; p++)
      for (let c = 1; c <= 16; c++) {
        const a = offset(src, p, c);
        expected.write(label(p, c), a, 8, "ascii");
        if (p < 4) expected[a + 8] = 0;
      }
    return { src, expected };
  } finally {
    doc.close();
  }
}
function actions(p) {
  let actions = "28 @65 302,124 l L @44 50 @80 " + "42,142 l L @19 ".repeat(p);
  for (let i = 0; i < 16; i++) {
    const x = 2 * Math.floor((15 + 31 * i) / 2);
    actions += x + ",332 l L @31 c ";
  }
  actions += "114 @25 462,372 l L @68";
  return plan({ actions, capture: false });
}
async function main() {
  const [path, mode, ...filter] = process.argv.slice(2);
  assert(path && ["record", "compare"].includes(mode));
  const dir = resolve(path);
  mkdirSync(dir, { recursive: true });
  const { src, expected } = await prepare();
  const writer = await openSonDocument(src);
  const reader = await openSonDocument(expected);
  const glyphs = new Map();
  let seen = 0;
  for (let p = 0; p < 6; p++) {
    const name = ports[p];
    if (filter.length && !filter.includes(name)) continue;
    const file = join(dir, name),
      steps = actions(p);
    if (mode === "record") {
      writeFileSync(file + ".SON", expected, { flag: "wx" });
      writeFileSync(file + ".bin", Buffer.alloc(180, 254), { flag: "wx" });
      writeFileSync(file + ".json", steps, { flag: "wx" });
      execFileSync(
        "python3",
        [
          "-B",
          join(__dirname, "midi321.py"),
          file + ".SON",
          "--input",
          file + ".bin",
          "--editor",
          file + ".json",
          "--work",
          file,
          "--seconds",
          "20",
          "--save-result",
        ],
        { stdio: "inherit" },
      );
      continue;
    }
    assert.deepEqual(readFileSync(file + ".SON"), expected);
    assert.equal(readFileSync(file + ".json", "utf8"), steps);
    const screens = readdirSync(file)
      .filter((s) => /^\d+\.png$/.test(s))
      .sort((a, b) => parseInt(a) - parseInt(b));
    assert.equal(screens.length, 16);
    for (let c = 1; c <= 16; c++) {
      const title = label(p, c);
      const pixels = await sharp(join(file, screens[c - 1]))
        .extract({ left: 136, top: 136, width: 64, height: 12 })
        .greyscale()
        .raw()
        .toBuffer();
      for (let k = 0; k < 8; k++) {
        const cell = Array.from({ length: 12 }, (_, y) =>
          pixels.subarray(y * 64 + k * 8, y * 64 + k * 8 + 8).toString("hex"),
        ).join("");
        if (!glyphs.has(title[k])) glyphs.set(title[k], cell);
        assert.equal(
          cell,
          glyphs.get(title[k]),
          name + c + " character " + k + " should show " + title[k],
        );
      }
      assert.equal(reader.channelNames(p)[c - 1], title);
      assert(writer.setChannelName(c, title, p));
      seen++;
    }
  }
  if (mode === "compare") {
    assert.equal(seen, 96);
    assert.equal(new Set(glyphs.values()).size, 16);
    assert.deepEqual(Buffer.from(writer.toBytes()), expected);
    console.log({ labels: seen, characters: seen * 8 });
  }
  writer.close();
  reader.close();
}
if (require.main === module) void main();
module.exports = { label, offset, prepare };
