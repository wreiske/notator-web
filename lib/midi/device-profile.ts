/** A listenable approximation of a known device setup. Only for the browser
 * synth. External MIDI, export and the source document retain the file keys. */
export interface DrumTrigger {
  note: number;
  label: string;
  /** Pitched one-shot used in orchestral and sound-effects kits. */
  sampleProgram?: number;
  sampleKey?: number;
  /** The GM sample. Pitch is separate and never selects a different sample. */
  gm?: number;
  /** Zero-based physical pad, independent of the assigned sample. */
  hrPad?: number;
  /** Signed HR-16 Tune setting, -16 to +15. */
  hrTune?: number;
  level?: number;
  pan?: number;
  pitch?: number;
  group?: number;
  receive?: boolean;
  gate?: boolean;
  reverb?: number;
  chorus?: number;
}

/** One local instrument layer. Key and velocity limits include both ends.
 * Original note numbers and release ownership always stay on the source. */
export interface VoiceLayer {
  name: string;
  /** Optional per-source rendering of a Kawai Single or a Multi section. */
  k1?: import("./k1-voice").K1Voice;
  u20?: import("./u20-voice").U20Voice;
  m1?: import("./m1-voice").M1Source;
  gm: number;
  low: number;
  high: number;
  minVelocity: number;
  maxVelocity: number;
  level: number;
  pan: number;
  shift: number;
  cents: number;
  fixed?: number;
  drumKey?: number;
  poly?: number;
  /** Delay between the source key and the sample attack. */
  delayMs?: number;
  assignment?: "poly1" | "poly2" | "solo";
  receiveHold?: boolean;
  bendUp?: number;
  bendDown?: number;
  /** One-way mute target in source keys, distinct from a choke group. */
  muteKey?: number;
  /** A symmetric drum exclusion group within the selected port and channel. */
  group?: number;
  /** Mark the original key of a pitched drum region for audition. */
  regionRoot?: boolean;
  rhythm?: boolean;
  gate?: boolean;
}

/** A few representative key presses. Keep each one held through the
 * latest active layer so a delayed source also gets heard in Preview. */
export function auditionLayers(layers: readonly VoiceLayer[], keyNumber?: number) {
  const played = new Set<string>();
  const sequence: {note: number; velocity: number; offset: number; duration: number}[] = [];
  let offset = 0;
  // A kit's lowest region can span dozens of keys. Try each original
  // pitch before nearby transpositions of the very same drum.
  const ordered = keyNumber === undefined && layers.some(l => l.regionRoot)
    ? [...layers.filter(l => l.regionRoot !== false), ...layers.filter(l => l.regionRoot === false)]
    : layers;
  for (const layer of ordered) {
    if (played.size >= 8) break;
    if (layer.level === 0) continue;
    const note = keyNumber ?? Math.max(layer.low, Math.min(layer.high, 60));
    if (note < layer.low || note > layer.high) continue;
    const hit = layer.u20?.crossfade === "soft" ? 40
      : layer.u20?.crossfade === "hard" ? 115 : 94;
    const velocity = Math.max(layer.minVelocity, Math.min(layer.maxVelocity, hit));
    const key = note + "/" + velocity;
    if (played.has(key)) continue;
    played.add(key);
    let delay = 0;
    for (const l of layers) {
      if (note >= l.low && note <= l.high && velocity >= l.minVelocity &&
          velocity <= l.maxVelocity && l.level > 0)
        delay = Math.max(delay, (l.delayMs ?? 0) + Math.min(2200, (l.k1?.attack ?? l.u20?.envelope?.attack ?? l.m1?.attack ?? 0) * 1000));
    }
    const duration = 0.31 + delay / 1000;
    sequence.push({note, velocity, offset, duration});
    offset += duration + 0.05;
  }
  return sequence;
}

export interface PartProfile {
  /** Fixed split or layered patch on this port, browser synth only. */
  layers?: VoiceLayer[];
  device?: string;
  /** Local patch bank. The original MIDI channel and program bytes stay intact. */
  gs?: import("./sound-canvas").GsPlayer;
  m1?: import("./korg-m1").M1Player;
  /** Explicit browser-only drum assignment. Pattern 00 is valid. */
  hr16Kit?: number;
  /** A single private audition can span several virtual kit channels. */
  hrPreview?: boolean;
  name: string;
  mix?: {
    level: number;
    pan: number;
    shift: number;
    low: number;
    high: number;
    reverb: number;
    chorus: number;
    bend?: number;
  };
  kit?: string;
  triggers?: DrumTrigger[];
}
export type RoutedProfile = PartProfile & { port: number; channel: number };

