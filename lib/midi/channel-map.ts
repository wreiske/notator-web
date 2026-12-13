import { MIDI_SOURCES, sourceIndex, sourceLabel } from "./source";
import type { ChannelConfig } from "@/lib/son-parser/types";
import { isLocalProfile, type RoutedProfile } from "./device-profile";
import type { ChannelSuggestion } from "./auto-map";

/** Ch. 10 carries percussion on a GM device. The internal synth keeps each
 * source separate so that its volume, pan and sustain stay independent. */
export const GM_KIT = 9;

/** New maps use source indices 0..95 throughout. Older maps with 16
 * entries still apply each choice to that channel on every port. */
export interface ChannelMap {
  config: ChannelConfig;
  drums: ReadonlySet<number>;
  overrides: ReadonlySet<number>;
  manual: ReadonlySet<number>;
  profiles: RoutedProfile[];
  useProfiles: boolean;
}

/** One physical MIDI output still has just sixteen destinations. */
export function sharedPatchWarning(
  config: ChannelConfig,
  sources: Iterable<number>,
) {
  const first = new Map<number, number>();
  for (const source of sources) {
    const dest = config.channels[source];
    const prior = first.get(dest);
    if (prior !== undefined && prior >> 4 !== source >> 4) {
      const label = (i: number) => sourceLabel(i, config.channels.length);
      return `${label(prior)} and ${label(source)} share channel ${dest + 1} on one MIDI output. Choose separate outputs in MIDI settings for independent sounds.`;
    }
    first.set(dest, source);
  }
}

export function drumDefaults(config: ChannelConfig) {
  const kits = new Set([GM_KIT]);
  if (config.programs.length === MIDI_SOURCES)
    for (let i = GM_KIT + 16; i < MIDI_SOURCES; i += 16) kits.add(i);
  return kits;
}

export function profileSource(map: ChannelMap, part: RoutedProfile) {
  return sourceIndex(part.channel, part.port, map.config.programs.length);
}

export function songMap(config: ChannelConfig): ChannelMap {
  return {
    config,
    drums: drumDefaults(config),
    overrides: new Set(),
    manual: new Set(),
    profiles: [],
    useProfiles: true,
  };
}

/** Programs, volumes and pans are always indexed by the unmodified source.
 * Only the MIDI output and export use the destination channel array. */
export function routeChannels(
  map: ChannelMap,
  suggestions: ChannelSuggestion[],
): ChannelMap {
  // The dialog also runs this after a local preview or mix edit.
  // No GM overrides means the file's destination table is still in force.
  if (!map.overrides.size) return map;
  const channels = [...map.config.channels];
  // Remap each affected port independently. Never borrow another port's
  // unused channel or reset an untouched custom destination.
  const buses = new Set(Array.from(map.overrides, (source) => source & ~15));
  for (const base of buses) {
    const kit = base + GM_KIT;
    let spare = -1,
      freed = -1;
    for (let source = base; source < base + 16; source++) {
      const drum = map.drums.has(source);
      channels[source] = drum ? GM_KIT : source & 15;
      if (source === kit) continue;
      if (drum && freed < 0) freed = source;
      const s = suggestions[source];
      if (
        spare < 0 &&
        s &&
        !s.used &&
        !s.hasProgramChange &&
        !map.overrides.has(source)
      )
        spare = source;
    }
    if (map.drums.has(kit)) continue;
    const target = freed >= 0 ? freed : spare;
    if (target >= 0) {
      channels[kit] = target & 15;
      channels[target] = GM_KIT;
    }
  }
  return { ...map, config: { ...map.config, channels } };
}

