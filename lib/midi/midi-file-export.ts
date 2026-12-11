/**
 * Saving a Standard MIDI File made by the Rust library (see
 * `SonDocument.exportMidi` / `exportTrackMidi`).
 */

/**
 * Trigger a browser download of the MIDI data.
 *
 * @param data - MIDI file bytes (from the document's export)
 * @param filename - Download filename (e.g. "EXAMPLE.mid")
 */
export function downloadMidi(data: Uint8Array, filename: string): void {
  const copy = new Uint8Array(data.length);
  copy.set(data);
  const blob = new Blob([copy.buffer as ArrayBuffer], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}
