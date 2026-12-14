/** These local captures contain CPU timings. A recording must refer
 * to the bytes open in this session before it can affect playback. */
export const maxRecordingBytes = 2 * 1024 * 1024;

export async function readTimingRecording(
  text: string,
  document: Uint8Array,
  kind: "counter" | "ending",
): Promise<Record<string, unknown>> {
  if (text.length > maxRecordingBytes)
    throw new Error("Choose a timing recording up to 2 MB.");
  const wrongFile = () =>
    new Error(`Choose ${kind}.json from a 3.21 timing capture.`);
  const format =
    kind === "counter"
      ? "notator-3.21-counter-v1"
      : "notator-3.21-interrupts-v1";
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw wrongFile();
  }
  if (record?.format !== format || typeof record.songSha256 !== "string")
    throw wrongFile();
  const bytes = await crypto.subtle.digest("SHA-256", document.slice());
  const hash = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (hash !== record.songSha256)
    throw new Error(
      "The recording belongs to a different song or revision. Open the exact .SON used for the capture.",
    );
  return record;
}
