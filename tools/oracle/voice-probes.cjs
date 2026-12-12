// Synthetic reference events. The physical output stays fixed on channel 1.
const voices = {
  single: [false, [0, 1]],
  double: [true, [0, 1, 3]],
  master: [true, [1, 3]],
  third: [false, [0, 1, 3]],
};

async function voiceProbe(createDoc, name) {
  const doc = await createDoc();
  const [splitEnabled, active] = voices[name];
  try {
    doc.setTrackNotes(
      1,
      0,
      [71, 69, 64, 61, 60, 59, 57, 55].map((key, i) => ({
        start: i * 96,
        end: i * 96 + 84,
        key,
        velocity: 90,
      })),
    );
    const style = doc.trackStaffStyle(1, 0);
    doc.setTrackStaffStyle(1, 0, {
      ...style,
      splitEnabled,
      voices: style.voices.map((v, i) => ({
        ...v,
        channel: i,
        enabled: active.includes(i),
        stemDir: i % 2 === 0 ? "up" : "down",
      })),
    });
    doc.renameTrack(1, 0, name);
    const raw = doc.toBytes();
    const dv = new DataView(raw.buffer, raw.byteOffset);
    const base = dv.getUint32(0x400 + 32 * 4) + 44;
    for (let i = 0; i < 16; i++) {
      const b = base + i * 6 + 5;
      raw[b] = (raw[b] & 240) | ((i >> 1) % 4);
    }
    return raw;
  } finally {
    doc.close();
  }
}
module.exports = { voiceProbe, voices };