export function setSound(
  map: ChannelMap,
  ch: number,
  sound: number | "kit" | "original",
  original: ChannelConfig,
  manualChoice = true,
): ChannelMap {
  const programs = [...map.config.programs];
  const drums = new Set(map.drums);
  const overrides = new Set(map.overrides);
  const manual = new Set(map.manual);
  if (sound === "kit" || (sound === "original" && (ch & 15) === GM_KIT))
    drums.add(ch);
  else drums.delete(ch);
  if (sound === "original") {
    programs[ch] = original.programs[ch];
    overrides.delete(ch);
    manual.delete(ch);
  } else {
    if (sound !== "kit") programs[ch] = sound;
    overrides.add(ch);
    if (manualChoice) manual.add(ch);
  }
  const profiles = map.profiles.filter((p) => profileSource(map, p) !== ch);
  let channels = overrides.size ? map.config.channels : original.channels;
  if (
    overrides.size &&
    sound === "original" &&
    ![...overrides].some((i) => i >> 4 === ch >> 4)
  ) {
    const base = ch & ~15;
    channels = [...channels];
    channels.splice(base, 16, ...original.channels.slice(base, base + 16));
  }
  return {
    ...map,
    config: { ...map.config, programs, channels },
    drums,
    overrides,
    manual,
    profiles,
  };
}

/** Applied source channels, including local bank translations which do
 * not replace the MIDI bytes sent to external equipment. */
export function mappedChannels(map: ChannelMap): number[] {
  const matched = new Set(map.overrides);
  if (map.useProfiles)
    for (const p of map.profiles)
      if (isLocalProfile(p)) matched.add(profileSource(map, p));
  return [...matched].sort((a, b) => a - b);
}

export function localDevice(map: ChannelMap, ch: number) {
  const p = map.profiles.find(
    (p) => profileSource(map, p) === ch && isLocalProfile(p),
  );
  return p?.device ?? "M1";
}

export function localVoice(map: ChannelMap, ch: number, port?: number) {
  const index =
    port === undefined ? ch : sourceIndex(ch, port, map.config.programs.length);
  const profile = map.useProfiles
    ? map.profiles.find(
        (p) =>
          profileSource(map, p) === index &&
          (port === undefined || p.port === port) &&
          isLocalProfile(p),
      )
    : undefined;
  if (profile?.hr16Kit !== undefined)
    return { name: profile.name, gm: 0, drum: true, shift: 0 };
  if (profile?.gs)
    return {
      name: profile.name,
      gm: profile.gs.gm,
      drum: !!profile.gs.rhythm,
      shift: profile.mix?.shift ?? 0,
    };
  const layer = profile?.layers?.[0];
  if (layer && profile?.layers)
    return {
      name: profile.name,
      gm: layer.gm,
      drum: profile.layers.every((v) => v.rhythm || v.drumKey !== undefined),
      shift: layer.shift,
    };
  return profile?.m1?.voices[profile.m1.initial];
}

export function autoMap(
  map: ChannelMap,
  suggestions: ChannelSuggestion[],
  original: ChannelConfig,
): ChannelMap {
  let draft = map;
  for (const [ch, s] of suggestions.entries()) {
    if (map.manual.has(ch)) continue;
    if (s.drum || s.program !== null) {
      const sound = isLocalProfile(s.profile)
        ? "original"
        : s.drum
          ? "kit"
          : s.program!;
      draft = setSound(draft, ch, sound, original, false);
      if (s.profile) draft.profiles.push(s.profile);
    }
  }
  return routeChannels(draft, suggestions);
}

/** Stage internal voices on their exact port and channel. Preserve even
 * explicit GM edits, since output and export are independent of local sound. */
export function stageLocalParts(
  map: ChannelMap,
  profiles: readonly RoutedProfile[],
): ChannelMap {
  const local = profiles.filter(isLocalProfile);
  if (!local.length) return map;
  const manual = new Set(map.manual);
  let next = map.profiles;
  for (const profile of local) {
    const { channel, port } = profile;
    manual.add(profileSource(map, profile));
    next = next.filter((p) => p.channel !== channel || p.port !== port);
    next.push(profile);
  }
  return { ...map, manual, useProfiles: true, profiles: next };
}
