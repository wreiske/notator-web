/**
 * Music Notation Engraving Engine for Notator SL 3.21 Web
 *
 * Transforms raw `.SON` Track events + NotationSymbols + SignatureChanges
 * into publication-grade engraved measures:
 * - Clef & Grand Staff assignment (Auto / Grand / Treble / Bass / Percussion)
 * - Key signature detection & bar-scoped accidental spelling (♯ / ♭ / ♮)
 * - Measure-boundary splitting with ties across beats & barlines
 * - Canonical rhythm decomposition (whole .. 32nd + dotted + triplets)
 * - Exact rest filling & centered whole-bar rests
 * - Second-interval chord notehead collision offsets
 * - Smart stem direction & slanted beam grouping (compound 6/8, 9/8, 12/8 aware!)
 * - Full `.SON` score symbol layout (Text, Lyrics, Chords, Dynamics, Slurs,
 *   Crescendo/Decrescendo/Endings, Trills, Accents, Repeats, Clefs, Keys)
 */

import type {
  NotationSymbol,
  SignatureChange,
  Track,
  TrackEvent,
} from "@/lib/son-parser/types";

export type StaffMode = "auto" | "grand" | "treble" | "bass" | "drums";
export type ResolvedStaffMode = "grand" | "treble" | "bass" | "drums";
export type StaffId = "treble" | "bass" | "drums";
export type AccidentalKind = "sharp" | "flat" | "natural" | null;
export type NoteDurationType =
  | "whole"
  | "half"
  | "quarter"
  | "eighth"
  | "sixteenth"
  | "thirtysecond";

export interface ScoreOptions {
  staffMode: StaffMode;
  /** Display quantization grid in view ticks (192=1/4, 96=1/8, 64=1/12, 48=1/16, 32=1/24, 24=1/32) */
  displayQuantize: number;
  /** Key signature fifths (-7..+7), or null for auto-detect */
  keyFifths: number | null;
}

export interface RawScoreNote {
  id: string;
  start: number;
  end: number;
  pitch: number;
  velocity: number;
  sourceTrackIndex: number;
}

export interface EngravedNotehead {
  id: string;
  pitch: number;
  velocity: number;
  /** Diatonic step relative to C4 (C4 = 0, E4 = 2 = treble bottom line, F5 = 10 = treble top line) */
  diatonicStep: number;
  /** Position in half-spaces from the staff's bottom line (0 = bottom line, 8 = top line) */
  staffPos: number;
  accidental: AccidentalKind;
  /** +1 if shifted right to avoid 2nd-interval collision */
  chordOffset: 0 | 1;
  /** Drum notehead shape */
  headStyle: "normal" | "x" | "diamond";
  tiedFromPrev: boolean;
  tiedToNext: boolean;
}

export interface EngravedChord {
  kind: "chord";
  tickInMeasure: number;
  absTick: number;
  durationTicks: number;
  durationType: NoteDurationType;
  dotted: boolean;
  triplet: boolean;
  notes: EngravedNotehead[];
  /** Computed x coordinate within the measure (0..measureWidth) */
  x: number;
  stemDir: 1 | -1; // +1 = up, -1 = down
  /** Assigned beam group index within measure, or -1 */
  beamGroupId: number;
}

export interface EngravedRest {
  kind: "rest";
  tickInMeasure: number;
  absTick: number;
  durationTicks: number;
  durationType: NoteDurationType;
  dotted: boolean;
  wholeBar: boolean;
  x: number;
}

export type EngravedItem = EngravedChord | EngravedRest;

export interface EngravedBeamGroup {
  id: number;
  itemIndices: number[];
  stemDir: 1 | -1;
  /** Max beam count (1=8th, 2=16th, 3=32nd) */
  beamCount: number;
  /** Beam line endpoints in staffPos units (0 = bottom line, 8 = top line) */
  startStaffPos: number;
  endStaffPos: number;
}

export interface EngravedSymbol {
  index: number;
  subtype: number;
  kind: string;
  tick: number;
  endTick: number;
  text: string | null;
  value: number;
  measureIndex: number;
  endMeasureIndex: number;
  xInMeasure: number;
  endXInEndMeasure: number;
}

export interface EngravedMeasure {
  index: number;
  barNumber: number;
  startTick: number;
  lengthTicks: number;
  numerator: number;
  denominator: number;
  showTimeSig: boolean;
  showKeySig: boolean;
  keyFifths: number;
  width: number;
  x: number;
  staves: Record<
    StaffId,
    {
      items: EngravedItem[];
      beams: EngravedBeamGroup[];
    }
  >;
  symbols: EngravedSymbol[];
  hasRepeatStart: boolean;
  hasRepeatEnd: boolean;
}

export interface EngravedTrackScore {
  trackName: string;
  trackSlot: number;
  channel: number;
  resolvedMode: ResolvedStaffMode;
  staffIds: StaffId[];
  keyFifths: number;
  measures: EngravedMeasure[];
  totalWidth: number;
  totalTicks: number;
  /** All symbols spanning measures (slurs, hairpins, endings) */
  spanningSymbols: EngravedSymbol[];
}