/** These translations apply on one internal port and must never replace
 * the program or channel sent to hardware. */
export function isLocalProfile(p?: RoutedProfile): p is RoutedProfile & (
  { gs: NonNullable<PartProfile["gs"]> } |
  { m1: NonNullable<PartProfile["m1"]> } |
  { hr16Kit: number } |
  { layers: VoiceLayer[] }
) {
  return !!(p?.gs || p?.m1 || p?.layers?.length || p?.hr16Kit !== undefined);
}

// Physical pad order in the HR-16 memory image, $CC–$DB. The four
// programmable percussion pads have no fixed acoustic equivalent.
const hrPads: [string, number?][] = [
  ["Kick", 36],
  ["Snare", 38],
  ["Closed hat", 42],
  ["Mid hat", 44],
  ["Open hat", 46],
  ["Claps", 39],
  ["Perc 3"],
  ["Perc 4"],
  ["Tom 1", 50],
  ["Tom 2", 47],
  ["Tom 3", 45],
  ["Tom 4", 41],
  ["Ride", 51],
  ["Crash", 49],
  ["Perc 1"],
  ["Perc 2"],
];

export function hrTriggers(memory: number[]): DrumTrigger[] {
  return hrPadKeys(memory.slice(0xcc, 0xdc));
}

export function hrPadKeys(keys: number[]): DrumTrigger[] {
  return hrPads.map(([label, gm], i) => {
    const note = keys[i];
    // Pads may share a trigger. Do not pick a winner in that case.
    const unique = keys.indexOf(note) === keys.lastIndexOf(note);
    return { note, label, gm: unique ? gm : undefined, hrPad: unique ? i : undefined };
  });
}

/** Roland Sound Canvas drum block $49 m0 00 through $49 mE 17.
 * Each matrix row is 128 high-first nibble pairs, followed by a 12 byte name. */
export function gsKit(
  data: Int16Array,
  index: number,
): Pick<PartProfile, "kit" | "triggers"> | undefined {
  if (data.length !== 1816 || data.some((x) => x < 0 || x > 15)) return;
  const read = (offset: number) =>
    (data[offset * 2] << 4) | data[offset * 2 + 1];
  const name = Array.from({ length: 12 }, (_, i) => read(896 + i));
  if (name.some((c) => c !== 0 && (c < 32 || c > 126))) return;
  const kit =
    String.fromCharCode(...name)
      .replace(/\0/g, " ")
      .trim() || "Map " + index;
  const triggers: DrumTrigger[] = [];
  for (let note = 27; note <= 88; note++) {
    const [pitch, level, group, pan, reverb, chorus, flags] = Array.from(
      { length: 7 },
      (_, r) => read(r * 128 + note),
    );
    if (
      [pitch, level, pan, reverb, chorus].some((v) => v > 127) ||
      group > 127 ||
      flags & ~0x11
    )
      return;
    triggers.push({
      note,
      label: kit,
      gm: note >= 35 && note <= 81 ? note : undefined,
      pitch,
      level,
      group,
      pan,
      reverb,
      chorus,
      receive: !!(flags & 16),
      gate: !!(flags & 1),
    });
  }
  return { kit, triggers };
}

export function gsMix(read: (offset: number) => number): PartProfile["mix"] {
  const shift = read(6) - 64,
    level = read(8),
    pan = read(9);
  const low = read(12),
    high = read(13),
    chorus = read(14),
    reverb = read(15);
  // A malformed ancillary parameter must not silence an otherwise
  // valid voice. Unsupported layouts can still identify the program.
  if (
    Math.abs(shift) > 24 ||
    low > high ||
    [level, pan, high, chorus, reverb].some((v) => v > 127)
  )
    return;
  const bend = read(52) - 64;
  return {
    level,
    pan,
    shift,
    low,
    high,
    chorus,
    reverb,
    bend: bend >= 0 && bend <= 24 ? bend : undefined,
  };
}

/** Universal real-time master volume, little-endian 14-bit, all devices.
 * Never interpret a message addressed to a specific external device. */
export function universalVolume(bytes: ArrayLike<number>): number | undefined {
  if (
    bytes.length === 8 &&
    bytes[0] === 0xf0 &&
    bytes[1] === 0x7f &&
    bytes[2] === 0x7f &&
    bytes[3] === 4 &&
    bytes[4] === 1 &&
    bytes[7] === 0xf7 &&
    [bytes[5], bytes[6]].every((v) => v >= 0 && v <= 127 && Number.isInteger(v))
  ) {
    return (bytes[5] + bytes[6] * 128) / 16383;
  }
}
