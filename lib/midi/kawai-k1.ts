import type { DevicePart } from "./device-dumps";
import type { VoiceLayer } from "./device-profile";
import { k1EnvelopeTime, k1Oscillator } from "./k1-voice";

export const K1 = "Kawai K1";
export function k1Slot(program: number): string {
  const slot = program >= 96 ? program - 32 : program;
  const group = "ABCDabcdABCD"[slot >> 3];
  return (slot < 64 ? "Single " : "Multi ") + group + "-" + (1 + (slot & 7));
}
export type K1Source = {
  wave: number;
  muted: boolean;
  keyTrack: boolean;
  coarse: number;
  fixed: number;
  fine: number;
  velocityCurve: number;
  keyLevel: number;
  velocityLevel: number;
  level: number;
  delay: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
};
export type K1Single = {
  number: number;
  name: string;
  level: number;
  poly: number;
  bend: number;
  modulation: number[];
  keyCurve: number;
  sources: K1Source[];
};
export type K1Section = {
  single: number;
  low: number;
  high: number;
  poly: number;
  output: number;
  mode: number;
  channel: number;
  velocity: number;
  transpose: number;
  tune: number;
  level: number;
};
export type K1Multi = {
  number: number;
  name: string;
  level: number;
  sections: K1Section[];
};
export type K1Patch = K1Single | K1Multi;
export type K1Memory = {
  channel: number;
  external: boolean;
  singles: K1Single[];
  multis: K1Multi[];
};
export type K1Setup = {
  banks: { slot: number; port: number; memory: K1Memory }[];
  warnings: string[];
  timeline: {
    fileTick: number;
    port: number;
    slot: number;
    change:
      | { kind: "load"; index: number }
      | { kind: "program"; channel: number; program: number };
  }[];
};
export type K1Library = K1Memory & {
  port: number;
  selected?: number;
  reason?: string;
  parts: DevicePart[];
};

// Patch names often tell us which harmonic or attack source is incidental.
// Fall back to the strongest sustained source and the K1 wave list.
const labels: [RegExp, number][] = [
  [/rhodes|epiano|digi ?pian|elec.*pian/i, 4],
  [/piano|grand/i, 0],
  [/harpsi/i, 6],
  [/clav/i, 7],
  [/organ/i, 17],
  [/choir|voice|ahh|ooh/i, 52],
  [/french.*ho/i, 60],
  [/trump/i, 56],
  [/tromb/i, 57],
  [/brass|bras$/i, 61],
  [/pizz/i, 45],
  [/string ?pad/i, 89],
  [/\d+ ?string|ac.*gtr/i, 25],
  [/cello/i, 42],
  [/viol/i, 40],
  [/orch|strings?|strg/i, 48],
  [/strat|guitar|gtr/i, 27],
  [/sitar/i, 104],
  [/pull ?bass|slap/i, 36],
  [/ac ?bass/i, 32],
  [/kick ?bass|syn.*bas/i, 38],
  [/bass/i, 33],
  [/clarin/i, 71],
  [/oboe/i, 68],
  [/sax/i, 66],
  [/pan ?fl/i, 75],
  [/flute/i, 73],
  [/shaku/i, 77],
  [/steel ?dr/i, 114],
  [/steel ?keys/i, 4],
  [/marimb/i, 12],
  [/glock/i, 9],
  [/music ?box/i, 10],
  [/v[yi]be/i, 11],
  [/bell/i, 14],
  [/harp/i, 46],
  [/pad/i, 89],
  [/lead/i, 81],
];
const pcm = new Map([
  [214, 27],
  [215, 30],
  [216, 25],
  [217, 30],
  [218, 31],
  [219, 36],
  [220, 33],
  [221, 40],
  [222, 48],
  [223, 48],
  [224, 45],
  [225, 0],
  [226, 2],
  [227, 0],
  [228, 56],
  [229, 77],
  [230, 77],
  [231, 75],
  [232, 75],
  [233, 52],
  [235, 48],
  [236, 77],
  [237, 75],
  [238, 52],
  [241, 30],
  [242, 36],
  [253, 30],
  [256, 0],
]);
// GM approximations, in K1 wave-number order (Wave List pp. 3–8).
// The frequency groups repeat instrument families in different orders.
// prettier-ignore
const wavePrograms = [
  /*  41 */ 60,48,49,89,0,2,4,5,4,7,
  /*  51 */ 11,25,30,30,32,32,38,34,39,33,
  /*  61 */ 35,35,73,75,22,9,4,46,12,118,
  /*  71 */ 115,17,89,81,82,60,60,61,61,61,
  /*  81 */ 61,56,56,40,48,0,0,0,1,1,
  /*  91 */ 0,0,2,4,5,5,7,6,11,25,
  /* 101 */ 30,27,27,32,36,36,33,36,36,37,
  /* 111 */ 35,35,38,39,22,71,71,68,68,77,
  /* 121 */ 14,14,14,107,104,118,115,115,114,114,
  /* 131 */ 52,53,21,21,17,18,16,16,19,19,
  /* 141 */ 18,81,81,82,82,83,61,61,48,0,
  /* 151 */ 0,4,4,5,4,7,6,6,11,38,
  /* 161 */ 39,39,34,9,9,4,4,4,14,14,
  /* 171 */ 14,13,13,46,107,104,104,108,108,108,
  /* 181 */ 115,114,19,19,80,81,82,82,83,83,
  /* 191 */ 7,38,38,34,34,33,33,22,22,46,
  /* 201 */ 107,104,12,80,
];
function family(w: number): number | undefined {
  if (w < 1) return;
  if (w <= 13) return 80;
  if (w <= 32 || w === 38) return 81;
  if (w < 40) return 80;
  if (w === 40) return 122;
  if (w <= 204) return wavePrograms[w - 41];
  return pcm.get(w);
}
const percussion: Record<number, number> = {
  205: 36,
  206: 38,
  207: 38,
  208: 40,
  209: 37,
  210: 47,
  211: 42,
  212: 49,
  213: 51,
  240: 38,
  251: 38,
  252: 47,
  254: 42,
  255: 49,
};
export function k1Sound(p: K1Single) {
  const sources = p.sources
    .filter((s) => !s.muted && s.level > 0)
    .sort((a, b) => b.level * (100 + b.sustain) - a.level * (100 + a.sustain));
  if (!p.level || !sources.length) return;
  const named = labels.find(([re]) => re.test(p.name))?.[1];
  const melodic = sources.find((s) => family(s.wave) !== undefined);
  const gm = named ?? (melodic && family(melodic.wave));
  if (gm !== undefined) return { gm };
  const drums = new Set(sources.map((s) => percussion[s.wave]).filter(Boolean));
  if (drums.size === 1) return { gm: 0, drumKey: [...drums][0] };
}