// ─── Pitch Spelling & Key Signatures ────────────────────────────────────────

// Diatonic letter index (0=C, 1=D, 2=E, 3=F, 4=G, 5=A, 6=B) & accidental for sharp vs flat keys
const SHARP_SPELL: [number, -1 | 0 | 1][] = [
  [0, 0], // C
  [0, 1], // C#
  [1, 0], // D
  [1, 1], // D#
  [2, 0], // E
  [3, 0], // F
  [3, 1], // F#
  [4, 0], // G
  [4, 1], // G#
  [5, 0], // A
  [5, 1], // A#
  [6, 0], // B
];

const FLAT_SPELL: [number, -1 | 0 | 1][] = [
  [0, 0], // C
  [1, -1], // Db
  [1, 0], // D
  [2, -1], // Eb
  [2, 0], // E
  [3, 0], // F
  [4, -1], // Gb
  [4, 0], // G
  [5, -1], // Ab
  [5, 0], // A
  [6, -1], // Bb
  [6, 0], // B
];

// Order of sharps (F C G D A E B) and flats (B E A D G C F) as letter indices 0..6
export const SHARP_LETTERS = [3, 0, 4, 1, 5, 2, 6];
export const FLAT_LETTERS = [6, 2, 5, 1, 4, 0, 3];

// Staff positions (0 = bottom line .. 8 = top line) for key signature accidentals
export const TREBLE_SHARP_POS = [8, 5, 9, 6, 3, 7, 4]; // F5 C5 G5 D5 A4 E5 B4
export const TREBLE_FLAT_POS = [4, 7, 3, 6, 2, 5, 1]; // B4 E5 A4 D5 G4 C5 F4
export const BASS_SHARP_POS = [6, 3, 7, 4, 1, 5, 2]; // F3 C3 G3 D3 A2 E3 B2
export const BASS_FLAT_POS = [2, 5, 1, 4, 0, 3, -1]; // B2 E3 A2 D3 G2 C3 F2

/** Default accidental (-1, 0, +1) for each letter (0=C..6=B) in a given keyFifths (-7..+7). */
function keyLetterAlterations(keyFifths: number): number[] {
  const alt = [0, 0, 0, 0, 0, 0, 0];
  if (keyFifths > 0) {
    for (let i = 0; i < Math.min(7, keyFifths); i++) alt[SHARP_LETTERS[i]] = 1;
  } else if (keyFifths < 0) {
    for (let i = 0; i < Math.min(7, -keyFifths); i++) alt[FLAT_LETTERS[i]] = -1;
  }
  return alt;
}

/** Estimate the cleanest key signature (-5..+5) from pitch classes if none is embedded. */
function estimateKeyFifths(notes: RawScoreNote[]): number {
  if (notes.length < 4) return 0;
  const counts = new Array(12).fill(0);
  for (const n of notes) counts[n.pitch % 12]++;
  const majorTemplate = [0, 2, 4, 5, 7, 9, 11];
  let bestFifths = 0;
  let bestScore = -1;
  // Prefer simpler keys slightly on ties
  for (let fifths = -5; fifths <= 5; fifths++) {
    const tonic = ((fifths * 7) % 12 + 12) % 12;
    let inScale = 0;
    for (const iv of majorTemplate) {
      inScale += counts[(tonic + iv) % 12];
    }
    const score = inScale - Math.abs(fifths) * 0.25;
    if (score > bestScore) {
      bestScore = score;
      bestFifths = fifths;
    }
  }
  return bestFifths;
}

/** Convert diatonicStep (C4 = 0) into staffPos (0 = bottom line, 8 = top line). */
export function diatonicToStaffPos(
  diatonicStep: number,
  staff: StaffId,
): number {
  if (staff === "treble") {
    // Treble bottom line is E4 (diatonicStep = 2)
    return diatonicStep - 2;
  }
  if (staff === "bass") {
    // Bass bottom line is G2 (diatonicStep = -10)
    return diatonicStep + 10;
  }
  return diatonicStep;
}

/** Inverse mapping for interactive score note insertion: staffPos -> MIDI pitch. */
export function staffPosToMidiPitch(
  staffPos: number,
  staff: StaffId,
  keyFifths: number = 0,
): number {
  if (staff === "drums") {
    // Common GM drum kit mapping from staffPos
    const drumMap: Record<number, number> = {
      1: 36, // Kick
      2: 41, // Low Tom
      3: 45, // Mid Tom
      4: 47, // Hi-Mid Tom
      5: 38, // Snare
      6: 50, // High Tom
      7: 48, // Tom
      8: 51, // Ride
      9: 42, // Closed Hi-Hat
      10: 49, // Crash
    };
    const rounded = Math.max(1, Math.min(10, Math.round(staffPos)));
    return drumMap[rounded] ?? 38;
  }
  const diatonic =
    staff === "treble" ? Math.round(staffPos) + 2 : Math.round(staffPos) - 10;
  const octaveOffset = Math.floor(diatonic / 7);
  const letter = ((diatonic % 7) + 7) % 7;
  const letterToSemitone = [0, 2, 4, 5, 7, 9, 11];
  const alt = keyLetterAlterations(keyFifths)[letter];
  const midi = 60 + octaveOffset * 12 + letterToSemitone[letter] + alt;
  return Math.max(21, Math.min(108, midi));
}

