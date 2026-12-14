// Compare the entire page, including blank margins. Distances use a square
// neighborhood on the printer's integer dot grid. A one-dot difference may
// be caused by rounding an antialiased edge. Keep it in the totals.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { cases, reference, surface } = require("./staff321.cjs");

function bitmap(path, { width, height }) {
  const data = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", path, "-c:v", "pbm", "-f", "image2pipe", "-"],
    { maxBuffer: 8 * 1024 * 1024 },
  );
  const header = Buffer.from(`P4\n${width} ${height}\n`);
  assert.deepEqual(data.subarray(0, header.length), header);
  const bits = data.subarray(header.length);
  assert.equal(bits.length, (width / 8) * height);
  return bits;
}

function ink(bytes, width, x, y) {
  return (
    x >= 0 &&
    x < width &&
    y >= 0 &&
    !!(bytes[(y * width + x) >> 3] & (128 >> (x & 7)))
  );
}

function distance(from, to, width) {
  assert.equal(from.length, to.length);
  const bins = Array(10).fill(0);
  for (let i = 0; i < from.length; i++) {
    if (!from[i]) continue;
    dots: for (let bit = 0; bit < 8; bit++) {
      const mask = 128 >> bit;
      if (!(from[i] & mask)) continue;
      if (to[i] & mask) {
        bins[0]++;
        continue;
      }
      const address = i * 8 + bit;
      const x = address % width,
        y = Math.floor(address / width);
      for (let r = 1; r < 9; r++) {
        for (let j = -r; j <= r; j++) {
          if (
            ink(to, width, x + j, y - r) ||
            ink(to, width, x + j, y + r) ||
            ink(to, width, x - r, y + j) ||
            ink(to, width, x + r, y + j)
          ) {
            bins[r]++;
            continue dots;
          }
        }
      }
      bins[9]++;
    }
  }
  return bins;
}

const sum = (values) => values.reduce((a, b) => a + b, 0);
function summarize(pages) {
  const total = (side) =>
    Array.from({ length: 10 }, (_, d) => sum(pages.map((p) => p[side][d])));
  const wanted = total("wanted"),
    drawn = total("drawn");
  assert.equal(wanted[0], drawn[0]);
  const both = wanted.map((v, d) => v + drawn[d]);
  return {
    pages: pages.length,
    original: sum(wanted),
    rendered: sum(drawn),
    common: wanted[0],
    distance2: sum(both.slice(2)),
    distance5: sum(both.slice(5)),
    distance9: sum(both.slice(9)),
  };
}

async function compare(path, p, effects) {
  const { render } = require("./staff-raster.cjs");
  const size = surface(p);
  const a = bitmap(path, size),
    b = await render(p, effects);
  return {
    wanted: distance(a, b, size.width),
    drawn: distance(b, a, size.width),
  };
}

async function main() {
  const [dir, ...names] = process.argv.slice(2);
  assert(dir, "Supply the directory of 3.21 print captures.");
  const pages = [];
  for (const key of names.length ? names : Object.keys(cases)) {
    const path = await reference(dir, key, false);
    const result = await compare(path, cases[key]);
    pages.push(result);
    if (process.env.SON_PRINT_DETAILS) console.log(key, summarize([result]));
  }
  console.log(summarize(pages));
}
if (require.main === module) void main();
module.exports = { bitmap, ink, distance, summarize, compare };
