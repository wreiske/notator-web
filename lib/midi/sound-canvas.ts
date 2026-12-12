import type { DevicePart } from "./device-dumps";
import type { DrumTrigger, RoutedProfile } from "./device-profile";
import { gsPad, gsTone } from "./gs-tones";

// Serialized by son_parser::sound_canvas. There is deliberately no second
// packet assembler here. Rust resolves physical tracks, timing and conflicts.
export type GsSetup = {
  libraries: GsLibrary[];
  toneLoads: {
    fileTick: number;
    slot: number;
    port: number;
    unit: number;
    number: number;
    before: number;
    address: number;
  }[];
  programs: {
    fileTick: number;
    port: number;
    slot: number;
    change:
      | { kind: "program"; channel: number; program: number }
      | { kind: "bank"; channel: number; bank: number };
  }[];
  warnings: string[];
};
export type GsLibrary = {
  slot: number;
  port: number;
  unit: number;
  packets: number;
  completePlayback: boolean;
  lastLoad: number;
  incomplete: number;
  conflicts: number;
  invalid: number;
  system: { tuning: number; volume: number; shift: number; pan: number } | null;
  common: {
    name: string;
    reserve: number[];
    reverb: number[];
    chorus: number[];
  } | null;
  parts: GsPart[];
  kits: GsKit[];
};
export type GsWave = {
  rate: number;
  pitch: number;
  filter: number;
  amplitude: number;
};
export type GsRoute = {
  pitch: number;
  cutoff: number;
  amplitude: number;
  lfo: [GsWave, GsWave];
};
export type GsControls = {
  cc: [number, number];
  wheel: GsRoute;
  bend: GsRoute;
  pressure: GsRoute;
  key: GsRoute;
  cc1: GsRoute;
  cc2: GsRoute;
};
export type GsPart = {
  controls?: GsControls | null;
  number: number;
  channel: number;
  bank: number;
  program: number;
  rhythm: number;
  bulk: boolean;
  defaults: boolean;
  receive: number;
  pedals: number;
  poly: boolean;
  assign: number;
  mix: {
    level: number;
    pan: number;
    shift: number;
    fine: number;
    low: number;
    high: number;
    depth: number;
    offset: number;
    chorus: number;
    reverb: number;
    bend: number | null;
    scale: number[];
    tone: number[];
  } | null;
};
export type GsKit = {
  number: number;
  name: string;
  keys: Required<Omit<DrumTrigger, "label" | "gm">>[];
};
export type GsPlayer = GsPart & {
  /** A companion file has no event to wait for in the current song. */
  load?: GsSetup["toneLoads"][number];
  effects: GsLibrary["common"];
  gm: number;
};

export const gsReceivesNotes = (p: GsPart) =>
  p.channel < 16 && !!(p.receive & 4);
export const gsPrograms = (p: GsPart) => !!(p.receive & 32);

export function gsController(p: GsPart, cc: number) {
  // Channel-mode messages (especially panic) are always available.
  if (cc >= 120) return true;
  // The RPN/NRPN switches are independent of ordinary controllers.
  if (
    cc === 100 ||
    cc === 101 ||
    cc === 6 ||
    cc === 38 ||
    cc === 96 ||
    cc === 97
  )
    return !!(p.receive & 2);
  if (cc === 98 || cc === 99) return !!(p.receive & 1);
  if (!(p.receive & 16)) return false;
  const flag = [1, 7, 10, 11, 64, 65, 66, 67].indexOf(cc);
  return flag < 0 || !!(p.pedals & (128 >> flag));
}

export function gsVelocity(p: GsPart, v: number) {
  if (!p.mix || v <= 0) return v;
  // Approximate the SC-55 sensitivity curve, neutral at 64/64.
  return Math.max(
    1,
    Math.min(127, Math.round((v * p.mix.depth) / 64) + (p.mix.offset - 64) * 2),
  );
}

export function gsTuning(p: GsPart, note: number, pad?: DrumTrigger) {
  if (p.rhythm) return ((pad?.pitch ?? 60) - 60) * 100;
  if (!p.mix) return 0;
  const cents = p.mix.scale[note % 12];
  if (!p.mix.fine) return cents;
  const hz = 440 * 2 ** ((note - 69 + cents / 100) / 12);
  return cents + 1200 * Math.log2(Math.max(1, hz + p.mix.fine / 10) / hz);
}

export function gsName(library: GsLibrary, p: GsPart) {
  if (p.rhythm) {
    const map = library.kits.find((k) => k.number === p.rhythm);
    return map?.name || "GS rhythm set " + p.program;
  }
  return (
    gsTone(p.bank, p.program)?.name ??
    "GS variation " + p.bank + " / " + p.program
  );
}