/** Map a GM percussion MIDI note to staffPos (0..10) + head style. */
function mapDrumPitch(pitch: number): {
  staffPos: number;
  headStyle: "normal" | "x" | "diamond";
} {
  switch (pitch) {
    case 35:
    case 36:
      return { staffPos: 1, headStyle: "normal" }; // Bass Drum
    case 37:
      return { staffPos: 5, headStyle: "x" }; // Side Stick
    case 38:
    case 40:
      return { staffPos: 5, headStyle: "normal" }; // Snare
    case 39:
      return { staffPos: 5, headStyle: "diamond" }; // Clap
    case 41:
    case 43:
      return { staffPos: 2, headStyle: "normal" }; // Floor Tom
    case 42:
      return { staffPos: 9, headStyle: "x" }; // Closed HH
    case 44:
      return { staffPos: -1, headStyle: "x" }; // Pedal HH
    case 45:
    case 47:
      return { staffPos: 4, headStyle: "normal" }; // Mid Tom
    case 46:
      return { staffPos: 9, headStyle: "diamond" }; // Open HH
    case 48:
    case 50:
      return { staffPos: 6, headStyle: "normal" }; // High Tom
    case 49:
    case 57:
    case 52:
    case 55:
      return { staffPos: 10, headStyle: "x" }; // Crash / Splash
    case 51:
    case 59:
      return { staffPos: 8, headStyle: "x" }; // Ride
    case 53:
      return { staffPos: 8, headStyle: "diamond" }; // Ride Bell
    default: {
      // Spread other percussion cleanly inside 1..9
      const pos = 1 + (Math.abs(pitch - 35) % 8);
      return { staffPos: pos, headStyle: pitch >= 54 ? "x" : "normal" };
    }
  }
}

// ─── Rhythm Decomposition ───────────────────────────────────────────────────

interface RhythmAtom {
  ticks: number;
  type: NoteDurationType;
  dotted: boolean;
  triplet: boolean;
}

const CANONICAL_DURATIONS: RhythmAtom[] = [
  { ticks: 768, type: "whole", dotted: false, triplet: false },
  { ticks: 576, type: "half", dotted: true, triplet: false },
  { ticks: 384, type: "half", dotted: false, triplet: false },
  { ticks: 288, type: "quarter", dotted: true, triplet: false },
  { ticks: 192, type: "quarter", dotted: false, triplet: false },
  { ticks: 144, type: "eighth", dotted: true, triplet: false },
  { ticks: 96, type: "eighth", dotted: false, triplet: false },
  { ticks: 72, type: "sixteenth", dotted: true, triplet: false },
  { ticks: 64, type: "eighth", dotted: false, triplet: true },
  { ticks: 48, type: "sixteenth", dotted: false, triplet: false },
  { ticks: 32, type: "sixteenth", dotted: false, triplet: true },
  { ticks: 24, type: "thirtysecond", dotted: false, triplet: false },
];

const REST_DURATIONS: RhythmAtom[] = CANONICAL_DURATIONS.filter(
  (d) => !d.triplet,
);

/** Pick closest canonical duration <= ticks, or decompose greedily into tied atoms. */
function decomposeDuration(
  ticks: number,
  forRest: boolean,
  maxAtoms: number = 3,
): RhythmAtom[] {
  const table = forRest ? REST_DURATIONS : CANONICAL_DURATIONS;
  const out: RhythmAtom[] = [];
  let rem = Math.max(24, Math.round(ticks));

  while (rem >= 24 && out.length < maxAtoms) {
    // Allow small tolerance (±6 ticks) to snap neatly to dotted/triplet figures
    let picked = table.find((d) => Math.abs(d.ticks - rem) <= 6);
    if (!picked) {
      picked = table.find((d) => d.ticks <= rem) ?? table[table.length - 1];
    }
    out.push(picked);
    rem -= picked.ticks;
  }

  if (out.length === 0) {
    out.push({
      ticks: 24,
      type: "thirtysecond",
      dotted: false,
      triplet: false,
    });
  }
  return out;
}

export function beamLevelForDuration(type: NoteDurationType): number {
  switch (type) {
    case "eighth":
      return 1;
    case "sixteenth":
      return 2;
    case "thirtysecond":
      return 3;
    default:
      return 0;
  }
}

// ─── Note Pairing ───────────────────────────────────────────────────────────

