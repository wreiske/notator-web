import { GM_INSTRUMENTS } from "./gm-instruments";

// SC-55 Owner's Manual pp. 68–71. PC in this file is the wire value (0..127).
// Names identify the source. GM program / key choices are listening proxies,
// never substitutions in the original sequence or MIDI sent to hardware.
type Tone = { name: string; gm: number };
const variations = new Map<number, Tone>();
function groups(
  program: number,
  bank: number,
  names: string[],
  tones?: number[],
) {
  names.forEach((name, i) =>
    variations.set((bank + i) * 128 + program, {
      name,
      gm: tones?.[i] ?? program,
    }),
  );
}
const v8: Record<number, string> = {
  4: "Wide electric piano 1",
  5: "Wide electric piano 2",
  6: "Coupled harpsichord",
  14: "Church bells",
  16: "Detuned organ 1",
  17: "Detuned organ 2",
  19: "Pipe organ 2",
  21: "Italian accordion",
  24: "Ukulele",
  25: "12-string guitar",
  26: "Hawaiian guitar",
  27: "Chorus guitar",
  28: "Funk guitar",
  30: "Feedback guitar",
  31: "Guitar feedback",
  38: "Synth bass 3",
  39: "Synth bass 4",
  48: "Orchestra",
  50: "Synth strings 3",
  61: "Brass section 2",
  62: "Synth brass 3",
  63: "Synth brass 4",
  107: "Taisho koto",
  115: "Castanets",
  116: "Orchestral bass drum",
  117: "Melodic tom 2",
  118: "808 tom",
};
for (const [pc, name] of Object.entries(v8)) groups(+pc, 8, [name]);
groups(25, 16, ["Mandolin"], [25]);
groups(120, 1, ["Fret cut", "Bass string slap"], [120, 36]);
groups(
  122,
  1,
  ["Rainfall", "Thunder", "Wind", "Stream", "Bubbles"],
  [122, 127, 122, 122, 122],
);
groups(123, 1, ["Barking", "Gallop"], [123, 115]);
groups(
  124,
  1,
  ["Telephone 2", "Creak", "Door", "Scratch", "Wind chimes"],
  [124, 120, 115, 120, 98],
);
groups(
  125,
  1,
  [
    "Engine",
    "Braking",
    "Drive-by",
    "Crash",
    "Siren",
    "Train",
    "Jet",
    "Spaceship",
    "Noise burst",
  ],
  [125, 125, 125, 127, 103, 125, 125, 103, 127],
);
groups(
  126,
  1,
  ["Laughter", "Scream", "Punch", "Heartbeat", "Footstep"],
  [126, 121, 116, 116, 115],
);
groups(127, 1, ["Rapid burst", "Laser", "Explosion"], [127, 103, 127]);

// Bank 127 has a completely different instrument order. Pick a close GM
// family per source slot, including the percussion slots near the end.
const mt32 = [
  0, 1, 2, 4, 4, 5, 5, 3, 16, 17, 18, 18, 19, 19, 19, 21, 6, 6, 6, 7, 7, 7, 8,
  8, 62, 63, 62, 63, 38, 39, 38, 39, 88, 89, 52, 98, 97, 99, 14, 54, 98, 96, 68,
  102, 81, 85, 14, 80, 48, 48, 49, 45, 40, 40, 42, 42, 43, 46, 46, 24, 25, 27,
  28, 104, 32, 32, 33, 34, 36, 37, 35, 35, 73, 73, 72, 72, 74, 75, 65, 66, 67,
  64, 71, 71, 68, 69, 70, 22, 56, 56, 57, 57, 60, 60, 58, 61, 61, 11, 11, 98,
  14, 9, 14, 13, 12, 107, 111, 77, 78, 78, 76, 121, 47, 117, 116, 118, 118, 116,
  115, 119, 115, 112, 55, 124, 123, 100, 98, 101,
];
export function gsTone(bank: number, program: number): Tone | undefined {
  if (program < 0 || program > 127) return;
  if (!bank) return { name: GM_INSTRUMENTS[program], gm: program };
  if (bank === 127) {
    const gm = mt32[program];
    return {
      name: "MT-32 " + (program + 1) + " · ≈ " + GM_INSTRUMENTS[gm],
      gm,
    };
  }
  return variations.get(128 * bank + program);
}

