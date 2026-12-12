import { suggestChannelMap } from "../midi/auto-map";
import { analyzeDeviceSetup } from "../midi/device-setup";
import { GM_FAMILIES } from "../midi/gm-instruments";
import type { SongData } from "../son-parser/types";

export interface Source {
  disk: string;
  diskDate?: string;
  /** Original FAT clock values, with no timezone information. */
  diskCreated?: string;
  diskModified?: string;
  copies?: string[];
  alternate?: string;
}
export type Catalog = Source & {
  category: "Arrangement" | "Patterns" | "Setup" | "Needs recovery";
  issue?: string;
  bpm?: number;
  meter?: string;
  bars?: number;
  patternCount?: number;
  notes?: number;
  channels?: number;
  tracks?: string[];
  sections?: string[];
  instruments?: string[];
  hardware?: string[];
  sysex?: number;
  programs?: number;
  notepad?: boolean;
};

function unique(names: string[], max = 48) {
  return [
    ...new Set(
      names
        .map((n) => n.replace(/[^\p{L}\p{N} .#&+'-]/gu, " ").trim())
        .filter((n) => /[\p{L}\p{N}]/u.test(n)),
    ),
  ].slice(0, max);
}

// Analyze the stored tracks, not just the selected playback pattern. Slot
// numbers disambiguate aliases, ghosts and the 32-track pattern view.
export function catalogSong(
  song: SongData,
  source: Source,
  notepad = false,
): Catalog {
  const setup = analyzeDeviceSetup(song);
  const map = suggestChannelMap(song, setup);
  const patterns = song.patterns.filter((p) =>
    p.tracks.some((t) => t.events.length || t.leadIn.length),
  );
  const tracks = [
    ...new Map(
      patterns.flatMap((p) => p.tracks).map((t) => [t.slot, t]),
    ).values(),
  ];
  const notes = tracks.reduce(
    (n, t) =>
      n + t.events.filter((e) => e.type === "note_on" && e.velocity > 0).length,
    0,
  );
  const arrangement = song.arrangement.filter((row) => row.lengthTicks > 0);
  const arranged = !!song.arrangeMode && arrangement.length > 1;
  const instruments = map
    .filter((m) => m.used && !m.conflict)
    .map((m) =>
      m.drum
        ? "Drums"
        : m.program === null
          ? ""
          : GM_FAMILIES[Math.floor(m.program / 8)],
    );
  return {
    ...source,
    category: !notes ? "Setup" : arranged ? "Arrangement" : "Patterns",
    bpm: Math.round(song.tempo * 10) / 10,
    meter: song.timeSignature.join("/"),
    bars: arranged ? arrangement.reduce((n, r) => n + r.length, 0) : undefined,
    notes,
    patternCount: patterns.length,
    channels: map.filter((m) => m.used).length,
    tracks: unique(tracks.map((t) => t.name)),
    sections: unique([
      ...patterns.map((p) => p.name),
      ...arrangement.map((r) => r.name),
    ]),
    instruments: unique(instruments),
    hardware: setup.devices.map((d) => d.displayName),
    sysex: setup.sysexCount,
    programs: setup.programCount,
    notepad,
  };
}
