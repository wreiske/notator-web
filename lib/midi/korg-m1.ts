// The Rust reader checks the packed banks. This module connects selected
// MULTI timbres to playable GM approximations, only for the internal synth.
import type { DevicePart } from "./device-dumps";
import { m1DelayMs, m1Source, type M1Modulation, type M1Oscillator } from "./m1-voice";
import type {
  DrumTrigger,
  PartProfile,
  RoutedProfile,
  VoiceLayer,
} from "./device-profile";

export const M1 = "Korg M1";
export type M1Program = {
  name: string;
  mode: number;
  sound: number;
  octave: number;
  second?: number | null;
  secondOctave: number;
  mono?: boolean;
  hold?: boolean;
  bend?: number | null;
  modulation?: M1Modulation | null;
  oscillators?: M1Oscillator[] | null;
};
export type M1Timbre = {
  index: number;
  program: number;
  channel: number;
  level: number;
  transpose: number;
  detune: number;
  pan: number;
  instrumentPan: boolean;
  low: number;
  high: number;
  minVelocity: number;
  maxVelocity: number;
  programChanges: boolean;
};
export type M1Combination = { name: string; kind: number; parts: M1Timbre[] };
type Pad = {
  key: number;
  instrument: number;
  pan: number;
  tune: number;
  level: number;
  decay: number;
};
type Global = { transpose: number; tune: number; kits: Pad[][] };
type Memory = {
  globalChannel: number;
  card: boolean;
  buffer: boolean;
  programs: M1Program[];
  combinations: M1Combination[];
  global?: Global;
};
export type M1Setup = {
  warnings: string[];
  banks: { slot: number; port: number; memory: Memory }[];
  timeline: {
    port: number;
    slot: number;
    fileTick: number;
    change:
      | { kind: "load"; index: number }
      | { kind: "mode"; channel: number; mode: number }
      | { kind: "program"; channel: number; program: number };
  }[];
};
export interface M1Library {
  port: number;
  globalChannel: number;
  card: boolean;
  buffer: boolean;
  programs: M1Program[];
  combinations: M1Combination[];
  global?: Global;
  selected?: number;
  reason?: string;
  parts: DevicePart[];
}

export interface M1Voice {
  name: string;
  gm: number;
  drum: boolean;
  shift: number;
  layers?: VoiceLayer[];
}
export interface M1Player {
  initial: number;
  voices: Record<number, M1Voice>;
  minVelocity: number;
  maxVelocity: number;
  cents: number;
  changes: boolean;
}

const clamp = (value: number, min = 0, max = 127) =>
  Math.min(max, Math.max(min, Math.round(value)));
const signedPan = (pan: number) => (pan <= 10 ? clamp(pan * 12.7, 1) : 64);
const id = (number: number) => String(number).padStart(2, "0");

// Original instrument and multisound numbers, not GM program numbers.
// These are approximate families for audition, not sample or effect data.
const multisound = [
  0, 4, 5, 7, 6, 16, 17, 18, 24, 25, 27, 104, 104, 32, 34, 33, 35, 38, 39, 11,
  14, 14, 14, 108, 108, 12, 73, 75, 76, 53, 52, 48, 61, 62, 66, 59, 56, 58, 68,
  74, 77, 118, 99, 99, 112, 99, 115, 115, 115, 115, 115, 55, 98, 98, 121, 121,
  107, 107, 11, 11, 15, 115, 115, 26, 30, 30, 36, 36, 36, 107, 89, 89, 53, 53,
  54, 54, 54, 4, 5, 5, 0, 7, 11, 38, 39, 14, 16, 17, 54, 80, 82, 81, 82, 80, 80,
  82, 82, 82, 80, 80,
];
const drumGM = [
  0, 36, 35, 36, 38, 40, 38, 40, 37, 45, 48, 42, 46, 42, 46, 49, 63, 64, 65, 66,
  56, 39, 54, 50, 51, 39, 58, 70, 75, 76, 39, 78, 53, 76, 80, 75, 81, 81, 53,
  53, 53, 53, 53, 37, 76,
];

export function m1Voice(p: M1Program, slot: number): M1Voice | null {
  const name = p.name || "I" + id(slot);
  if (p.mode === 2) return { name, gm: 0, drum: true, shift: 0 };
  let gm = multisound[p.sound];
  if (gm === undefined) return null; // External PCM card, unknown waves.
  if (/slap/i.test(name) && gm >= 32 && gm <= 39) gm = 36;
  if (/sax/i.test(name)) gm = 66;
  if (/(ooh|aah|choir)/i.test(name)) gm = 52;
  if (/(synth|solo)/i.test(name) && p.sound >= 89) gm = 81;
  return { name, gm, drum: false, shift: p.octave * 12 };
}