// Approximate attack offsets. The three interior points are elapsed
// times from the K1m "1 Key Beat" demonstration (see device-setup.md).
// The range and end point come from the instrument manual and review.
// Keep 0 exact and interpolate the long end on a log time axis.
export function k1DelayMs(delay: number) {
  const n = Math.max(0, Math.min(100, delay));
  if (n <= 39) return Math.round((226 * n) / 39);
  if (n <= 55) return Math.round(226 + ((480 - 226) * (n - 39)) / 16);
  if (n <= 61) return Math.round(480 + ((703 - 480) * (n - 55)) / 6);
  return Math.round(703 * (15000 / 703) ** ((n - 61) / 39));
}

type Zone = {
  low: number;
  high: number;
  drumKey?: number;
  gm: number;
  delayMs?: number;
  sourceLevel?: number;
  source?: K1Source;
  k1?: VoiceLayer["k1"];
};

// Curve 5 jumps from F3 to F#3 in the K1's C-2 = 0 convention.
// Keep both hits when a patch triggers the same wave at distinct times.
// Collapse simultaneous layers of a drum to the strongest GM surrogate.
export function k1DrumZones(p: K1Single): Zone[] {
  const split = p.keyCurve === 5;
  const sources = p.sources.filter((s) => !s.muted && s.level > 0);
  if (!split && sources.some((s) => !percussion[s.wave])) return [];
  const zones = new Map<string, Zone>();
  for (const s of sources) {
    const key = percussion[s.wave];
    if (!key) continue;
    const low = split && s.keyLevel === 50 ? 66 : 0;
    const high = split && s.keyLevel === -50 ? 65 : 127;
    const id = [key, low, high, s.delay].join("/");
    if ((zones.get(id)?.sourceLevel ?? 0) >= s.level) continue;
    zones.set(id, {
      low,
      high,
      drumKey: key,
      gm: 0,
      delayMs: k1DelayMs(s.delay),
      sourceLevel: s.level,
    });
  }
  return [...zones.values()].sort(
    (a, b) => (a.delayMs ?? 0) - (b.delayMs ?? 0),
  );
}

