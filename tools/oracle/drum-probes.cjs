// Run with --score for notation, or without it to check the output keys.
const cases = [
  "map0",
  "map1",
  "map2",
  "map3",
  "single",
  "beam0",
  "beam1",
  "poly",
  "split",
  "transpose",
  "display",
  "heads",
];
async function drumProbe(create, name) {
  const d = await create();
  try {
    const m = d.drumMap();
    const beam = name.startsWith("beam") || name === "poly" || name === "split";
    const flags = Number(name.at(-1)) || 0;
    m.globalFlags = flags;
    const length = beam ? 8 : 12,
      step = beam ? 96 : 192;
    for (let i = 0; i < length; i++) {
      m.names[60 + i] = "hit" + (i % 10);
      m.attr[60 + i] = i | ((i % 4) << 4);
      m.outNote[60 + i] = beam ? [64, 79, 62, 81, 60, 80, 62, 72][i] : 71;
    }
    d.setDrumMap(m);
    d.setTrackNotes(
      1,
      0,
      Array.from({ length }, (_, i) => ({
        start: i * step,
        end: (i + 1) * step,
        key: 60 + i,
        velocity: 90,
      })),
    );
    const style = d.trackStaffStyle(1, 0);
    d.setTrackStaffStyle(1, 0, {
      ...style,
      drumStaff: true,
      splitEnabled: name === "split",
      flag0bBit5: name === "single",
      upperTranspose: name === "display" ? 12 : 0,
      voices: beam
        ? style.voices.map((v, i) => ({
            ...v,
            channel: 15 - i,
            enabled: name === "poly" || name === "split",
            stemDir: i % 2 === 0 ? "up" : "down",
          }))
        : style.voices,
    });
    if (name === "transpose")
      d.setTrackParams(1, 0, {
        ...d.songData().patterns.find((p) => p.index === 1).tracks[0].params,
        transpose: 12,
      });
    if (name === "heads") {
      for (const n of d.trackScoreMetadata(1, 0).notes)
        d.setNoteAttributes(1, 0, n.eventIndex, { ...n.attrs, notehead: 5 });
    }
    d.renameTrack(1, 0, name.slice(0, 8));
    return d.toBytes();
  } finally {
    d.close();
  }
}
module.exports = { drumProbe, cases };
