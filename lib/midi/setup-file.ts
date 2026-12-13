// Load a companion bank into a disposable document. No MIDI connection,
// origin song, or cloud object is needed to inspect these bytes.
import { newSonDocument, openSonDocument } from "@/lib/son-parser/wasm-adapter";
import { u20Libraries } from "./roland-u20";
import { k1Libraries } from "./kawai-k1";
import { hrLibraries } from "./hr16";
import { m1Libraries } from "./korg-m1";

export const MAX_SETUP_FILE = 2 * 1024 * 1024;
// The picker closes the temporary WASM document immediately. Keep a
// private snapshot only for banks with exportable patterns. Reopening
// this copy never consults the active song, even if its slot is identical.
function companionDrumExport(bytes: Uint8Array) {
  const snapshot = Uint8Array.from(bytes).buffer;
  return async (index: number, slot: number, song: boolean, number: number) => {
    const copy = await openSonDocument(snapshot);
    try {
      return copy.exportHr16Midi(index, slot, song, number);
    } finally {
      copy.close();
    }
  };
}

export async function readSetupFile(bytes: Uint8Array, notator = false) {
  if (!bytes.length || bytes.length > MAX_SETUP_FILE)
    throw new Error("Choose a nonempty SON, MIDI or SysEx file up to 2 MB.");
  const doc = notator
    ? await openSonDocument(Uint8Array.from(bytes).buffer)
    : await newSonDocument();
  try {
    if (!notator) {
      doc.setArrangeMode(false);
      if (bytes[0] === 0xf0) {
        doc.createTrack(1, 0);
        let count = 0;
        for (let pos = 0; pos < bytes.length;) {
          const end = bytes.indexOf(247, pos + 1);
          if (
            bytes[pos] !== 240 ||
            end < 0 ||
            end - pos + 1 > 65536 ||
            count >= 1024 ||
            bytes.subarray(pos + 1, end).some((b) => b & 128) ||
            doc.addSysexPacket(1, 0, count, bytes.subarray(pos, end + 1)) < 0
          ) {
            throw new Error(
              "Expected complete SysEx messages in a supported size.",
            );
          }
          count++;
          pos = end + 1;
        }
      } else if (String.fromCharCode(...bytes.subarray(0, 4)) === "MThd") {
        doc.importMidi(1, bytes);
      } else
        throw new Error(
          "Choose a .syx or Standard MIDI File containing a bank.",
        );
    }
    const song = doc.songData();
    const k1 = k1Libraries(song.kawaiK1);
    const u20 = u20Libraries(song.rolandU20).filter(
      (b) => b.patches.length || b.timbres.length || b.rhythms.length,
    );
    const gs = (song.soundCanvas?.libraries ?? []).filter(
      (b) => b.parts.length || b.kits.length,
    );
    // The backup song's arrangement selects sounds for that song.
    // It has no authority over the song currently in the player.
    const hr16 = hrLibraries(song.hr16 && { ...song.hr16, timeline: [] });
    const m1 = m1Libraries(song.korgM1 && { ...song.korgM1, timeline: [] });
    const gsWarnings = song.soundCanvas?.warnings ?? [];
    const warnings = Array.from(
      new Set([
        ...(song.kawaiK1?.warnings ?? []),
        ...(song.rolandU20?.warnings ?? []),
        ...gsWarnings,
        ...(song.hr16?.warnings ?? []),
        ...(song.korgM1?.warnings ?? []),
      ]),
    );
    if (!k1.length && !u20.length && !gs.length && !hr16.length && !m1.length)
      throw new Error(
        warnings[0] ??
          "No HR-16, M1, K1, U-20/U-220 or Sound Canvas bank found. A program number alone doesn't include its sounds.",
      );
    // Keep rejecting corrupt single-format K1/U-20 files. Do not let
    // one bad device hide unrelated, complete banks in a backup song.
    if (!notator && song.kawaiK1?.warnings.length)
      throw new Error(song.kawaiK1.warnings[0]);
    if (!notator && song.rolandU20?.warnings.length)
      throw new Error(song.rolandU20.warnings[0]);
    return {
      k1,
      u20,
      gs,
      gsWarnings,
      warnings,
      hr16,
      m1,
      exportHr16: hr16.length ? companionDrumExport(doc.toBytes()) : undefined,
    };
  } finally {
    doc.close();
  }
}

// Separate DT1 files may contain the setup, sounds, timbres and rhythm
// for one instrument. Never join two fragments into a synthetic packet.
export async function readCompanionFiles(files: readonly File[]) {
  const size = files.reduce((sum, f) => sum + f.size, 0);
  if (!files.length || files.length > 256 || size > MAX_SETUP_FILE)
    throw new Error(
      "Choose a SON or MIDI file or up to 256 SysEx files, 2 MB total.",
    );
  const data = new Uint8Array(size);
  let pos = 0;
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (files.length > 1 && (bytes[0] !== 240 || bytes.at(-1) !== 247))
      throw new Error(
        "Choose one MIDI file, one SON file or a set of complete .syx files.",
      );
    data.set(bytes, pos);
    pos += bytes.length;
  }
  return readSetupFile(
    data,
    files.length === 1 && /\.son$/i.test(files[0].name),
  );
}
