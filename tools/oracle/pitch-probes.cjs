// Compare all twelve pitch classes in each of Notator's 15 key signatures.
// The added chord roots make the expected letter and accidental readable
// independently of the notehead and its accidental suppression.
async function pitchProbe(
  newSonDocument,
  key,
  minor,
  transpose = 0,
  spelling = 0,
) {
  const doc = await newSonDocument();
  try {
    doc.setArrangeMode(false);
    doc.createTrack(1, 0);
    doc.renameTrack(1, 0, "Spell");
    doc.setTrackNotes(
      1,
      0,
      Array.from({ length: 12 }, (_, i) => ({
        start: 192 * i,
        end: 192 * (i + 1),
        key: 60 + i,
        velocity: 80,
      })),
    );
    doc.setTrackStaffStyle(1, 0, {
      ...doc.trackStaffStyle(1, 0),
      upperClef: 1,
      upperKey: key,
      upperMinor: minor,
      upperTranspose: transpose,
      splitEnabled: false,
      interpretation: false,
    });
    for (let n = 0; n < 12; n++) {
      const i = doc.placeScoreSymbol(1, 0, {
        subtype: 59,
        spelling,
        value: n,
        tick: n * 192,
        yOffset: 11,
        text: " |",
      });
      if (i < 0) throw new Error("Could not insert chord " + n);
    }
    if (spelling) {
      for (const note of doc.trackScoreMetadata(1, 0).notes) {
        if (
          !doc.setNoteAttributes(1, 0, note.eventIndex, {
            ...note.attrs,
            enharmonicShift: spelling - 3,
          })
        )
          throw new Error("Could not set note spelling");
      }
    }
    return Buffer.from(doc.toBytes());
  } finally {
    doc.close();
  }
}
module.exports = { pitchProbe };