// Share the rendering of a program between fixed auditions and the
// selected MULTI, where a Program Change can replace both sources.
function pitchedLayers(
  p: M1Program,
  slot: number,
  base: Omit<VoiceLayer, "gm" | "name">,
  warn: (suffix: string) => void,
) {
  const layers: VoiceLayer[] = [];
  const voices = [m1Voice(p, slot)];
  if (p.mode === 1 && p.second != null)
    voices.push(
      m1Voice({ ...p, sound: p.second, octave: p.secondOctave }, slot),
    );
  const count = voices.filter(Boolean).length;
  if (p.oscillators === null)
    warn(" has unknown oscillator settings. Using the basic sound.");
  for (const [i, v] of voices.entries()) {
    if (!v) {
      warn(" needs an external or unknown PCM waveform.");
      continue;
    }
    const osc = p.oscillators?.[i];
    if (osc && (!osc.level || (!osc.amp[1] && !osc.amp[3] && !osc.amp[5])))
      continue;
    const shift = base.shift + v.shift + (osc?.interval ?? 0);
    if (base.low + shift > 127 || base.high + shift < 0) {
      warn(" is outside the playable key range.");
      continue;
    }
    const layer: VoiceLayer = {
      ...base,
      name: v.name,
      gm: v.gm,
      shift,
      cents: base.cents + (osc?.detune ?? 0),
      level: clamp((base.level * (osc?.level ?? 99)) / (99 * count), 1),
      low: Math.max(base.low, -shift),
      high: Math.min(base.high, 127 - shift),
    };
    if (osc) {
      layer.m1 = m1Source(osc, i + 1, !!p.hold, p.modulation);
      layer.delayMs = m1DelayMs(osc.delay);
      if (p.mono) layer.assignment = "solo";
      else layer.poly = p.mode === 1 ? 8 : 16;
      if (p.bend != null) {
        layer.bendUp = p.bend;
        layer.bendDown = -p.bend;
      }
    }
    layers.push(layer);
  }
  if (!layers.length && count) warn(" has no audible oscillators in range.");
  return layers;
}

/** The particular key is a pitched region's upper bound. The drum
 * oscillator octave affects which region receives the incoming note. */
export function m1Triggers(kit: Pad[], offset: number): DrumTrigger[] {
  const triggers: DrumTrigger[] = [];
  for (let note = 0; note < 128; note++) {
    const key = note + offset;
    if (key < 0 || key > 127) continue;
    const pad = kit.find((d) => d.key >= key);
    if (!pad) continue;
    const gm = drumGM[pad.instrument];
    const label =
      gm === undefined
        ? "PCM card " + (pad.instrument - 44)
        : "M1 drum " + pad.instrument;
    triggers.push({
      note,
      label,
      gm,
      receive: !!gm,
      level: clamp((127 * (99 + pad.level)) / 99),
      pitch: key - pad.key + pad.tune / 10,
      pan: signedPan(pad.pan),
      group: gm === 42 || gm === 46 ? 1 : undefined,
      gate: false,
    });
  }
  return triggers;
}

export type M1Selection = "program" | "combination" | "kit";

/** A manual, fixed audition has no authority to follow a program
 * change from the source. Resolve each oscillator and keep all timbres
 * sharing a receive channel together, including velocity splits. */
