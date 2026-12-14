// HR-16 RAM contains voice *numbers*, not samples. These suggestions are
// for the browser synth only. Pattern playback on the box also depends on
// its current mode, ROMs and Manual Voice/Tune/Mix switch.
import {
  hrPadKeys,
  type DrumTrigger,
  type RoutedProfile,
} from "./device-profile";

export type Hr16Pad = {
  voice: number;
  volume: number;
  output: number;
  pan: number;
  tune: number;
};
export type Hr16Pattern = {
  number: number;
  storedBeats: number;
  clocks: number;
  pads: Hr16Pad[];
  hits: { clock: number; pad: number; dynamic: number }[];
};
export type Hr16Song = { number: number; steps: number[] };
export type Hr16Memory = {
  channel: number;
  receive: boolean;
  transmit: boolean;
  triggers: number[];
  click: number;
  echo: boolean;
  programSelect: boolean;
  clock: number;
  clockOut: boolean;
  autoStart: boolean;
  manual: boolean;
  loopSong: boolean;
  version?: string | null;
  tempo: number;
  shuffle: number;
  quantize: number;
  freeBytes: number;
  patterns: Hr16Pattern[];
  songs: Hr16Song[];
  invalidPatterns: number[];
  invalidSongs: number[];
};
export type Hr16Setup = {
  banks: { slot: number; port: number; memory: Hr16Memory }[];
  warnings: string[];
  timeline: {
    fileTick: number;
    port: number;
    slot: number;
    change:
      | { kind: "load"; index: number }
      | { kind: "select"; number: number; song: boolean }
      | { kind: "program"; channel: number; program: number };
  }[];
};
export type Hr16Library = Hr16Setup["banks"][number] & {
  index: number;
  selected?: number;
  song?: number;
  scheduled: boolean;
  inferred: boolean;
  reason?: string;
  kit?: DrumTrigger[];
};
export const hrSlot = (n: number) => String(n).padStart(2, "0");

// General MIDI approximations for the original 49-voice ROM, indexed
// from front panel 01. Keep distinct voice numbers even for similar hits.
const keys = [
  36, 35, 36, 36, 35, 35, 35, 36, 36, 36, 38, 38, 38, 38, 40, 40, 37, 38, 50,
  45, 48, 47, 41, 42, 42, 44, 46, 44, 51, 53, 49, 65, 62, 64, 76, 77, 75, 69,
  70, 70, 70, 67, 56, 56, 81, 54, 39, 39, 37,
];
const names: Record<number, string> = {
  35: "Acoustic kick",
  36: "Kick",
  37: "Stick",
  38: "Snare",
  39: "Clap",
  40: "Snare",
  41: "Low tom",
  42: "Closed hat",
  44: "Pedal hat",
  45: "Low tom",
  46: "Open hat",
  47: "Mid tom",
  48: "High tom",
  49: "Crash",
  50: "High tom",
  51: "Ride",
  53: "Ride bell",
  54: "Tambourine",
  56: "Cowbell",
  62: "Muted conga",
  64: "Low conga",
  65: "Timbale",
  67: "Agogo",
  69: "Cabasa",
  70: "Maracas",
  75: "Claves",
  76: "High block",
  77: "Low block",
  81: "Triangle",
};
export const hrSound = (key?: number) =>
  key !== undefined ? (names[key] ?? "Original key") : "Original key";

function originalLayout(m: Hr16Memory, p: Hr16Pattern) {
  if (m.version) return !m.version.startsWith("B");
  // The earliest images lack a version string. Require the full stock
  // kick/snare/hat/ride/crash layout before assuming the original ROM.
  return (
    p.pads[0].voice <= 10 &&
    p.pads[1].voice >= 11 &&
    p.pads[1].voice <= 18 &&
    p.pads.slice(2, 5).every((pad) => pad.voice >= 24 && pad.voice <= 28) &&
    [29, 30].includes(p.pads[12].voice) &&
    p.pads[13].voice === 31
  );
}

// The manual gives a span (an octave and a half), not a rate table.
// Interpolate between the two end settings and keep Tune 0 unshifted.
export const hrCents = (tune: number) =>
  Math.round((Math.max(-16, Math.min(15, tune)) * 1800) / 31);

/** All three hats share one voice. Crash alternates between two.
 * Pad identity is fixed even if every button plays the same sample. */
export function hrAllocation(pad: number) {
  return {
    group: pad >= 2 && pad <= 4 ? 2 : pad,
    voices: pad === 13 ? 2 : 1,
  };
}