export function gsTriggers(library: GsLibrary, p: GsPart): DrumTrigger[] {
  if (!p.rhythm) return [];
  const kit = library.kits.find((k) => k.number === p.rhythm);
  const keys =
    kit?.keys ??
    Array.from({ length: p.program === 127 ? 82 : 62 }, (_, i) => ({
      note: 27 + i,
    }));
  return keys.map((k): DrumTrigger => {
    const sound = gsPad(p.program, k.note, kit?.name);
    return sound
      ? { ...sound, ...k }
      : { ...k, label: "Silent", receive: false };
  });
}

/** A standalone map is useful even without its part dump. The listener
 * chooses the receiving channel rather than inferring it from the unit. */
export function gsKitPart(kit: GsKit, channel: number): GsPart {
  const program =
    (
      {
        POWER: 16,
        SFX: 56,
        JAZZ: 32,
        BRUSH: 40,
        ORCHESTRA: 48,
        ROOM: 8,
        ELECTRONIC: 24,
        "TR-808": 25,
      } as Record<string, number>
    )[kit.name.toUpperCase()] ?? 0;
  return {
    number: 10,
    channel,
    bank: 0,
    program,
    rhythm: kit.number,
    bulk: false,
    defaults: true,
    controls: null,
    poly: true,
    assign: 0,
    receive: 255,
    pedals: 255,
    mix: null,
  };
}

/** A duplicate channel requires the listener to choose which of the two
 * parts the local synth will play. Unknown banks never select a proxy. */
export function gsProfile(
  library: GsLibrary,
  p: GsPart,
  port = library.port,
  setup?: GsSetup,
): RoutedProfile | undefined {
  const tone = gsTone(p.bank, p.program);
  if (!gsReceivesNotes(p) || (!tone && !p.rhythm)) return;
  const name = gsName(library, p);
  return {
    name,
    device: "SC-55",
    port,
    channel: p.channel,
    gs: {
      ...p,
      gm: tone?.gm ?? p.program,
      effects: library.common,
      load:
        library.completePlayback && setup
          ? setup.toneLoads.findLast(
              (m) =>
                m.port === port &&
                m.slot === library.slot &&
                m.unit === library.unit &&
                m.number === p.number,
            )
          : undefined,
    },
    mix: p.mix ? { ...p.mix, bend: p.mix.bend ?? undefined } : undefined,
    ...(p.rhythm ? { kit: name, triggers: gsTriggers(library, p) } : {}),
  };
}

export function gsProfiles(
  library: GsLibrary,
  port = library.port,
  setup?: GsSetup,
) {
  return library.parts.flatMap((p) => {
    if (
      library.parts.some(
        (q) => q !== p && q.channel === p.channel && gsReceivesNotes(q),
      )
    )
      return [];
    const profile = gsProfile(library, p, port, setup);
    return profile ? [profile] : [];
  });
}

export function gsVoices(library: GsLibrary, setup?: GsSetup): DevicePart[] {
  return library.parts.filter(gsReceivesNotes).map((p) => {
    const profile = gsProfile(library, p, library.port, setup);
    return {
      channel: p.channel,
      patch: gsName(library, p),
      detail: [
        "GS part " + p.number,
        "bank " + p.bank,
        "PC " + p.program,
        p.defaults ? "default routing" : "",
        p.rhythm ? "map " + p.rhythm : !p.poly ? "mono" : "",
      ]
        .filter(Boolean)
        .join(" · "),
      confidence: p.defaults || p.bank ? "medium" : "high",
      gm: profile ? (p.rhythm ? "drum" : profile.gs?.gm) : undefined,
      profile,
    };
  });
}

// Live DT1 only re-selects an already validated tone from the exact
// originating slot and unit. No incoming packet may create a new bank.
export function gsWritesTone(
  p: GsPlayer,
  slot: number | undefined,
  bytes: ArrayLike<number>,
) {
  const m = p.load;
  if (
    !m ||
    slot !== m.slot ||
    bytes.length < 11 ||
    bytes.length > 138 ||
    bytes[0] !== 240 ||
    bytes[1] !== 65 ||
    bytes[2] !== m.unit ||
    bytes[3] !== 66 ||
    bytes[4] !== 18 ||
    bytes[bytes.length - 1] !== 247
  )
    return false;
  const pos = m.address - (bytes[5] * 16384 + bytes[6] * 128 + bytes[7]);
  if (
    pos < 0 ||
    pos >= bytes.length - 10 ||
    bytes[pos + 8] !== (p.bulk ? p.program & 15 : p.program)
  )
    return false;
  let sum = 0;
  for (let i = 5; i < bytes.length - 1; i++) sum += bytes[i];
  return !(sum & 127);
}