export const k1SectionOn = (s: K1Section) =>
  s.mode !== 0 && s.poly !== 1 && s.level > 0;

/** The K1 frequency window starts at C-4, two octaves below the
 * beginning of its MIDI zone window (C-2). Both Single FINE and
 * Multi TUNE use 50 units per semitone. Keep raw values in the editor. */
function sourceZones(p: K1Single, section: number, range?: K1Section): Zone[] {
  const zones: Zone[] = [];
  for (const [index, source] of p.sources.entries()) {
    if (source.muted || !source.level) continue;
    const wave = source.wave;
    const oscillator = k1Oscillator(wave);
    const drumKey = percussion[wave];
    const gm = drumKey ? 0 : oscillator === "noise" ? 122 : family(wave);
    // Omnibus loop content is not identifiable. Retain the other
    // sources, without inventing a note or selecting a generic piano.
    if (gm === undefined) continue;
    zones.push({
      low: p.keyCurve === 5 && source.keyLevel === 50 ? 66 : 0,
      high: p.keyCurve === 5 && source.keyLevel === -50 ? 65 : 127,
      drumKey,
      gm,
      delayMs: k1DelayMs(source.delay),
      source,
      k1: {
        source: index + 1,
        wave,
        oscillator,
        attack: k1EnvelopeTime(source.attack),
        decay: k1EnvelopeTime(source.decay),
        sustain: source.sustain / 100,
        release: Math.min(8, Math.max(0.008, k1EnvelopeTime(source.release))),
        keyCurve: p.keyCurve,
        keyLevel: source.keyLevel,
        velocityCurve: source.velocityCurve,
        velocityLevel: source.velocityLevel,
      },
    });
  }
  // 1 = S2 into S1 (or S4 into S3). REV exchanges their roles. Each
  // remaining source plays normally if its partner is muted or absent.
  for (const i of [0, 1]) {
    const direction = p.modulation?.[i];
    if (direction !== 1 && direction !== 2) continue;
    const carrier = 2 * i + direction;
    const modulator = 2 * i + 3 - direction;
    const base = zones.find((z) => z.k1?.source === carrier);
    const mod = zones.find((z) => z.k1?.source === modulator);
    if (!base?.k1 || !mod?.k1) continue;
    if (
      Math.max(base.low, mod.low, range?.low ?? 0) >
      Math.min(base.high, mod.high, range?.high ?? 127)
    ) continue;
    base.k1.am = mod.k1.am = {
      pair: 2 * section + i,
      carrier,
      modulator,
      depth: mod.source!.level / 100,
    };
  }
  // Allow headroom only for sources that can overlap. Preserve the
  // balance between quiet sources and don't boost a quiet Single.
  for (const zone of zones) {
    const sum = zones.reduce(
      (n, z) =>
        n + (zone.low <= z.high && zone.high >= z.low ? z.source!.level : 0),
      0,
    );
    zone.sourceLevel = (zone.source!.level * 100) / Math.max(100, sum);
  }
  return zones;
}