export function extractRawNotes(
  track: Track,
  sourceTrackIndex: number,
): RawScoreNote[] {
  const events: TrackEvent[] =
    track.played && track.played.length > 0 ? track.played : track.events;
  const open = new Map<number, { start: number; velocity: number }[]>();
  const out: RawScoreNote[] = [];
  let seq = 0;

  for (const ev of events) {
    if (ev.type === "note_on" && ev.velocity > 0) {
      const list = open.get(ev.note) ?? [];
      list.push({ start: ev.tick, velocity: ev.velocity });
      open.set(ev.note, list);
    } else if (
      ev.type === "note_off" ||
      (ev.type === "note_on" && ev.velocity === 0)
    ) {
      const list = open.get(ev.note);
      const started = list?.shift();
      if (started) {
        out.push({
          id: `${sourceTrackIndex}-${seq++}`,
          start: started.start,
          end: Math.max(started.start + 24, ev.tick),
          pitch: ev.note,
          velocity: started.velocity,
          sourceTrackIndex,
        });
      }
    }
  }

  // Close any dangling notes cleanly
  for (const [pitch, list] of open) {
    for (const started of list) {
      out.push({
        id: `${sourceTrackIndex}-${seq++}`,
        start: started.start,
        end: started.start + 192,
        pitch,
        velocity: started.velocity,
        sourceTrackIndex,
      });
    }
  }

  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

// ─── Staff Resolution ───────────────────────────────────────────────────────

function resolveStaffMode(
  mode: StaffMode,
  track: Track,
  notes: RawScoreNote[],
): ResolvedStaffMode {
  if (mode !== "auto") return mode;
  if (track.channel === 9) return "drums";
  if (notes.length === 0) return "treble";

  let low = 127;
  let high = 0;
  let sum = 0;
  let belowC4 = 0;
  let aboveE4 = 0;
  for (const n of notes) {
    if (n.pitch < low) low = n.pitch;
    if (n.pitch > high) high = n.pitch;
    sum += n.pitch;
    if (n.pitch < 60) belowC4++;
    if (n.pitch >= 64) aboveE4++;
  }
  const avg = sum / notes.length;
  // Grand staff if notes clearly span across Middle C into both treble and bass registers
  if (high - low >= 16 && belowC4 >= 2 && aboveE4 >= 2) return "grand";
  if (avg < 58 && high < 67) return "bass";
  return "treble";
}

// ─── Measure Timeline Builder ───────────────────────────────────────────────

interface MeasureSpan {
  index: number;
  barNumber: number;
  startTick: number;
  lengthTicks: number;
  numerator: number;
  denominator: number;
  showTimeSig: boolean;
}

function buildMeasureSpans(
  signatures: SignatureChange[] | undefined,
  totalTicks: number,
  fallbackTicksPerMeasure: number,
): MeasureSpan[] {
  const sigs: SignatureChange[] =
    signatures && signatures.length > 0
      ? [...signatures].sort((a, b) => a.tick - b.tick)
      : [
          {
            tick: 0,
            bar: 0,
            numerator: Math.max(1, Math.round(fallbackTicksPerMeasure / 192)),
            denominator: 4,
            barTicks: fallbackTicksPerMeasure || 768,
          },
        ];

  const minTotal = Math.max(totalTicks, sigs[0].barTicks * 4);
  const out: MeasureSpan[] = [];
  let tick = 0;
  let barIdx = 0;
  let sigIdx = 0;
  let prevNum = -1;
  let prevDen = -1;

  while (tick < minTotal && out.length < 512) {
    while (sigIdx + 1 < sigs.length && sigs[sigIdx + 1].tick <= tick) {
      sigIdx++;
    }
    const sig = sigs[sigIdx];
    const barTicks = Math.max(192, sig.barTicks || 768);
    const nextSigTick =
      sigIdx + 1 < sigs.length ? sigs[sigIdx + 1].tick : Infinity;
    const len =
      nextSigTick > tick && nextSigTick < tick + barTicks
        ? nextSigTick - tick
        : barTicks;

    const showTimeSig =
      out.length === 0 || sig.numerator !== prevNum || sig.denominator !== prevDen;
    prevNum = sig.numerator;
    prevDen = sig.denominator;

    out.push({
      index: barIdx,
      barNumber: barIdx + 1,
      startTick: tick,
      lengthTicks: len,
      numerator: sig.numerator,
      denominator: sig.denominator,
      showTimeSig,
    });
    tick += len;
    barIdx++;
  }

  return out;
}

// ─── Main Engraving Entry Point ─────────────────────────────────────────────

export function engraveTrack(
  track: Track,
  signatures: SignatureChange[] | undefined,
  totalTicks: number,
  fallbackTicksPerMeasure: number,
  options: ScoreOptions,
): EngravedTrackScore {
  const rawNotes = extractRawNotes(track, track.trackIndex);
  const grid = Math.max(24, options.displayQuantize || 48);

  // Quantize note starts/ends to display grid
  const quantized: RawScoreNote[] = rawNotes.map((n) => {
    const qStart = Math.max(0, Math.round(n.start / grid) * grid);
    const rawLen = Math.max(grid, n.end - n.start);
    const qLen = Math.max(grid, Math.round(rawLen / grid) * grid);
    return {
      ...n,
      start: qStart,
      end: qStart + qLen,
    };
  });

  const lastNoteEnd = quantized.reduce((m, n) => Math.max(m, n.end), 0);
  const effectiveTotalTicks = Math.max(totalTicks, lastNoteEnd);

  const resolvedMode = resolveStaffMode(options.staffMode, track, quantized);
  const staffIds: StaffId[] =
    resolvedMode === "grand"
      ? ["treble", "bass"]
      : resolvedMode === "drums"
        ? ["drums"]
        : [resolvedMode];

  // Key signature: explicit override -> embedded Key Change symbol -> auto-detect
  let keyFifths = 0;
  if (resolvedMode !== "drums") {
    if (options.keyFifths !== null) {
      keyFifths = Math.max(-7, Math.min(7, options.keyFifths));
    } else {
      const keySym = track.symbols.find(
        (s) => s.subtype === 82 || s.subtype === 83,
      );
      if (keySym) {
        // Signed byte -7..+7
        const v = keySym.value > 127 ? keySym.value - 256 : keySym.value;
        keyFifths = Math.max(-7, Math.min(7, v));
      } else {
        keyFifths = estimateKeyFifths(quantized);
      }
    }
  }

  const keyAlts = keyLetterAlterations(keyFifths);
  const spellTable = keyFifths < 0 ? FLAT_SPELL : SHARP_SPELL;

  const spans = buildMeasureSpans(
    signatures,
    effectiveTotalTicks,
    fallbackTicksPerMeasure,
  );

  // Slice quantized notes across measure boundaries
  interface MeasureNoteSlice {
    id: string;
    pitch: number;
    velocity: number;
    startInBar: number;
    endInBar: number;
    absStart: number;
    tiedFromPrev: boolean;
    tiedToNext: boolean;
    staff: StaffId;
  }

  const slicesByMeasure: MeasureNoteSlice[][] = spans.map(() => []);
  for (const note of quantized) {
    const staff: StaffId =
      resolvedMode === "grand"
        ? note.pitch >= 60
          ? "treble"
          : "bass"
        : resolvedMode === "drums"
          ? "drums"
          : resolvedMode;

    for (let m = 0; m < spans.length; m++) {
      const sp = spans[m];
      const barEnd = sp.startTick + sp.lengthTicks;
      if (note.end <= sp.startTick) break;
      if (note.start >= barEnd) continue;

      const segStart = Math.max(note.start, sp.startTick);
      const segEnd = Math.min(note.end, barEnd);
      if (segEnd <= segStart) continue;

      slicesByMeasure[m].push({
        id: `${note.id}-m${m}`,
        pitch: note.pitch,
        velocity: note.velocity,
        startInBar: segStart - sp.startTick,
        endInBar: segEnd - sp.startTick,
        absStart: segStart,
        tiedFromPrev: note.start < sp.startTick,
        tiedToNext: note.end > barEnd,
        staff,
      });
    }
  }

  const measures: EngravedMeasure[] = [];
  let cursorX = 0;

  for (let m = 0; m < spans.length; m++) {
    const sp = spans[m];
    const barSlices = slicesByMeasure[m];
    const showKeySig = m === 0 && keyFifths !== 0;

    // Header padding inside measure for clef / key sig / time sig
    const headerPad =
      (m === 0 ? 44 : 12) +
      (showKeySig ? Math.abs(keyFifths) * 9 + 10 : 0) +
      (sp.showTimeSig ? 24 : 0);

    // Measure width scales cleanly with rhythmic density & bar length
    const uniqueOnsets = new Set(barSlices.map((s) => s.startInBar)).size;
    const minContentW = Math.max(
      115,
      Math.round((sp.lengthTicks / 768) * 165),
      uniqueOnsets * 30 + 24,
    );
    const width = headerPad + minContentW + 14;
    const contentStartX = headerPad + 10;
    const contentW = Math.max(60, width - contentStartX - 14);
    let maxMeasureWidth = width;

    const staves: Record<
      StaffId,
      { items: EngravedItem[]; beams: EngravedBeamGroup[] }
    > = {
      treble: { items: [], beams: [] },
      bass: { items: [], beams: [] },
      drums: { items: [], beams: [] },
    };

    for (const staff of staffIds) {
      const staffSlices = barSlices
        .filter((s) => s.staff === staff)
        .sort((a, b) => a.startInBar - b.startInBar || a.pitch - b.pitch);

      // Bar-scoped accidental memory per diatonic step (C4 = 0)
      const activeAccidental = new Map<number, number>();
      const items: EngravedItem[] = [];

      if (staffSlices.length === 0) {
        // Whole-bar centered rest
        items.push({
          kind: "rest",
          tickInMeasure: 0,
          absTick: sp.startTick,
          durationTicks: sp.lengthTicks,
          durationType: "whole",
          dotted: false,
          wholeBar: true,
          x: contentStartX + contentW * 0.5,
        });
      } else {
        // Group slices by startInBar into chords
        const onsetMap = new Map<number, MeasureNoteSlice[]>();
        for (const sl of staffSlices) {
          const list = onsetMap.get(sl.startInBar) ?? [];
          list.push(sl);
          onsetMap.set(sl.startInBar, list);
        }
        const onsets = [...onsetMap.keys()].sort((a, b) => a - b);

        let curTick = 0;

        for (let oi = 0; oi < onsets.length; oi++) {
          const onset = onsets[oi];
          const nextOnset =
            oi + 1 < onsets.length ? onsets[oi + 1] : sp.lengthTicks;

          // Fill leading/intermediate gap with rests
          if (onset > curTick) {
            let rTick = curTick;
            for (const atom of decomposeDuration(onset - curTick, true, 4)) {
              items.push({
                kind: "rest",
                tickInMeasure: rTick,
                absTick: sp.startTick + rTick,
                durationTicks: atom.ticks,
                durationType: atom.type,
                dotted: atom.dotted,
                wholeBar: false,
                x: contentStartX + (rTick / sp.lengthTicks) * contentW,
              });
              rTick += atom.ticks;
            }
          }

          const chordSlices = onsetMap.get(onset)!;
          // Visual chord duration capped cleanly at next onset (for crisp single-voice engraving)
          const rawChordEnd = Math.max(...chordSlices.map((s) => s.endInBar));
          const cappedDur = Math.max(
            24,
            Math.min(rawChordEnd, nextOnset) - onset,
          );
          const atoms = decomposeDuration(cappedDur, false, 3);

          let atomTick = onset;
          for (let ai = 0; ai < atoms.length; ai++) {
            const atom = atoms[ai];
            const isFirst = ai === 0;
            const isLast = ai === atoms.length - 1;

            // Build noteheads for this chord atom
            const heads: EngravedNotehead[] = [];
            for (const sl of chordSlices) {
              if (staff === "drums") {
                const dm = mapDrumPitch(sl.pitch);
                heads.push({
                  id: `${sl.id}-a${ai}`,
                  pitch: sl.pitch,
                  velocity: sl.velocity,
                  diatonicStep: dm.staffPos,
                  staffPos: dm.staffPos,
                  accidental: null,
                  chordOffset: 0,
                  headStyle: dm.headStyle,
                  tiedFromPrev: isFirst ? sl.tiedFromPrev : true,
                  tiedToNext: isLast ? sl.tiedToNext : true,
                });
              } else {
                const pc = ((sl.pitch % 12) + 12) % 12;
                const octave = Math.floor(sl.pitch / 12) - 1; // MIDI 60 = C4
                const [letter, alter] = spellTable[pc];
                const diatonicStep = (octave - 4) * 7 + letter;
                const staffPos = diatonicToStaffPos(diatonicStep, staff);

                // Bar-scoped accidental calculation (suppress on continuation of tied note)
                let accidental: AccidentalKind = null;
                const prevAlt = activeAccidental.has(diatonicStep)
                  ? activeAccidental.get(diatonicStep)!
                  : keyAlts[letter];
                if (isFirst && !sl.tiedFromPrev && alter !== prevAlt) {
                  accidental =
                    alter === 1 ? "sharp" : alter === -1 ? "flat" : "natural";
                  activeAccidental.set(diatonicStep, alter);
                }

                heads.push({
                  id: `${sl.id}-a${ai}`,
                  pitch: sl.pitch,
                  velocity: sl.velocity,
                  diatonicStep,
                  staffPos,
                  accidental,
                  chordOffset: 0,
                  headStyle: "normal",
                  tiedFromPrev: isFirst ? sl.tiedFromPrev : true,
                  tiedToNext: isLast ? sl.tiedToNext : true,
                });
              }
            }

            // Sort noteheads low -> high and deduplicate identical pitches
            heads.sort((a, b) => a.staffPos - b.staffPos);
            const deduped: EngravedNotehead[] = [];
            for (const h of heads) {
              if (
                deduped.length === 0 ||
                deduped[deduped.length - 1].pitch !== h.pitch
              ) {
                deduped.push(h);
              }
            }

            // 2nd-interval collision avoidance (adjacent staffPos -> offset upper head)
            for (let hi = 1; hi < deduped.length; hi++) {
              if (
                deduped[hi].staffPos - deduped[hi - 1].staffPos <= 1 &&
                deduped[hi - 1].chordOffset === 0
              ) {
                deduped[hi].chordOffset = 1;
              }
            }

            const avgPos =
              deduped.reduce((s, h) => s + h.staffPos, 0) /
              Math.max(1, deduped.length);
            const stemDir: 1 | -1 =
              staff === "drums" ? 1 : avgPos < 4 ? 1 : -1;

            items.push({
              kind: "chord",
              tickInMeasure: atomTick,
              absTick: sp.startTick + atomTick,
              durationTicks: atom.ticks,
              durationType: atom.type,
              dotted: atom.dotted,
              triplet: atom.triplet,
              notes: deduped,
              x: contentStartX + (atomTick / sp.lengthTicks) * contentW,
              stemDir,
              beamGroupId: -1,
            });
            atomTick += atom.ticks;
          }

          curTick = Math.max(curTick, atomTick);
        }

        // Trailing rest to fill the bar
        if (curTick < sp.lengthTicks - 12) {
          let rTick = curTick;
          for (const atom of decomposeDuration(
            sp.lengthTicks - curTick,
            true,
            4,
          )) {
            items.push({
              kind: "rest",
              tickInMeasure: rTick,
              absTick: sp.startTick + rTick,
              durationTicks: atom.ticks,
              durationType: atom.type,
              dotted: atom.dotted,
              wholeBar: false,
              x: contentStartX + (rTick / sp.lengthTicks) * contentW,
            });
            rTick += atom.ticks;
          }
        }
      }

      // Optical spacing pass: prevent dense 16th/32nd notes & accidentals from colliding
      let rightMostX = contentStartX + contentW;
      for (let i = 1; i < items.length; i++) {
        const prev = items[i - 1];
        const curr = items[i];
        const currHasAcc =
          curr.kind === "chord" &&
          curr.notes.some((n) => n.accidental !== null);
        const prevHasDot = prev.dotted;
        const minGap = (currHasAcc ? 34 : 24) + (prevHasDot ? 6 : 0);
        if (curr.x - prev.x < minGap) {
          curr.x = prev.x + minGap;
        }
        if (curr.x + 18 > rightMostX) {
          rightMostX = curr.x + 18;
        }
      }

      // Compute beat-aware slanted beam groups (supports compound 6/8, 9/8, 12/8!)
      const isCompound = sp.denominator === 8 && sp.numerator % 3 === 0;
      const beamSpanTicks = isCompound ? 288 : 192; // dotted quarter (3×8th) vs quarter (2×8th)
      const beams = computeBeamGroups(items, beamSpanTicks, staff);
      staves[staff] = { items, beams };
      if (rightMostX + 12 > maxMeasureWidth) {
        maxMeasureWidth = Math.ceil(rightMostX + 12);
      }
    }

    const finalWidth = maxMeasureWidth;
    measures.push({
      index: m,
      barNumber: sp.barNumber,
      startTick: sp.startTick,
      lengthTicks: sp.lengthTicks,
      numerator: sp.numerator,
      denominator: sp.denominator,
      showTimeSig: sp.showTimeSig,
      showKeySig,
      keyFifths,
      width: finalWidth,
      x: cursorX,
      staves,
      symbols: [],
      hasRepeatStart: false,
      hasRepeatEnd: false,
    });
    cursorX += finalWidth;
  }

  // Map `.SON` score symbols onto engraved measures
  const spanningSymbols: EngravedSymbol[] = [];
  for (const sym of track.symbols) {
    const mapped = mapSymbolToMeasures(sym, measures);
    if (!mapped) continue;
    const m = measures[mapped.measureIndex];
    if (sym.subtype === 56) {
      // Repeat barline
      if (sym.value === 0 || (sym.value & 1) === 0) m.hasRepeatStart = true;
      else m.hasRepeatEnd = true;
    }
    m.symbols.push(mapped);
    if (sym.subtype === 64 || sym.subtype === 65 || sym.subtype === 66) {
      spanningSymbols.push(mapped);
    }
  }

  return {
    trackName: track.name || `Track ${track.trackIndex + 1}`,
    trackSlot: track.trackIndex,
    channel: track.channel,
    resolvedMode,
    staffIds,
    keyFifths,
    measures,
    totalWidth: cursorX,
    totalTicks: effectiveTotalTicks,
    spanningSymbols,
  };
}

/** Group consecutive beamable chords within each beat into slanted beam groups. */
function computeBeamGroups(
  items: EngravedItem[],
  beamSpanTicks: number,
  staff: StaffId,
): EngravedBeamGroup[] {
  const groups: EngravedBeamGroup[] = [];
  let current: number[] = [];
  let currentBeat = -1;

  const flush = () => {
    if (current.length < 2) {
      current = [];
      return;
    }
    const id = groups.length;
    const chords = current.map((idx) => items[idx] as EngravedChord);
    const allPos = chords.flatMap((c) => c.notes.map((n) => n.staffPos));
    const avg = allPos.reduce((a, b) => a + b, 0) / Math.max(1, allPos.length);
    const stemDir: 1 | -1 = staff === "drums" ? 1 : avg < 4 ? 1 : -1;

    let maxBeam = 1;
    for (const c of chords) {
      c.stemDir = stemDir;
      c.beamGroupId = id;
      maxBeam = Math.max(maxBeam, beamLevelForDuration(c.durationType));
    }

    // Beam endpoints: anchor to first & last chord extremes, cap slope to ±3 half-spaces
    const first = chords[0];
    const last = chords[chords.length - 1];
    const firstAnchor =
      stemDir === 1
        ? first.notes[first.notes.length - 1].staffPos + 6.5
        : first.notes[0].staffPos - 6.5;
    const lastAnchor =
      stemDir === 1
        ? last.notes[last.notes.length - 1].staffPos + 6.5
        : last.notes[0].staffPos - 6.5;

    const rawSlope = lastAnchor - firstAnchor;
    const clampedSlope = Math.max(-2.5, Math.min(2.5, rawSlope * 0.55));
    const mid = (firstAnchor + lastAnchor) / 2;
    let startPos = mid - clampedSlope / 2;
    let endPos = mid + clampedSlope / 2;

    // Ensure every chord in the group has minimum clearance of 5 half-spaces to the beam
    const dx = Math.max(1, last.x - first.x);
    for (const c of chords) {
      const t = (c.x - first.x) / dx;
      const beamHere = startPos + (endPos - startPos) * t;
      if (stemDir === 1) {
        const needed = c.notes[c.notes.length - 1].staffPos + 5.2;
        if (beamHere < needed) {
          const lift = needed - beamHere;
          startPos += lift;
          endPos += lift;
        }
      } else {
        const needed = c.notes[0].staffPos - 5.2;
        if (beamHere > needed) {
          const drop = beamHere - needed;
          startPos -= drop;
          endPos -= drop;
        }
      }
    }

    groups.push({
      id,
      itemIndices: [...current],
      stemDir,
      beamCount: maxBeam,
      startStaffPos: startPos,
      endStaffPos: endPos,
    });
    current = [];
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "chord" && beamLevelForDuration(it.durationType) > 0) {
      const beat = Math.floor(it.tickInMeasure / beamSpanTicks);
      if (current.length > 0 && beat !== currentBeat) {
        flush();
      }
      current.push(i);
      currentBeat = beat;
    } else {
      flush();
      currentBeat = -1;
    }
  }
  flush();

  return groups;
}

