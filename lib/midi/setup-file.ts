// Load a companion bank into a disposable document. No MIDI connection,
// origin song, or cloud object is needed to inspect these bytes.
import { newSonDocument } from "@/lib/son-parser/wasm-adapter";
import { u20Libraries } from "./roland-u20";
import { k1Libraries } from "./kawai-k1";

export const MAX_SETUP_FILE = 2 * 1024 * 1024;
export async function readSetupFile(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > MAX_SETUP_FILE)
    throw new Error("Choose a nonempty MIDI or SysEx file up to 2 MB.");
  const doc = await newSonDocument();
  try {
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
      throw new Error("Choose a .syx or Standard MIDI File containing a bank.");
    const song = doc.songData();
    if (song.kawaiK1?.warnings.length)
      throw new Error(song.kawaiK1.warnings[0]);
    const k1 = k1Libraries(song.kawaiK1);
    if (song.rolandU20?.warnings.length)
      throw new Error(song.rolandU20.warnings[0]);
    const u20 = u20Libraries(song.rolandU20).filter(
      (b) => b.patches.length || b.timbres.length || b.rhythms.length,
    );
    const gs = (song.soundCanvas?.libraries ?? []).filter(
      (b) => b.parts.length || b.kits.length,
    );
    if (!gs.length && song.soundCanvas?.warnings.length)
      throw new Error(song.soundCanvas.warnings[0]);
    if (!k1.length && !u20.length && !gs.length)
      throw new Error(
        "No Kawai K1, Roland U-20/U-220 or Sound Canvas patches found in this file.",
      );
    return { k1, u20, gs, gsWarnings: song.soundCanvas?.warnings ?? [] };
  } finally {
    doc.close();
  }
}

// Separate DT1 files may contain the setup, sounds, timbres and rhythm
// for one instrument. Never join two fragments into a synthetic packet.
export async function readCompanionFiles(files: readonly File[]) {
  const size = files.reduce((sum, f) => sum + f.size, 0);
  if (!files.length || files.length > 256 || size > MAX_SETUP_FILE)
    throw new Error("Choose a MIDI file or up to 256 SysEx files, 2 MB total.");
  const data = new Uint8Array(size);
  let pos = 0;
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (files.length > 1 && (bytes[0] !== 240 || bytes.at(-1) !== 247))
      throw new Error("Choose one MIDI file or a set of complete .syx files.");
    data.set(bytes, pos);
    pos += bytes.length;
  }
  return readSetupFile(data);
}