// gm selects a percussion sample. sampleProgram selects a pitched program
// at a fixed key, also played as a one-shot (e.g. an effect or timpani).
type Pad = {
  label: string;
  gm?: number;
  sampleProgram?: number;
  sampleKey?: number;
  group?: number;
};
const drum = (label: string, gm: number, group = 0): Pad => ({
  label,
  gm,
  group,
});
const effect = (label: string, sampleProgram: number, sampleKey = 60): Pad => ({
  label,
  sampleProgram,
  sampleKey,
});
const names = [
  "Acoustic kick",
  "Kick",
  "Rim",
  "Snare",
  "Clap",
  "Electric snare",
  "Low floor tom",
  "Closed hat",
  "High floor tom",
  "Pedal hat",
  "Low tom",
  "Open hat",
  "Low mid tom",
  "High mid tom",
  "Crash 1",
  "High tom",
  "Ride 1",
  "China",
  "Ride bell",
  "Tambourine",
  "Splash",
  "Cowbell",
  "Crash 2",
  "Vibraslap",
  "Ride 2",
  "High bongo",
  "Low bongo",
  "Muted conga",
  "Open conga",
  "Bass conga",
  "Treble timbale",
  "Bass timbale",
  "High agogo",
  "Low agogo",
  "Cabasa",
  "Maracas",
  "Short whistle",
  "Long whistle",
  "Short guiro",
  "Long guiro",
  "Claves",
  "High woodblock",
  "Low woodblock",
  "Muted cuica",
  "Open cuica",
  "Muted triangle",
  "Open triangle",
];
const other: Record<number, Pad> = {
  27: drum("High Q", 76),
  28: drum("Slap", 39),
  29: drum("Scratch forward", 73),
  30: drum("Scratch back", 74),
  31: drum("Sticks", 37),
  32: drum("Square pulse", 76),
  33: drum("Beat click", 75),
  34: drum("Beat bell", 53),
  82: drum("Shaker", 70),
  83: drum("Sleigh bells", 54),
  84: effect("Bell tree", 98, 79),
  85: drum("Castanets", 75),
  86: drum("Damped surdo", 41, 6),
  87: drum("Open surdo", 43, 6),
};
const sfx: Record<number, Pad> = {
  47: effect("String slide", 120),
  48: effect("Fret cut ↓", 120, 52),
  49: effect("Fret cut ↑", 120, 67),
  50: effect("Bass slap", 36, 42),
  51: effect("Key noise", 121),
  52: effect("Laughter", 126, 69),
  53: effect("Scream", 121, 81),
  54: drum("Punch", 41),
  55: drum("Heartbeat", 35),
  56: drum("Left foot", 77),
  57: drum("Right foot", 76),
  58: effect("Crowd", 126),
  59: effect("Door creak", 120, 40),
  60: drum("Door", 41),
  61: drum("Scratch", 73),
  62: effect("Wind chimes", 98, 81),
  63: effect("Engine", 125, 42),
  64: effect("Braking", 125, 72),
  65: effect("Drive-by", 125, 55),
  66: effect("Crash", 127),
  67: effect("Siren", 103, 74),
  68: effect("Train", 125, 37),
  69: effect("Jet", 125, 67),
  70: effect("Helicopter", 125),
  71: effect("Spaceship", 103, 49),
  72: effect("Shot", 127),
  73: effect("Rapid burst", 127, 69),
  74: effect("Laser", 103, 79),
  75: effect("Explosion", 127, 39),
  76: effect("Barking", 123, 32),
  77: drum("Gallop", 77),
  78: effect("Bird calls", 123),
  79: effect("Rainfall", 122, 74),
  80: effect("Thunder", 127, 33),
  81: effect("Wind", 122, 55),
  82: effect("Surf", 122),
  83: effect("Stream", 122, 69),
  84: effect("Bubbles", 122, 80),
};
const exclusive: Record<number, number> = {
  42: 1,
  44: 1,
  46: 1,
  71: 2,
  72: 2,
  73: 3,
  74: 3,
  78: 4,
  79: 4,
  80: 5,
  81: 5,
};
const standard: Record<number, Pad> = { ...other };
names.forEach(
  (name, i) => (standard[35 + i] = drum(name, 35 + i, exclusive[35 + i])),
);

const orchestra: Record<number, Pad> = {
  27: standard[42],
  28: standard[44],
  29: standard[46],
  30: standard[51],
  39: standard[85],
  88: effect("Crowd", 126),
};
for (let key = 41; key <= 53; key++)
  orchestra[key] = effect("Timpani", 47, key);

export function gsPad(
  program: number,
  key: number,
  name = "",
): Pad | undefined {
  if (program === 56 || /^SFX\b/i.test(name))
    return key >= 39 && key <= 46 ? other[key - 12] : sfx[key];
  if (program === 127) {
    // CM-64 / 32L kit, with effects starting at 76.
    if (key >= 76) return sfx[key - 24];
    if (key === 44) return standard[42];
    if (
      key < 35 ||
      [52, 53, 55, 56, 58, 59, 62, 65, 66, 67, 68, 71, 72].includes(key)
    )
      return;
  }
  if (program === 48 && orchestra[key]) return orchestra[key];
  if (program === 24 && key === 52) return effect("Reversed cymbal", 119);
  if (program === 40 && [38, 39, 40].includes(key))
    return drum("Brush", key === 38 ? 37 : key === 39 ? 69 : 38);
  if (program === 16 && (key === 36 || key === 38))
    return drum(key === 36 ? "Power kick" : "Gated snare", key);
  return standard[key];
}