export function k1Parts(
  lib: K1Memory,
  patch: K1Patch,
  channel = lib.channel,
  mode: "patch" | "sources" = "patch",
) {
  const groups = new Map<number, VoiceLayer[]>(),
    missing = new Set<number>();
  let section = 0;
  function add(ch: number, p?: K1Single, s?: K1Section) {
    if (!p?.level) {
      missing.add(ch);
      return;
    }
    const sound = mode === "patch" ? k1Sound(p) : undefined;
    const zones: Zone[] =
      mode === "sources"
        ? sourceZones(p, section++, s)
        : sound && !sound.drumKey
          ? [{ ...sound, low: 0, high: 127 }]
          : k1DrumZones(p);
    if (sound && !zones.length) zones.push({ ...sound, low: 0, high: 127 });
    if (!zones.length) {
      missing.add(ch);
      return;
    }
    const voices = groups.get(ch) ?? [];
    for (const zone of zones) {
      const low = Math.max(s?.low ?? 0, zone.low),
        high = Math.min(s?.high ?? 127, zone.high);
      if (low > high) continue;
      const { sourceLevel = 100, source, ...voice } = zone;
      voices.push({
        ...voice,
        name: p.name || k1Slot(p.number),
        low,
        high,
        minVelocity: s?.velocity === 2 ? 64 : 1,
        maxVelocity: s?.velocity === 1 ? 63 : 127,
        level: Math.round(
          ((127 * p.level * sourceLevel) / 10000) *
            (s ? (patch.level * s.level) / 10000 : 1),
        ),
        shift: (s?.transpose ?? 0) + (source?.coarse ?? 0),
        fixed: source && !source.keyTrack ? source.fixed - 24 : undefined,
        cents: 2 * ((s?.tune ?? 0) + (source?.fine ?? 0)),
        pan: s ? [127, 64, 1][s.output] : 64,
        poly: s?.poly ? s.poly - 1 : p.sources.length === 4 ? 8 : 16,
        assignment: p.poly === 2 ? "solo" : p.poly === 0 ? "poly1" : "poly2",
        bendUp: p.bend,
        bendDown: -p.bend,
        gate: zone.delayMs || source ? true : undefined,
      });
    }
    if (!voices.length) return;
    groups.set(ch, voices);
  }
  if ("sections" in patch) {
    if (patch.level > 0)
      for (const s of patch.sections)
        if (k1SectionOn(s))
          add(
            s.channel,
            lib.singles.find((p) => p.number === s.single),
            s,
          );
  } else add(channel, patch);
  const parts: DevicePart[] = [];
  for (const [ch, layers] of groups) {
    if (missing.has(ch)) continue;
    const name = patch.name || k1Slot(patch.number);
    parts.push({
      channel: ch,
      gm: layers[0].gm,
      patch: k1Slot(patch.number) + " " + name,
      detail: layers
        .map((v) => v.name + " " + v.low + "–" + v.high)
        .join(" + "),
      confidence: "medium",
      profile: { name, layers, device: "K1" },
    });
  }
  return { parts, missing: [...missing] };
}

export function k1Libraries(setup?: K1Setup): K1Library[] {
  if (!setup) return [];
  const libraries: K1Library[] = [];
  for (const { port, memory: m } of setup.banks) {
    let lib = libraries.find(
      (b) =>
        b.port === port && b.channel === m.channel && b.external === m.external,
    );
    if (!lib) {
      lib = {
        port,
        channel: m.channel,
        external: m.external,
        singles: [],
        multis: [],
        parts: [],
      };
      libraries.push(lib);
    }
    function merge<T extends K1Patch>(list: T[], incoming: T[]) {
      for (const p of incoming) {
        const prior = list.find((q) => q.number === p.number);
        if (!prior) list.push(p);
        else if (JSON.stringify(prior) !== JSON.stringify(p))
          lib!.reason =
            "This slot has several versions. Check the bank manually.";
      }
      list.sort((a, b) => a.number - b.number);
    }
    merge(lib.singles, m.singles);
    merge(lib.multis, m.multis);
  }
  for (const lib of libraries) {
    if (setup.warnings.length) lib.reason = "The bank is incomplete.";
    if (lib.reason) continue;
    if (
      libraries.some(
        (b) => b !== lib && b.port === lib.port && b.channel === lib.channel,
      )
    ) {
      lib.reason =
        "Both internal and external memory are present. Choose the active bank.";
      continue;
    }
    const slots = new Set<number>();
    for (const { port, change: c } of setup.timeline) {
      if (
        port !== lib.port ||
        c.kind !== "program" ||
        c.channel !== lib.channel
      )
        continue;
      slots.add(c.program >= 96 ? c.program - 32 : c.program);
    }
    if (slots.size !== 1) {
      lib.reason = slots.size
        ? "Several programs are selected. Choose a patch to audition."
        : "No matching program change on this port and channel.";
      continue;
    }
    const [n] = slots;
    const p = [...lib.singles, ...lib.multis].find((p) => p.number === n);
    if (!p) {
      lib.reason = "Selected " + k1Slot(n) + " is absent from this bank.";
      continue;
    }
    lib.selected = n;
    const { parts, missing } = k1Parts(lib, p);
    if (missing.length)
      lib.reason =
        "Unavailable voices on channel " +
        missing.map((v) => v + 1).join(", ") +
        ".";
    lib.parts = parts.filter(
      (part) =>
        !setup.timeline.some(
          ({ port, change: c }) =>
            port === lib.port &&
            c.kind === "program" &&
            c.channel !== lib.channel &&
            c.channel === part.channel,
        ),
    );
    if (lib.parts.length < parts.length)
      lib.reason = "Separate section program changes need manual review.";
    if (!lib.parts.length && !lib.reason)
      lib.reason = "No sections enabled for MIDI input.";
  }
  return libraries;
}
