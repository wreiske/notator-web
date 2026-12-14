// Read-only rendering of the DT1 records decoded in roland_u20.rs.
import type { DevicePart } from "./device-dumps";
import type { VoiceLayer } from "./device-profile";
import { timbreVoice, u20Layers } from "./u20-voice";
export const U20 = "Roland U-20";
export type U20Part = {
  timbre: number;
  channel: number;
  level: number;
  pan: number;
  output: number;
  reserve: number;
  low: number;
  high: number;
  minVelocity: number;
  maxVelocity: number;
  receiveHold: boolean;
  receiveVolume: boolean;
  receivePan: boolean;
};
type Named = { number: number; name: string };
export type SoundPatch = Named & {
  rhythm: number;
  rhythmChannel: number;
  rhythmLevel: number;
  rhythmReceiveVolume: boolean;
  rhythmReceiveHold: boolean;
  boost: boolean;
  chorusType: number;
  chorusLevel: number;
  reverbType: number;
  reverbLevel: number;
  parts: U20Part[];
};
type PCM = { media: number; tone: number };
export type Timbre = Named &
  PCM & {
    level: number;
    detune: number;
    velocitySensitivity?: number | null;
    pressureSensitivity?: number | null;
    adsr: number[];
    coarse: number;
    fine: number;
    bendDown: number;
    bendUp: number;
  };
export type RhythmKey = PCM & {
  key: number;
  source: number;
  mute: number;
  coarse: number;
  fine: number;
  level: number;
  pan: number;
  output: number;
  oneShot: boolean;
};
export type RhythmSetup = Named & { instruments: RhythmKey[] };
type Memory = {
  port: number;
  unit: number;
  slot: number;
  completePlayback: boolean;
  lastLoad: number;
  incomplete: number;
  conflicts: number;
  setup?: {
    channel: number;
    receiveTimbre: boolean;
    chorus: boolean;
    reverb: boolean;
    tune: number;
  };
  patches: SoundPatch[];
  timbres: Timbre[];
  rhythms: RhythmSetup[];
};
export type U20Setup = {
  libraries: Memory[];
  programs: {
    fileTick: number;
    port: number;
    slot: number;
    change: { kind: "program"; channel: number; program: number };
  }[];
  warnings: string[];
};
export type U20Library = Memory & {
  selected?: number;
  reason?: string;
  parts: DevicePart[];
};

const slot = (n: number) => (1 + ((n >> 3) & 7)).toString() + (1 + (n & 7));
export function u20Patch(n: number) {
  return n === 128 ? "Temporary" : (n < 64 ? "I-" : "C-") + slot(n);
}
export function u20Timbre(n: number) {
  return n >= 256
    ? "Part " + (n - 255)
    : (n < 128 ? "I-" : "C-") + (n & 64 ? "B" : "A") + slot(n);
}
export function u20Rhythm(n: number) {
  return n === 8 ? "Temporary" : (n >= 4 ? "C-" : "I-") + ((n & 3) + 1);
}
export const pcmName = ({ media, tone }: PCM) =>
  (media === 0 ? "Internal" : "SN-U110-" + String(media).padStart(2, "0")) +
  " · tone " +
  tone;

// U-20 internal PCM tones, numbered 1–128 in the manual. Each upper bound
// ends a family. The GM voice is a listening approximation, not a patch ID.
const u20Families: [number, number | "drum" | null][] = [
  [10, 0],
  [17, 4],
  [20, 11],
  [22, 14],
  [23, 12],
  [28, 25],
  [32, 27],
  [34, 30],
  [46, 36],
  [48, 33],
  [50, 34],
  [52, 35],
  [53, 32],
  [61, 38],
  [65, 52],
  [69, 48],
  [78, 16],
  [80, 18],
  [82, 56],
  [85, 61],
  [90, 65],
  [91, 61],
  [92, 73],
  [94, 77],
  [95, 88],
  [96, 88],
  [100, 54],
  [102, 82],
  [103, 55],
  [106, 62],
  [107, 61],
  [110, 50],
  [111, 45],
  [112, 98],
  [113, 93],
  [114, 112],
  [115, 46],
  [118, 80],
  [120, 81],
  [121, 45],
  [122, 93],
  [123, 121],
  [124, 120],
  [126, 103],
  [127, 87],
  [128, "drum"],
];

