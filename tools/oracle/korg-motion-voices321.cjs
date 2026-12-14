// Exercise pitch, filter and aftertouch parameters with a second set of
// edit buffers. These are for Hatari's file-only MIDI adapter.
const { checkBank } = require("./bank-playback321.cjs");
const base = require("./korg-voices321.cjs");

function motion(n) {
  const p = base.program(n);
  const level = (i) => ((i * 41) % 199) - 99;
  const sign = n % 2 ? 1 : -1;
  p.set([0xe0 | (n % 4), n, n % 25, n + 1], 19);
  p.set([0x60 | (3 - (n % 4)), n + 8, n % 33, 89 - n], 23);
  p.set([sign * (n % 13), n, level(n), 99 - n, level(n + 1)], 27);
  p.set([level(n + 4), n, 80 - n, 99 - n, n % 31], 33);
  for (const i of [0, 40]) {
    const j = n + i;
    p.set(
      [
        level(j),
        j % 41,
        level(j + 1),
        j % 99,
        99 - (j % 100),
        level(j + 2),
        level(j + 3),
        level(j + 4),
      ],
      63 + i,
    );
    p.set([j % 100, 99 - (j % 100)], 75 + i);
    p.set([(j * 31) & 255, (255 - j * 3) & 255], 99 + i);
  }
  return p;
}

async function input(n, scale) {
  return base.input(n, scale, motion, [
    [13, 40, 127, 0],
    [11, 48, 1, 95],
    [13, 65, 0, 0],
    [11, 90, 1, 0],
    [13, 130, 0, 0],
  ]);
}

module.exports = { input, motion };
if (require.main === module)
  void checkBank(
    Array.from({ length: 64 }, (_, i) => i),
    input,
  );