function mapSymbolToMeasures(
  sym: NotationSymbol,
  measures: EngravedMeasure[],
): EngravedSymbol | null {
  if (measures.length === 0) return null;

  const locate = (tick: number) => {
    let mIdx = measures.length - 1;
    for (let i = 0; i < measures.length; i++) {
      const m = measures[i];
      if (tick >= m.startTick && tick < m.startTick + m.lengthTicks) {
        mIdx = i;
        break;
      }
      if (tick < m.startTick) {
        mIdx = Math.max(0, i - 1);
        break;
      }
    }
    const m = measures[mIdx];
    const rel = Math.max(0, Math.min(m.lengthTicks, tick - m.startTick));
    const pad = mIdx === 0 ? 52 : 18;
    const xIn = pad + (rel / Math.max(1, m.lengthTicks)) * (m.width - pad - 12);
    return { mIdx, xIn };
  };

  const start = locate(sym.tick);
  const endTick = sym.tick + Math.max(48, sym.lengthTicks || 192);
  const end = locate(endTick);

  return {
    index: sym.index,
    subtype: sym.subtype,
    kind: sym.kind,
    tick: sym.tick,
    endTick,
    text: sym.text,
    value: sym.value,
    measureIndex: start.mIdx,
    endMeasureIndex: end.mIdx,
    xInMeasure: start.xIn,
    endXInEndMeasure: end.xIn,
  };
}

/** Find global X coordinate for a playback tick inside an EngravedTrackScore. */
export function tickToScoreX(
  score: EngravedTrackScore,
  tick: number,
): number {
  if (score.measures.length === 0) return 0;
  for (const m of score.measures) {
    if (tick >= m.startTick && tick <= m.startTick + m.lengthTicks) {
      const pad = m.index === 0 ? 54 : 18;
      const frac = (tick - m.startTick) / Math.max(1, m.lengthTicks);
      return m.x + pad + frac * (m.width - pad - 14);
    }
  }
  if (tick <= 0) return score.measures[0].x + 54;
  return score.totalWidth;
}

/** Find playback tick for a clicked X coordinate inside an EngravedTrackScore. */
export function scoreXToTick(
  score: EngravedTrackScore,
  x: number,
): number {
  for (const m of score.measures) {
    if (x >= m.x && x <= m.x + m.width) {
      const pad = m.index === 0 ? 54 : 18;
      const frac = Math.max(
        0,
        Math.min(1, (x - m.x - pad) / Math.max(1, m.width - pad - 14)),
      );
      return Math.round(m.startTick + frac * m.lengthTicks);
    }
  }
  return 0;
}
