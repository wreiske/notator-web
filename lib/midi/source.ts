/** The six Notator ports have independent channel assignments. Old
 * player views shared one set of sixteen channels across all ports. */
export const MIDI_SOURCES = 6 * 16;

export function sourceIndex(channel: number, port: number, count: number) {
  if (!Number.isInteger(channel) || channel < 0 || channel > 15) return -1;
  return count === MIDI_SOURCES
    ? (Math.min(5, Math.max(0, port | 0)) << 4) + channel
    : channel;
}

export function sourceLabel(source: number, count: number) {
  const port =
    count === MIDI_SOURCES ? String.fromCharCode(65 + (source >> 4)) : "";
  return port + ((source & 15) + 1);
}