export function m1Audition(
  lib: M1Library,
  kind: M1Selection,
  index: number,
  port = lib.port,
  channel = lib.globalChannel,
) {
  const { global, card } = lib;
  const combo = kind === "combination" ? lib.combinations[index] : undefined;
  const multi = combo?.kind === 4;
  const layersByChannel = new Map<number, VoiceLayer[]>();
  const problems = new Set<string>();
  const slot = (card ? "C" : "I") + id(index);
  const label =
    kind === "kit"
      ? "Drum kit " + (index + 1)
      : (lib.buffer ? "Edit" : slot) +
        " · " +
        ((combo ?? lib.programs[index])?.name || "Untitled");
  function add(p: M1Program | undefined, num: number, t?: M1Timbre) {
    const part = t ? "Part " + (t.index + 1) : label;
    if (!p) {
      problems.add(
        part +
          " needs the matching " +
          (num >= 100 ? "card" : "internal") +
          " program bank.",
      );
      return;
    }
    const low = t?.low ?? 0,
      high = t?.high ?? 127;
    const minVelocity = Math.max(1, t?.minVelocity ?? 1),
      maxVelocity = t?.maxVelocity ?? 127;
    const level = clamp((127 * (t?.level ?? 99)) / 99);
    const pan = t ? signedPan(t.pan) : 64;
    const shift = (global?.transpose ?? 0) + (t?.transpose ?? 0);
    const cents = (global?.tune ?? 0) + (t?.detune ?? 0);
    const ch = multi && t ? t.channel : channel;
    if (!level || low > high || minVelocity > maxVelocity) {
      problems.add(part + " has no audible range or level.");
      return;
    }
    const layers = layersByChannel.get(ch) ?? [];
    const start = layers.length;
    const common = {
      low,
      high,
      level,
      pan,
      shift,
      cents,
      minVelocity,
      maxVelocity,
    };
    if (p.mode === 2) {
      const kit = global?.kits[p.sound];
      if (!kit?.length) {
        problems.add(
          part + " needs drum kit " + (p.sound + 1) + " from Global.",
        );
        return;
      }
      const offset = shift + p.octave * 12;
      const roots = new Set(kit.map((pad) => pad.key - offset));
      for (const pad of m1Triggers(kit, offset)) {
        if (pad.note < low || pad.note > high) continue;
        if (!pad.receive || pad.gm === undefined) {
          if (pad.gm === undefined)
            problems.add(part + " has sounds on an external PCM card.");
          continue;
        }
        const gain = clamp((level * (pad.level ?? 127)) / 127);
        if (!gain) continue;
        layers.push({
          ...common,
          name: pad.label,
          gm: 0,
          drumKey: pad.gm,
          regionRoot: roots.has(pad.note),
          low: pad.note,
          high: pad.note,
          shift: 0,
          level: gain,
          pan: !t || t.instrumentPan ? (pad.pan ?? 64) : pan,
          cents: cents + Math.round(100 * (pad.pitch ?? 0)),
          rhythm: true,
          gate: false,
          group: pad.group === undefined ? undefined : 1 + (t?.index ?? 0),
        });
      }
      if (layers.length === start)
        problems.add(part + " has no playable drum keys in range.");
    } else {
      layers.push(
        ...pitchedLayers(p, num % 100, common, (s) => problems.add(part + s)),
      );
    }
    if (layers.length > start) layersByChannel.set(ch, layers);
  }
  if (kind === "combination") {
    if (!combo?.parts.length)
      problems.add("No enabled parts in this combination.");
    for (const t of combo?.parts ?? []) {
      const n = t.program;
      const p =
        n >= 100 === card && !lib.buffer ? lib.programs[n % 100] : undefined;
      add(p, n, t);
    }
  } else if (kind === "kit") {
    add(
      { name: label, mode: 2, sound: index, octave: 0, secondOctave: 0 },
      index,
    );
  } else add(lib.programs[index], card ? index + 100 : index);
  const parts: RoutedProfile[] = Array.from(
    layersByChannel,
    ([channel, layers]) => ({
      name: label,
      device: "M1",
      port,
      channel,
      layers,
    }),
  );
  return { parts, multi, warnings: Array.from(problems) };
}

function part(library: M1Library, t: M1Timbre, changes: number[]): DevicePart {
  const { programs, global } = library;
  const channel = t.channel;
  const p = programs[t.program];
  const patch =
    p?.name ||
    (t.program >= 100 ? "C" + id(t.program - 100) : "I" + id(t.program));
  const selected = library.selected!;
  const detail =
    "I" +
    id(selected) +
    " · " +
    library.combinations[selected].name +
    " · Part " +
    (t.index + 1) +
    " · PC " +
    t.program;
  const hint = { channel, patch, detail };
  if (!p || t.low > t.high || t.minVelocity > t.maxVelocity) return hint;
  const first = m1Voice(p, t.program);
  if (!first) return hint;
  const voices: Record<number, M1Voice> = { [t.program]: first };
  if (t.programChanges) {
    for (const num of changes) {
      const next = programs[num] && m1Voice(programs[num], num);
      // Mixed kits and pitched programs require a different setup per attack.
      if (
        !next ||
        next.drum !== first.drum ||
        (first.drum && num !== t.program)
      )
        return hint;
      voices[num] = next;
    }
  }
  const shift = (global?.transpose ?? 0) + t.transpose;
  if (!first.drum) {
    for (const [num, voice] of Object.entries(voices)) {
      const source = programs[Number(num)];
      // Channel level and pan already run through the MULTI mixer.
      let unknown = false;
      const layers = pitchedLayers(
        source,
        Number(num),
        {
          low: t.low,
          high: t.high,
          minVelocity: t.minVelocity,
          maxVelocity: t.maxVelocity,
          level: 127,
          pan: 64,
          shift,
          cents: (global?.tune ?? 0) + t.detune,
        },
        () => {
          unknown = true;
        },
      );
      if (unknown || !layers.length) return hint;
      if (source.oscillators || source.mode === 1) voice.layers = layers;
    }
  }
  const profile: PartProfile = {
    name: M1 + " · " + patch,
    mix: {
      level: clamp((127 * t.level) / 99),
      pan: signedPan(t.pan),
      shift: first.drum ? 0 : shift,
      low: t.low,
      high: t.high,
      reverb: 0,
      chorus: 0,
    },
    m1: {
      initial: t.program,
      voices,
      minVelocity: t.minVelocity,
      maxVelocity: t.maxVelocity,
      cents: (global?.tune ?? 0) + t.detune,
      changes: t.programChanges,
    },
  };
  if (first.drum) {
    const kit = global?.kits[p.sound];
    if (!kit?.length) return hint;
    profile.kit = "Drum kit " + (p.sound + 1);
    profile.triggers = m1Triggers(kit, shift + p.octave * 12);
  }
  return {
    ...hint,
    gm: first.drum ? "drum" : first.gm,
    profile,
    confidence: "medium",
  };
}

