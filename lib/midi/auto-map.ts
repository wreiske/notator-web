import type { SongData, TrackEvent } from "@/lib/son-parser/types";
import { isLocalProfile, type RoutedProfile } from "./device-profile";
import { analyzeDeviceSetup } from "./device-setup";
import { GM_INSTRUMENTS } from "./gm-instruments";

export type ChannelSuggestion = {
  /** Track labels and matching program comments, strongest matches first. */
  names: string[];
  /** Zero-based General MIDI program. Zero is a positive piano match. */
  program: number | null;
  drum: boolean;
  conflict: boolean;
  /** The only recognized track labels were muted throughout the song. */
  fromMuted: boolean;
  fromSetup?: boolean;
  fromComment?: boolean;
  profile?: RoutedProfile;
  backup?: boolean;
  hasProgramChange: boolean;
  /** Includes channels carrying notes on unnamed tracks. */
  used: boolean;
};

type Sound = number | "drum";

// Notator names are eight characters long. Match whole words and known
// abbreviations, not arbitrary substrings ("bassoon" is not a bass guitar).
const aliases = new Map<string, Sound>();
function register(sound: Sound, words: string) {
  for (const word of words.split(" ")) aliases.set(word, sound);
}

register(
  "drum",
  "drum drums drumkit gmdrums kit drms drm drumset drumshow perc percs percus percussn percuss percussion",
);
register(
  "drum",
  "kick kicks kik kck kd bd bdrum bassdr bassdrm bassdrum kickdrm kickdrum snare snares snaredrm snaredr snaredru snr sn sd",
);
register(
  "drum",
  "hat hats hh hhat chh ohh clhat ophat hihat hihats highhat openhat closedhh",
);
register("drum", "tom toms tomtom hitom midtom lowtom lotom floortom");
register(
  "drum",
  "cym cymb cymbal cymbals crash ride splash rim rimshot clap claps handclap cowbell",
);
register(
  "drum",
  "conga congas bongo bongos shaker shakers maracas tamb tamborie tambour tambourine timbal timbales hitimbal",
);
register(0, "piano pianos pian pno pnoacc pnogliss grandpno grandpiano");
register(3, "honky honkytonk");
register(
  4,
  "ep epno epian epiano elecpian elecpno electricpiano rhodes wurli wurlitz",
);
register(6, "harpsi harpsich harpsichord");
register(7, "clav clavinet clavi claviacc");
register(9, "glock glockenspiel");
register(11, "vibes vibraphone");
register(12, "marimba");
register(13, "xylo xylophon xylophone");
register(14, "bells tubularbells");
register(16, "organ organs org hammond hamm drawbar drawbarorgan");
register(18, "rockorg rockorgan");
register(19, "churchorg churchorgan pipeorg pipeorgan");
register(21, "accord accordion");
register(22, "harmonica");
register(24, "nylon nylongtr classicalguitar");
register(
  25,
  "guit guitar guitars git gtr gtrs acguit acgtr acousticguitar steelgtr",
);
register(26, "jazzgtr jazzguitar");
register(27, "egtr eguit cleangtr pickguit electricguitar");
register(29, "overdrive odgtr");
register(30, "distgtr distguit distortionguitar");
register(32, "acbass upright acousticbass");
register(
  33,
  "bass basses bassline bassgtr ebass elbass electricbass fingerbass",
);
register(34, "pickbass");
register(35, "fretless");
register(36, "slap slapbass");
register(38, "synbass synthbas synthbass sybass");
register(40, "vln violin violins");
register(41, "viola");
register(42, "cello celli");
register(43, "contrabass doublebass stringbs stringbass");
register(45, "pizz pizzicato");
register(46, "harp");
register(47, "timp timpani");
register(48, "str strs strgs strng strngs strings string");
register(50, "synstr synthstr synthstrings");
register(52, "choir chorus aah aahs ahh ahhs choirah choirahs");
register(53, "voice voices vox vocal vocals ooh oohs");
register(55, "orchhit orchestralhit");
register(56, "tpt trpt trmp trumpt trumpet trumpets");
register(57, "tbn trombone tromb");
register(58, "tuba");
register(60, "frhorn frenchhorn");
register(61, "brass brasssec brs horns horn brasssection");
register(62, "synbrass synthbrass synbrs");
register(64, "sopsax sopranosax");
register(65, "sax saxes saxophone altosax asax");
register(66, "tensax tenorsax tsax");
register(67, "barisax baritonesax");
register(68, "oboe");
register(70, "bassoon");
register(71, "clar clarinet");
register(72, "piccolo");
register(73, "flute flutes synflute");
register(75, "panflute");
register(80, "square squarelead");
register(81, "sawlead synthlead synlead sawtooth");
register(89, "pad pads warmpad synthpad");
register(104, "sitar");
register(105, "banjo");
register(110, "fiddle");
register(114, "steeldrm steeldrums");

