// Anonymous score marks for visual comparison with 3.21. No reference
// fonts or screenshots are bundled.
const variants = {
  dynamics: [62, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  emphasis: [62, [9, 10, 11, 12, 13, 14]],
  accents: [67, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  fermata: [67, [16, 17, 18, 19, 20, 21, 22, 23, 24]],
  direction: [63, [0, 1, 2, 3, 4, 5, 6]],
  ornament: [66, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
  slurs: [64, [58, 61, 63, 65, 67, 70], 384],
  lines: [65, [0, 1, 2, 3, 4, 5, 6, 7], 384],
  graphic: [75, [59, 60, 61, 62, 63, 64, 65, 66, 67, 68]],
  chords: [59, [0, 1, 2, 3, 4, 8, 10, 11, 0x15, 0x1a]],
  tempo: [74, [60, 76, 90, 100, 110, 120], 384],
  arpeggio: [73, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  repeat: [68, [1, 2, 1], 768],
  rests: [69, [2, 4], 1536],
  barlines: [56, [1, 2, 4, 6, 8], 768],
  meter: [55, [], 768],
};
async function symbolProbe(create, name) {
  const doc = await create();
  try {
    const [subtype, values, step = 192] = variants[name];
    const len = subtype < 58 ? 768 : 192;
    doc.setTrackNotes(
      1,
      0,
      Array.from({ length: 24 }, (_, i) => ({
        start: i * len,
        end: (i + 1) * len,
        key: 69,
        velocity: 90,
      })),
    );
    doc.renameTrack(1, 0, name.slice(0, 8));
    for (const [i, v] of values.entries()) {
      const mark = {
        subtype,
        value: v,
        tick: (i + Number(subtype === 56)) * step,
        yOffset: subtype === 64 ? 0 : 12,
        lengthTicks: 288,
      };
      if (subtype === 65)
        Object.assign(mark, {
          kind: v,
          value: v < 2 ? 4 : 64,
          text: v === 3 ? "1." : null,
        });
      if (subtype === 59) mark.text = " m|7";
      if (subtype === 74) mark.kind = i;
      if (doc.placeScoreSymbol(1, 0, mark) < 0)
        throw new Error("Failed to place " + name);
    }
    if (subtype === 55)
      for (const [tick, n, d] of [
        [768, 3, 4],
        [1344, 6, 8],
        [1920, 5, 8],
      ]) {
        if (!doc.changeMeter(tick, n, d))
          throw new Error("Failed to place meter");
      }
    return doc.toBytes();
  } finally {
    doc.close();
  }
}
module.exports = { variants, symbolProbe };