/** Keep stored/filtered backups available for inspection. Suggestions require
 * a single unambiguous internal bank and a prior, explicit Combi Mode event
 * followed by a global Program Change on the same port. */
export function m1Libraries(setup?: M1Setup): M1Library[] {
  if (!setup) return [];
  const libraries: M1Library[] = [];
  const used = new Map<M1Library, number[]>();
  for (const [index, { port, memory: m }] of setup.banks.entries()) {
    const key = (l: M1Library) =>
      l.port === port &&
      l.globalChannel === m.globalChannel &&
      l.card === m.card;
    let lib = !m.buffer
      ? libraries.find(
          (l) =>
            key(l) &&
            !l.buffer &&
            !(m.programs.length && l.programs.length) &&
            !(m.combinations.length && l.combinations.length) &&
            !(m.global && l.global),
        )
      : undefined;
    if (!lib) {
      lib = {
        port,
        globalChannel: m.globalChannel,
        card: m.card,
        buffer: m.buffer,
        programs: [],
        combinations: [],
        parts: [],
      };
      libraries.push(lib);
      used.set(lib, []);
    }
    used.get(lib)!.push(index);
    if (m.programs.length) lib.programs = m.programs;
    if (m.combinations.length) lib.combinations = m.combinations;
    if (m.global) lib.global = m.global;
  }
  for (const lib of libraries) {
    const { port, globalChannel, programs, combinations } = lib;
    if (
      setup.warnings.length ||
      lib.card ||
      lib.buffer ||
      !programs.length ||
      !combinations.length ||
      programs.length !== combinations.length ||
      libraries.filter((l) => l.port === port).length !== 1
    ) {
      lib.reason =
        lib.buffer && programs.length
          ? "Edit buffer only. Preview the sound and stage it on the channel you want."
          : "Bank contents only. Auto Map needs one matching program and combination bank.";
      continue;
    }
    const pending = new Set(used.get(lib)!);
    let mode: number | undefined,
      chosen: number | undefined,
      ambiguous = false;
    const changes = new Map<number, number[]>();
    for (const m of setup.timeline) {
      if (m.port !== port) continue;
      const c = m.change;
      if (c.kind === "load") {
        pending.delete(c.index);
        if (chosen !== undefined) ambiguous = true;
      } else if (c.channel === globalChannel) {
        if (c.kind === "mode") {
          mode = c.mode;
          if (chosen !== undefined && mode !== 0) ambiguous = true;
        } else if (mode === 0) {
          if (pending.size || (chosen !== undefined && chosen !== c.program))
            ambiguous = true;
          chosen = c.program;
        }
      } else if (chosen !== undefined && c.kind === "program") {
        const list = changes.get(c.channel) ?? [];
        if (!list.includes(c.program)) list.push(c.program);
        changes.set(c.channel, list);
      }
    }
    if (
      ambiguous ||
      pending.size ||
      chosen === undefined ||
      !combinations[chosen]
    ) {
      lib.reason =
        "No single active combination confirmed by the song. Browse stored sounds below.";
      continue;
    }
    lib.selected = chosen;
    const combo = combinations[chosen];
    if (combo.kind !== 4) {
      lib.reason =
        "This combination uses a single voice, layers or splits. Review the parts manually.";
      continue;
    }
    for (const t of combo.parts) {
      if (
        t.channel === globalChannel ||
        combo.parts.filter((x) => x.channel === t.channel).length > 1
      )
        continue;
      lib.parts.push(part(lib, t, changes.get(t.channel) ?? []));
    }
  }
  return libraries;
}
