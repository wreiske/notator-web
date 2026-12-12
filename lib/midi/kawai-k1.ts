import type { DevicePart } from "./device-dumps";
import type { VoiceLayer } from "./device-profile";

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
function family(w: number): number | undefined {
  if (w <= 13) return 80;
  if (w <= 32) return 81;
  if (w <= 40) return 80;
  if (w === 41 || (w >= 76 && w <= 83) || w === 147) return 61;
  if (w <= 44 || (w >= 84 && w <= 85) || w === 148 || w === 149) return 48;
  if (w <= 51 || (w >= 86 && w <= 99) || (w >= 150 && w <= 159))
    return w <= 46 || (w >= 86 && w <= 92) ? 0 : 4;
  if (w <= 54 || (w >= 100 && w <= 103)) return 25;
  if (
    w <= 62 ||
    (w >= 104 && w <= 114) ||
    (w >= 160 && w <= 163) ||
    (w >= 192 && w <= 197)
  )
    return 33;
  if (w <= 65 || (w >= 115 && w <= 120)) return 73;
  if (w === 191) return 7;
  if (w <= 204) return 14;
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

export function k1Parts(lib: K1Memory, patch: K1Patch, channel = lib.channel) {
  const groups = new Map<number, VoiceLayer[]>(),
    missing = new Set<number>();
  function add(ch: number, p?: K1Single, s?: K1Section) {
    if (!p?.level) {
      missing.add(ch);
      return;
    }
    const sound = k1Sound(p);
    const zones: Zone[] =
      sound && !sound.drumKey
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
      const { sourceLevel = 100, ...voice } = zone;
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
        shift: s?.transpose ?? 0,
        cents: s?.tune ?? 0,
        pan: s ? [127, 64, 1][s.output] : 64,
        poly: s?.poly ? s.poly - 1 : p.sources.length === 4 ? 8 : 16,
        assignment: p.poly === 2 ? "solo" : p.poly === 0 ? "poly1" : "poly2",
        bendUp: p.bend,
        bendDown: -p.bend,
        gate: zone.delayMs ? true : undefined,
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