// GM family choices for SN-U110 cards. Indexes are PCM media and
// one-based tone number, independent of RAM patch locations.
const families: Record<number, [number, number | "drum" | null][]> = {
  0: u20Families,
  1: [
    [6, 6],
    [21, 19],
  ],
  2: [
    [3, "drum"],
    [31, null],
    [32, 114],
    [33, 116],
    [34, 55],
    [39, null],
    [40, 124],
    [45, null],
    [46, 115],
  ],
  3: [
    [6, 116],
    [9, 117],
    [10, 115],
    [12, 14],
    [14, 108],
    [18, 12],
    [21, 104],
    [24, 15],
    [33, 107],
    [35, 75],
    [38, 111],
  ],
  4: [
    [8, 2],
    [12, 7],
  ],
  5: [
    [3, 40],
    [8, 42],
    [9, 43],
    [10, 45],
    [12, 46],
  ],
  6: [
    [6, 68],
    [11, 70],
    [17, 71],
    [22, 71],
    [28, 60],
    [33, 58],
    [35, 47],
  ],
  7: [
    [15, 26],
    [42, 29],
    [70, 30],
    [71, 31],
  ],
  8: [
    [2, 88],
    [4, 54],
    [6, 82],
    [7, null],
    [9, 62],
    [11, 50],
    [12, 45],
    [14, 88],
    [15, null],
    [16, 46],
    [19, 80],
    [21, 81],
    [22, 45],
  ],
  9: [
    [2, 4],
    [4, 54],
    [9, 38],
    [11, 30],
    [12, 50],
    [14, 62],
    [16, 18],
  ],
  10: [[2, "drum"]],
  11: [
    [6, null],
    [7, 126],
    [10, null],
    [11, 123],
    [13, 122],
  ],
  12: [
    [1, 61],
    [11, 65],
    [16, 57],
    [21, 56],
  ],
  13: [[12, 48]],
  14: [
    [6, 25],
    [12, 24],
    [17, 25],
    [18, 31],
    [19, 120],
  ],
  15: [[13, 61]],
};
export const u20Family = ({ media, tone }: PCM) =>
  families[media]?.find(([n]) => tone <= n)?.[1] ?? undefined;

// PCM source keys. These conversion choices are keyed by the selected
// waveform, never by the key the sequencer happens to play.
const internal: Record<number, number> = {
  44: 46,
  58: 38,
  69: 69,
  79: 48,
  81: 50,
  84: 35,
  85: 36,
  86: 38,
  87: 40,
  88: 38,
  89: 41,
  90: 42,
  91: 45,
  92: 52,
  93: 48,
  94: 51,
};
const latin = [
  66, 66, 62, 65, 74, 66, 66, 70, 65, 54, 66, 54, 65, 66, 72, 65, 81, 68, 67,
  54, 58, 75, 58, 65, 81, 60, 61, 62, 63, 64, 65, 66, 67, 68, 70, 70, 71, 72,
  58, 74, 75, 78, 79, 37, 60, 81, 61, 76, 81, 66, 66, 65, 65, 62, 70, 64, 54,
  64, 81, 41, 43, 45,
];
const singleLatin = [
  64, 62, 63, 60, 75, 65, 54, 76, 71, 81, 74, 81, 58, 37, 70, 67, 68, 78, 79,
  73, 74, 73, 75, 70,
];
export function u20Drum({ media, tone }: PCM, key: number): number | undefined {
  if (media === 0 && tone === 128)
    return key >= 35 && key <= 59 && key !== 54
      ? (internal[key] ?? key)
      : internal[key];
  if (media === 2) {
    if (tone === 1) return latin[key - 35];
    if (tone === 2) {
      if (
        key === 54 ||
        (key >= 60 && key <= 68) ||
        (key >= 70 && key <= 72) ||
        key === 75
      )
        return key;
      return (
        {
          73: 58,
          74: 74,
          78: 37,
          80: 81,
          82: 76,
          83: 81,
          95: 41,
          96: 43,
          97: 45,
        } as Record<number, number>
      )[key];
    }
    if (tone === 3)
      return (
        {
          53: 75,
          55: 67,
          57: 73,
          58: 70,
          59: 74,
          76: 78,
          77: 79,
          79: 76,
          81: 77,
        } as Record<number, number>
      )[key];
    if (tone >= 8 && tone <= 31) return singleLatin[tone - 8];
  }
  if (media === 10) {
    if (tone === 1) {
      if (key >= 35 && key <= 52)
        return key === 39 ? 37 : key === 51 ? 53 : key;
      if (key === 57) return 57;
      return key === 92
        ? 49
        : key === 94
          ? 53
          : key === 69
            ? undefined
            : internal[key];
    }
    if (tone === 2 && key >= 35 && key <= 51)
      return key === 39 ? 81 : key === 44 ? 42 : key;
  }
}
function pan(raw: number) {
  return raw === 15 ? 64 : 1 + raw * 9;
}
const range = { low: 0, high: 127, minVelocity: 1, maxVelocity: 127 };
const linear = (level: number, x: number, max = 127) =>
  Math.round((level * x) / max);
