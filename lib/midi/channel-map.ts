import type { ChannelConfig } from "@/lib/son-parser/types";
import { isLocalProfile, type RoutedProfile } from "./device-profile";
import type { ChannelSuggestion } from "./auto-map";

/** Ch. 10 carries percussion on a GM device. The internal synth keeps each
 * source separate so that its volume, pan and sustain stay independent. */
export const GM_KIT = 9;

export interface ChannelMap {
  config: ChannelConfig;
  drums: ReadonlySet<number>;
  overrides: ReadonlySet<number>;
  manual: ReadonlySet<number>;
  profiles: RoutedProfile[];
  useProfiles: boolean;
}

export function songMap(config: ChannelConfig): ChannelMap {
  return {
    config,
    drums: new Set([GM_KIT]),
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
  const channels = Array.from({ length: 16 }, (_, i) => i);
  for (const ch of map.drums) channels[ch] = GM_KIT;
  if (!map.drums.has(GM_KIT)) {
    // A melodic part on channel 10 can take a kit's old channel. With no
    // kits, look for an unused channel instead of merging melodic voices.
    const free = channels.findIndex((_, i) => i !== GM_KIT && map.drums.has(i));
    const spare =
      free >= 0
        ? free
        : suggestions.findIndex(
            (s, i) =>
              i !== GM_KIT &&
              !s.used &&
              !s.hasProgramChange &&
              !map.overrides.has(i),
          );
    if (spare >= 0) {
      channels[GM_KIT] = spare;
      channels[spare] = GM_KIT;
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
  if (sound === "kit" || (sound === "original" && ch === GM_KIT)) drums.add(ch);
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
  const profiles = map.profiles.filter((p) => p.channel !== ch);
  return { ...map, config: { ...map.config, programs }, drums, overrides, manual, profiles };
}

/** Applied source channels, including local bank translations which do
 * not replace the MIDI bytes sent to external equipment. */
export function mappedChannels(map: ChannelMap): number[] {
  const matched = new Set(map.overrides);
  if (map.useProfiles) for (const p of map.profiles) if (isLocalProfile(p)) matched.add(p.channel);
  return [...matched].sort((a,b) => a-b);
}

export function localDevice(map: ChannelMap, ch: number) {
  const p = map.profiles.find(p => p.channel === ch && isLocalProfile(p));
  return p?.device ?? "M1";
}

export function localVoice(map: ChannelMap, ch:number, port?:number) {
  const profile = map.useProfiles ? map.profiles.find(p => p.channel === ch &&
    (port === undefined || p.port === port) && isLocalProfile(p)) : undefined;
  if (profile?.gs) return {
    name: profile.name, gm: profile.gs.gm,
    drum: !!profile.gs.rhythm, shift: profile.mix?.shift ?? 0,
  };
  const layer = profile?.layers?.[0];
  if (layer && profile?.layers) return {
    name: profile.name,
    gm: layer.gm,
    drum: profile.layers.every(v => v.rhythm || v.drumKey !== undefined),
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
      const sound = isLocalProfile(s.profile) ? "original" : s.drum ? "kit" : s.program!;
      draft = setSound(draft, ch, sound, original, false);
      if (s.profile) draft.profiles.push(s.profile);
    }
  }
  // Local banks do not own external MIDI routing. In a local-only
  // pass preserve any non-identity channel map supplied by the song.
  if (!draft.overrides.size) {
    return { ...draft, config: { ...draft.config, channels: original.channels } };
  }
  return routeChannels(draft, suggestions);
}

/** Stage a local bank patch. The channel's original MIDI program and
 * destination stay intact, even when the local patch is a split or layer. */
export function stageLocalParts(
  map: ChannelMap,
  profiles: readonly RoutedProfile[],
  original: ChannelConfig,
): ChannelMap {
  let next = map;
  for (const profile of profiles) {
    if (!isLocalProfile(profile)) continue;
    const { channel, port } = profile;
    const otherPorts = next.profiles.filter(p =>
      p.channel === channel && p.port !== port && isLocalProfile(p),
    );
    const base = setSound(next, channel, "original", original);
    next = {
      ...base,
      manual: new Set([...base.manual, channel]),
      useProfiles: true,
      profiles: [...base.profiles, ...otherPorts, profile],
    };
  }
  return next;
}
