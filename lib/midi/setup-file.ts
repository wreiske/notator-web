// Load a companion bank into a disposable document. No MIDI connection,
// origin song, or cloud object is needed to inspect these bytes.
import { newSonDocument } from "@/lib/son-parser/wasm-adapter";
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
    if (!k1.length) throw new Error("No Kawai K1 patches found in this file.");
    return { k1 };
  } finally {
    doc.close();
  }
}