export function timbreLayers(t: Timbre, p?: U20Part): VoiceLayer[] {
  const gm = u20Family(t),
    level = linear(t.level, p?.level ?? 127);
  const low = p?.low ?? 0,
    high = p?.high ?? 127;
  const minVelocity = Math.max(1, p?.minVelocity ?? 1),
    maxVelocity = p?.maxVelocity ?? 127;
  if (
    !level ||
    low > high ||
    minVelocity > maxVelocity ||
    Math.abs(t.coarse) > 24 ||
    Math.abs(t.fine) > 50
  )
    return [];
  const layer: VoiceLayer = {
    name: t.name || u20Timbre(t.number),
    gm: 0,
    low,
    high,
    minVelocity,
    maxVelocity,
    level,
    pan: pan(p?.pan ?? 7),
    u20: timbreVoice(t, pan(p?.pan ?? 7), p),
    shift: t.coarse,
    cents: t.fine,
    receiveHold: p?.receiveHold,
    bendDown: t.bendDown,
    bendUp: t.bendUp,
  };
  if (typeof gm === "number") return u20Layers(t, layer, gm);
  const layers: VoiceLayer[] = [];
  for (let key = low; key <= high; key++) {
    const drumKey = u20Drum(t, key + t.coarse);
    if (drumKey !== undefined)
      layers.push({ ...layer, low: key, high: key, drumKey });
  }
  return layers;
}

// The internal drum waveform leaves unused keys blank. D7 in the
// standard setup is a programmed rest, even with a nonzero mixer level.
export function silentKey(k: RhythmKey) {
  return (
    k.level === 0 ||
    (k.media === 0 && k.tone === 128 && u20Drum(k, k.source) === undefined)
  );
}

export function rhythmLayer(k: RhythmKey, level = 127): VoiceLayer | undefined {
  const gm = u20Family(k);
  const drumKey = u20Drum(k, k.source);
  if (
    !k.level ||
    !level ||
    Math.abs(k.fine) > 50 ||
    k.coarse > 12 ||
    (typeof gm !== "number" && drumKey === undefined)
  )
    return;
  return {
    ...range,
    name: pcmName(k),
    gm: typeof gm === "number" ? gm : 0,
    low: k.key,
    high: k.key,
    level: linear(level, k.level, 31),
    pan: pan(k.pan),
    drumKey,
    fixed: k.source,
    shift: 0,
    cents: k.coarse * 100 + k.fine,
    muteKey: k.mute >= 35 && k.mute <= 98 ? k.mute : undefined,
    gate: !k.oneShot,
    rhythm: true,
  };
}