export function hrKit(m: Hr16Memory, p: Hr16Pattern, internalPads = false) {
  const original = originalLayout(m, p);
  const triggers = hrPadKeys(m.triggers).map((base, i) => {
    const pad = p.pads[i];
    const unique =
      m.triggers.indexOf(base.note) === m.triggers.lastIndexOf(base.note);
    if (!unique && !internalPads) return base;
    return {
      ...base,
      hrPad: i,
      hrTune: pad.tune,
      gm: original ? keys[pad.voice - 1] : base.gm,
      level: Math.round((pad.volume * 127) / 99),
      // The player reserves zero for random pan. Keep hard left at 1.
      pan: Math.round(1 + pad.pan * 21),
    };
  });
  return { original, triggers };
}

/** Stage one fixed trigger map. Unknown and shared keys retain the
 * player's fallback drum key. A stored pattern never starts a sequence. */
export function hrProfile(
  memory: Hr16Memory,
  pattern: Hr16Pattern,
  port: number,
  channel: number,
): RoutedProfile | undefined {
  const triggers = hrKit(memory, pattern).triggers.filter(
    (t) => t.gm !== undefined,
  );
  if (!triggers.length) return;
  const device = memory.version?.startsWith("B") ? "HR-16B" : "HR-16";
  const kit = "Pattern " + hrSlot(pattern.number);
  return {
    port,
    channel,
    device,
    name: device + " · " + kit,
    kit,
    hr16Kit: pattern.number,
    triggers,
  };
}

export function hrSongInfo(m: Hr16Memory, s: Hr16Song) {
  const missing = new Set<number>();
  let count = 0,
    hits = 0,
    seconds = 0,
    percent = 100;
  const patterns = new Map(m.patterns.map((p) => [p.number, p]));
  for (const n of s.steps) {
    if (n >= 100) {
      percent = n - 50;
      continue;
    }
    count++;
    const p = patterns.get(n);
    if (!p?.clocks) {
      missing.add(n);
      continue;
    }
    hits += p.hits.length;
    seconds += (p.clocks * 60 * 100) / (96 * m.tempo * percent);
  }
  const reason = !count
    ? "No pattern steps."
    : missing.size
      ? "Missing or unreadable patterns · " +
        [...missing].map(hrSlot).join(", ")
      : hits > 200000
        ? "Over the 200,000-hit MIDI limit."
        : undefined;
  return { hits, seconds, reason };
}

export function hrLibraries(setup?: Hr16Setup): Hr16Library[] {
  if (!setup) return [];
  return setup.banks.map((b, index) => {
    const { memory: m, port } = b;
    const timeline = setup.timeline.filter((e) => e.port === port);
    const scheduled = timeline.some(
      ({ change: c }) => c.kind === "load" && c.index === index,
    );
    const lib: Hr16Library = { ...b, index, scheduled, inferred: false };
    const refuse = (reason: string) => ({ ...lib, reason });
    if (setup.warnings.length)
      return refuse("Check the incomplete setup before choosing a kit.");
    if (setup.banks.filter((bank) => bank.port === port).length > 1)
      return refuse("Several banks share this port.");
    const selections = new Set<number>();
    let explicit = false;
    for (const { change: c } of timeline) {
      if (c.kind === "select") {
        if (c.song)
          return {
            ...lib,
            song: c.number,
            reason: "Song mode selects a sequence of patterns.",
          };
        explicit = true;
        selections.add(c.number);
      } else if (
        c.kind === "program" &&
        m.programSelect &&
        c.channel === m.channel - 1
      )
        selections.add(c.program);
    }
    if (!selections.size)
      return refuse(
        m.programSelect
          ? "No active pattern selection for this bank."
          : "MIDI program selection is off.",
      );
    if (selections.size > 1)
      return refuse(
        "The arrangement selects several programs. A single kit would override those changes.",
      );
    const [number] = selections;
    const pattern = m.patterns.find((p) => p.number === number);
    if (!pattern)
      return refuse(
        "The selected program has no readable pattern in this bank.",
      );
    if (!explicit && m.songs.some((s) => s.number === number && s.steps.length))
      return refuse("Both a song and a pattern match the program.");
    lib.selected = number;
    lib.inferred = !explicit;
    if (!m.channel || !m.receive)
      return refuse(
        !m.channel
          ? "Omni mode has no single channel."
          : "MIDI trigger input is off.",
      );
    if (m.manual)
      return refuse("Manual Voice/Tune/Mix overrides the stored kit.");
    return { ...lib, kit: hrKit(m, pattern).triggers };
  });
}
