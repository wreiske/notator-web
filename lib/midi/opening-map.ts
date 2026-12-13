import type { SongData } from "@/lib/son-parser/types";
import { isLocalProfile } from "./device-profile";
import { suggestChannelMap, type ChannelSuggestion } from "./auto-map";
import {
  autoMap,
  GM_KIT,
  mappedChannels,
  setSound,
  songMap,
  type ChannelMap,
} from "./channel-map";
import { analyzeDeviceSetup, type DeviceSetup } from "./device-setup";

export type OpeningMap = {
  map: ChannelMap;
  setup: DeviceSetup;
  suggestions: ChannelSuggestion[];
};

/** Offer only changes that are useful without a manual channel-by-channel review.
 * Keep the complete evidence for anyone who opens the detailed editor. */
export function suggestOpeningMap(song: SongData): OpeningMap | null {
  const setup = analyzeDeviceSetup(song);
  const suggestions = suggestChannelMap(song, setup);
  const original = song.channelConfig;
  const candidates = suggestions.map((s, ch) => {
    const current = original.programs[ch];
    const part = setup.channels[ch];
    if (s.used && !s.conflict && !s.backup && isLocalProfile(s.profile)) return s;
    const onDrums = (ch & 15) === GM_KIT;
    const differs = s.drum
      ? !onDrums
      : s.program !== null && (onDrums || s.program !== current);

    // Even piano (program zero) can be intentional. An identified drum
    // machine's pattern number, e.g. HR-16 08, is not a GM instrument.
    const deviceKit = s.fromSetup && s.drum && part.programs.length <= 1;
    const explicit =
      s.hasProgramChange || part.programs.length > 0 || current !== 0;
    if (
      s.used &&
      differs &&
      !s.conflict &&
      !s.fromMuted &&
      !s.backup &&
      (!explicit || deviceKit) &&
      (!part.devices.length || s.fromSetup)
    ) {
      return s;
    }

    // Keep the original channel occupancy so routing never borrows an
    // active part or one carrying explicit program changes.
    return { ...s, program: null, drum: false, profile: undefined };
  });
  let map = autoMap(songMap(original), candidates, original);
  // External GM gear always treats channel 10 as drums. Only offer a
  // melody there when routing found a safe destination for it.
  for (let kit = GM_KIT; kit < original.programs.length; kit += 16) {
    if (!map.drums.has(kit) && map.config.channels[kit] === GM_KIT) {
      map = setSound(map, kit, "original", original);
    }
  }
  if (!mappedChannels(map).length) return null;
  return { map, setup, suggestions };
}

export type OpenMapMode = "ask" | "auto" | "original";
const key = "notator.autoMapOnOpen";

export function readOpenMapMode(): OpenMapMode {
  try {
    const mode = window.localStorage.getItem(key);
    if (mode === "auto" || mode === "original") return mode;
  } catch {
    /* Storage is unavailable in some private windows. */
  }
  return "ask";
}

export function saveOpenMapMode(mode: OpenMapMode): boolean {
  try {
    window.localStorage.setItem(key, mode);
    return true;
  } catch {
    return false;
  }
}