export function patchTimbre(lib: Memory, patch: SoundPatch, index: number) {
  const n =
    patch.parts[index].timbre +
    (patch.number >= 64 && patch.number < 128 ? 128 : 0);
  return (
    (patch.number === 128
      ? lib.timbres.find((t) => t.number === 256 + index)
      : undefined) ?? lib.timbres.find((t) => t.number === n)
  );
}
export function patchRhythm(lib: Memory, patch: SoundPatch) {
  const n = patch.rhythm + (patch.number >= 64 && patch.number < 128 ? 4 : 0);
  return (
    (patch.number === 128
      ? lib.rhythms.find((r) => r.number === 8)
      : undefined) ?? lib.rhythms.find((r) => r.number === n)
  );
}
export function u20Parts(lib: Memory, patch: SoundPatch) {
  const groups = new Map<number, VoiceLayer[]>();
  const missing = new Set<number>();
  const add = (ch: number, layers: VoiceLayer[]) => {
    if (!layers.length) {
      missing.add(ch);
      return;
    }
    groups.set(ch, [...(groups.get(ch) ?? []), ...layers]);
  };
  patch.parts.forEach((p, i) => {
    if (p.channel >= 16 || !p.level) return;
    const t = patchTimbre(lib, patch, i);
    add(p.channel, t ? timbreLayers(t, p) : []);
  });
  if (patch.rhythmChannel < 16 && patch.rhythmLevel) {
    const r = patchRhythm(lib, patch);
    const keys = r?.instruments.filter((k) => !silentKey(k)) ?? [];
    const layers = keys.flatMap((k) => {
      const layer = rhythmLayer(k, patch.rhythmLevel);
      if (!layer) return [];
      layer.receiveHold = patch.rhythmReceiveHold;
      layer.u20 = {
        level: Math.round((127 * k.level) / 31),
        mix: {
          level: patch.rhythmLevel,
          pan: layer.pan,
          receiveVolume: patch.rhythmReceiveVolume,
          receivePan: false,
        },
      };
      return [layer];
    });
    add(patch.rhythmChannel, layers);
    if (keys.length > layers.length) missing.add(patch.rhythmChannel);
  }
  const parts: DevicePart[] = [];
  for (const [channel, layers] of groups) {
    const rhythm = layers.every((l) => l.rhythm);
    const name = patch.name || u20Patch(patch.number);
    const names = patch.parts.flatMap((p, i) => {
      if (p.channel !== channel || !p.level) return [];
      const t = patchTimbre(lib, patch, i);
      return t ? [t.name || u20Timbre(t.number)] : [];
    });
    const kit =
      patch.rhythmChannel === channel && patch.rhythmLevel
        ? patchRhythm(lib, patch)
        : undefined;
    if (kit) names.push(kit.name || "Rhythm " + u20Rhythm(kit.number));
    const label = names.length === 1 ? names[0] : name;
    parts.push({
      channel,
      patch: label,
      detail: u20Patch(patch.number) + " · " + names.join(" + "),
      gm: rhythm ? "drum" : layers[0].gm,
      confidence: "medium",
      profile: { name: label, layers, device: "U-20" },
    });
  }
  return { parts, missing: [...missing] };
}

export function u20Libraries(setup?: U20Setup): U20Library[] {
  if (!setup) return [];
  return setup.libraries.map((lib) => {
    const review = (reason: string) => ({ ...lib, parts: [], reason });
    if (!lib.completePlayback || setup.warnings.length)
      return review("Stored setup · check the patch before applying.");
    if (
      setup.libraries.some(
        (other) =>
          other !== lib &&
          other.port === lib.port &&
          other.unit === lib.unit &&
          other.completePlayback,
      )
    )
      return review(
        "This unit has data on multiple tracks. Check which bank is in use.",
      );
    if (lib.setup && lib.setup.channel > 16)
      return review(
        "Invalid sound control channel. Check the device settings.",
      );
    const pc = setup.programs.filter((e) => e.port === lib.port);
    const controls = pc.filter((e) => e.change.channel === lib.setup?.channel);
    const choices = new Set(controls.map((e) => e.change.program));
    if (choices.size > 1 || controls.some((e) => e.fileTick <= lib.lastLoad))
      return review(
        "Multiple patches or uncertain load order. Choose one for preview.",
      );
    const selected = choices.values().next().value ?? 128;
    const patch = lib.patches.find((p) => p.number === selected);
    if (!patch)
      return review(
        choices.size
          ? "The selected sound patch is missing."
          : "No sound patch selected by the setup.",
      );
    if (!lib.setup && pc.length)
      return review(
        "Sound control channel unknown. Check patch and timbre mode.",
      );
    if (
      lib.setup?.receiveTimbre &&
      pc.some(
        (e) =>
          e.change.channel !== lib.setup?.channel &&
          (patch.parts.some((p) => p.channel === e.change.channel) ||
            patch.rhythmChannel === e.change.channel),
      )
    )
      return review("Part program changes may switch timbres during playback.");
    const { parts, missing } = u20Parts(lib, patch);
    return {
      ...lib,
      selected,
      parts: parts.filter((p) => !missing.includes(p.channel)),
      reason: missing.length
        ? "Some assignments need more data. Check channel " +
          missing.map((ch) => ch + 1).join(", ") +
          "."
        : undefined,
    };
  });
}