const programNames = new Map(
  GM_INSTRUMENTS.map((name, i) => [normalize(name), i]),
);

function normalize(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function sounds(name: string): Sound[] {
  // Preserve numbers in full GM patch names such as "Pad 4 (choir)".
  const exact = programNames.get(normalize(name));
  if (exact !== undefined) return [exact];
  // Split punctuation and patch/part numbers (e.g. "k-1piano", "organ 2").
  // Prefer a specific compound like "bass drum" before its individual words.
  const words = name.toLowerCase().match(/[a-z]+/g) ?? [];
  const compound = aliases.get(words.join(""));
  if (compound !== undefined) return [compound];
  const matches = new Set<Sound>();
  for (const word of words) {
    const sound = aliases.get(word);
    if (sound !== undefined) matches.add(sound);
  }
  return [...matches];
}

interface Label {
  name: string;
  sounds: Sound[];
  notes: number;
}

// A track can be muted in one chain and audible in another. A set bit that
// survives intersection means the slot is silent in every use of that pattern.
function arrangementMutes(song: SongData) {
  const masks = new Map<number, number>();
  const include = (pattern: number, mask: number) => {
    if (pattern > 0) masks.set(pattern, (masks.get(pattern) ?? 0xffff) & mask);
  };
  if (song.arrangeMode !== false) {
    for (const row of song.arrangement) {
      if (!row.chains.length) include(row.patternIndex, 0);
      for (const chain of row.chains) {
        include(chain.pattern, chain.muteMask);
        if (song.tracks32Mode && chain.upperActive) {
          include(chain.pattern + 1, chain.muteMaskHi ?? 0);
        }
      }
    }
  }
  return masks;
}

function decide(
  labels: Label[],
  instrumentName: string,
): Pick<
  ChannelSuggestion,
  "names" | "program" | "drum" | "conflict" | "fromMuted"
> {
  const recognized = labels.filter((label) => label.sounds.length > 0);
  let hints = recognized.filter((label) => label.notes > 0);
  // A muted alternate (e.g. DEADNITE's "choir") can identify the sound
  // used by a generic "melody" part. Never overrule an audible named part.
  const fromMuted = !hints.length && recognized.length > 0;
  if (fromMuted) hints = recognized;
  if (!hints.length && instrumentName) {
    const fallback = sounds(instrumentName);
    if (fallback.length)
      hints = [{ name: instrumentName, sounds: fallback, notes: 0 }];
  }

  // "Bass" alone describes a part. A more specific name on the same
  // channel (e.g. "stringbs") can identify its timbre. Two different
  // specific bass sounds still need a human decision.
  const choices = new Set(hints.flatMap((hint) => hint.sounds));
  if (choices.size > 1 && choices.has(33)) {
    const bassOnly = [...choices].every(
      (s) => s !== "drum" && ((s >= 32 && s <= 39) || s === 43),
    );
    const genericBass = hints
      .filter((hint) => hint.sounds.includes(33))
      .every((hint) => /^bass(es|line)?\s*\d*$/i.test(hint.name));
    if (bassOnly && genericBass) choices.delete(33);
  }
  let winner = choices.size === 1 ? [...choices][0] : null;
  if (choices.size > 1 && choices.has("drum")) {
    // Kick, snare, hi-hat etc. often share a kit with a part named "bass".
    // Require independent drum labels and a clear majority of note attacks.
    let drums = 0;
    let others = 0;
    let drumNames = 0;
    for (const hint of hints) {
      if (hint.sounds.length === 1 && hint.sounds[0] === "drum") {
        drumNames++;
        drums += hint.notes;
      } else {
        others += hint.notes;
      }
    }
    if (drumNames >= 2 && drums > 0 && drums >= others * 2) winner = "drum";
  }

  const names = new Map<string, string>();
  if (winner !== null) {
    for (const hint of hints) {
      if (hint.sounds.includes(winner))
        names.set(hint.name.toLowerCase(), hint.name);
    }
  }
  for (const { name } of [...hints, ...labels])
    names.set(name.toLowerCase(), name);
  return {
    names: [...names.values()],
    program: typeof winner === "number" ? winner : null,
    drum: winner === "drum",
    conflict: choices.size > 1 && winner === null,
    fromMuted,
  };
}

/** Infer sounds by MIDI output channel without changing the song or routing. */
export function suggestChannelMap(
  song: SongData,
  setup = analyzeDeviceSetup(song),
): ChannelSuggestion[] {
  const channels = Array.from({ length: 16 }, () => ({
    labels: new Map<string, Label>(),
    comments: new Map<number, Map<string, string>>(),
    ports: new Set<number>(),
    used: false,
    hasProgramChange: false,
  }));
  const masks = arrangementMutes(song);
  const patterns = song.patterns.length
    ? song.patterns
    : [{ index: song.activePatternIndex, tracks: song.tracks }];

  for (const pattern of patterns) {
    const inSong = !masks.size || masks.has(pattern.index);
    const mask = masks.get(pattern.index) ?? 0;
    for (const track of pattern.tracks) {
      const audible = !track.params?.muted && !(mask & (1 << track.trackIndex));
      const name = track.name.trim();
      const key = name.toLowerCase();
      const port = track.params?.port ?? track.trackConfig?.midiPort ?? 0;

      const collect = (
        events: TrackEvent[],
        routing?: number[],
        leadIn = false,
      ) => {
        for (let i = 0; i < events.length; i++) {
          const event = events[i];
          const channel = channels[routing?.[i] ?? track.channel];
          if (!channel) continue;
          // Rust also collects initial programs from setup-only patterns and
          // lead-ins. A written change to GM program zero is still explicit.
          if (event.type === "program_change") {
            channel.hasProgramChange = true;
            const text = event.comment?.trim();
            if (text && audible && inSong && (leadIn || !track.loopTicks || event.tick < track.loopTicks)) {
              const byName = channel.comments.get(port) ?? new Map<string, string>();
              // Retain an overflow entry to disable inference on truncation.
              if (byName.size <= 32) byName.set(text.toLowerCase(), text);
              channel.comments.set(port, byName);
            }
          }
          if (!inSong || event.type !== "note_on" || event.velocity <= 0)
            continue;
          if (!leadIn && track.loopTicks > 0 && event.tick >= track.loopTicks)
            continue;
          if (audible) {
            channel.used = true;
            channel.ports.add(port);
          }
          if (!name) continue;
          let label = channel.labels.get(key);
          if (!label) {
            label = { name, sounds: sounds(name), notes: 0 };
            channel.labels.set(key, label);
          }
          if (audible) label.notes++;
        }
      };
      collect(track.played ?? track.events, track.playedChannels);
      if (track.leadIn?.length)
        collect(track.leadIn, track.leadInChannels, true);
    }
  }

  return channels.map(({ labels, comments, ports, used, hasProgramChange }, index) => {
    const named = decide(
      used ? [...labels.values()] : [],
      used ? song.instrumentNames[index]?.trim() : "",
    );
    const part = setup.channels[index];
    const result = { ...named, used, hasProgramChange };
    if (!used) return result;

    // Bank-aware local playback follows the raw PC sequence on its own
    // port. No channel remap or static program override is needed.
    if (isLocalProfile(part.profile) && ports.has(part.profile.port)) {
      return { ...result, conflict: false, program: part.program, drum: part.drum,
        profile: part.profile, backup: part.backup, fromSetup: true, fromMuted: false };
    }
    // A single pinned program cannot follow a changing patch sequence.
    if (part.programs.length > 1 && !part.drum) {
      return { ...result, program: null, drum: false, conflict: true };
    }
    if (!part.drum && part.program === null) {
      // A human label on the sole program of one output can clarify a
      // generic part. Do not infer across ports, program sequences or
      // conflicting patches. The opening prompt still preserves explicit PCs.
      const hints = ports.size === 1 && part.programs.length === 1
        ? comments.get([...ports][0]) : undefined;
      if (!hints?.size || hints.size > 32) return result;
      const programLabels = Array.from(hints.values(), (name) => ({
        name, notes: 1, sounds: sounds(name),
      }));
      if (!programLabels.some(label => label.sounds.length)) return result;
      const byComment = decide(programLabels, "");
      const combined = decide([...labels.values(), ...programLabels], "");
      // Do not let an annotation count as a second independent drum track.
      if (byComment.conflict || (combined.drum && !named.drum && (named.conflict || named.program !== null) && !named.fromMuted))
        return { ...result, names: combined.names, program: null, drum: false, conflict: true };
      return { ...result, ...combined, fromComment: !combined.conflict };
    }
    // A single source-channel override would also affect the same channel
    // on any other output. Only infer a setup for its actual destination.
    if (part.profile && (ports.size > 1 || !ports.has(part.profile.port))) {
      return { ...result, program: null, drum: false, conflict: true };
    }

    // Prefer a decoded part to an informal label, but treat weaker evidence
    // (muted backups, label-only devices) as a hint when names are ambiguous.
    if (
      part.confidence !== "high" &&
      !named.fromMuted &&
      (named.program !== null || named.drum) &&
      (named.drum !== part.drum || named.program !== part.program)
    ) {
      return { ...result, program: null, drum: false, conflict: true };
    }
    return {
      ...result,
      program: part.program,
      drum: part.drum,
      fromSetup: true,
      profile: part.profile,
      backup: part.backup,
      conflict: false,
      fromMuted: false,
    };
  });
}
