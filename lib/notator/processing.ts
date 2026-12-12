import type {
  BatchEdit,
  BatchPreview,
  NoteAttrParams,
  ProcessDataParams,
  SongData,
  Track,
} from "@/lib/son-parser/types";
import { FIRST_TICK, LAST_TICK } from "./event-list";
import { pianoRollTarget } from "./piano-roll";
import { midiNoteName } from "./format";

export type ProcessTab = BatchEdit["kind"];
export type ProcessTarget = {
  pattern: number;
  track: number;
  initialTab: ProcessTab;
  left: number;
  right: number;
  ppq: number;
  fromLocators: boolean;
  quickGrid?: number;
};

// Pin the source once. The compact track index, selected track and arrange
// chain can all change between opening the dialog and pressing Apply.
export function processTarget(
  song: SongData,
  track: Track,
  row: number,
  left: number,
  right: number,
  initialTab: ProcessTab,
): ProcessTarget | null {
  if (track.recovered) return null;
  const target = pianoRollTarget(song, track, row);
  if (!target) return null;
  const scale = song.fileTickScale || 1;
  const exact = (tick: number) =>
    Math.round((tick - target.base + target.offset) * scale);
  const start = Math.max(FIRST_TICK, exact(left));
  const end = Math.min(LAST_TICK + 1, exact(right));
  const fromLocators = start < end;
  return {
    pattern: target.filePattern,
    track: target.fileTrack,
    initialTab,
    ppq: scale * 192,
    left: fromLocators ? start : 0,
    right: fromLocators
      ? end
      : Math.min(LAST_TICK + 1, Math.max(1, Math.round(target.length * scale))),
    fromLocators,
  };
}

export function initialData(t: ProcessTarget): Required<ProcessDataParams> {
  return {
    channel: 1,
    quantizeIdx: t.quickGrid ?? 4,
    quantizeMode: "musicalII",
    transpose: 0,
    velocityOff: 0,
    compress: 0,
    keyLowest: 0,
    keyHighest: 127,
    delay: 0,
    rangeStart: t.left,
    rangeEnd: t.right,
    crescStart: 64,
    crescEnd: 115,
    groove: -1,
    enChannel: false,
    enQuantize: t.quickGrid != null,
    enTranspose: false,
    enVelocity: false,
    enCompress: false,
    enKeyRange: false,
    enDelay: false,
    enRange: false,
    enCrescendo: false,
    enSubtickReset: false,
    enGroove: false,
  };
}

export function initialAttrs(t: ProcessTarget): Required<NoteAttrParams> {
  return {
    channelEqual: null,
    pitchMode: "all",
    pitchLo: 60,
    pitchHi: 127,
    pitchAnyOctave: false,
    velocityMode: "all",
    velocityLo: 1,
    velocityHi: 127,
    positionMode: "all",
    positionStart: t.left,
    positionEnd: t.right,
    lengthMode: "all",
    lengthLo: 0,
    lengthHi: t.ppq,
    attr1Enharmonic: null,
    attr2Flag: null,
    attr3Mode: null,
    attr4Offset: null,
    attr5Flag: null,
    attr6Dir: null,
    attr7Stem: null,
    attr8Glyph: null,
    attr9Glyph: null,
    attr10Glyph: null,
  };
}

export function loadHeader(
  t: ProcessTarget,
  review: BatchPreview,
): Required<ProcessDataParams> {
  const h = review.header;
  return {
    ...initialData(t),
    channel: h.channel,
    enChannel: review.channelActive,
    quantizeIdx: h.quantizeIdx,
    enQuantize: h.quantizeIdx < 10,
    transpose: h.transpose,
    enTranspose: h.transpose !== 0,
    velocityOff: h.velocityOff,
    enVelocity: h.velocityOff !== 0,
    compress: h.compress,
    enCompress: h.compress !== 0,
    delay: h.delay,
    enDelay: h.delay !== 0,
    keyLowest: h.keyLowest,
    keyHighest: h.keyHighest || 127,
    enKeyRange: h.keyHighest > 0,
    groove: h.groove || -1,
    enGroove: h.groove !== 0,
  };
}

export function describeChange({
  kind,
  before,
  after,
  notation,
}: BatchPreview["examples"][number]) {
  const pitch = kind === "Note" || kind === "Note Off";
  const name = pitch ? midiNoteName(before[1]) : kind;
  const diffs: string[] = [];
  if (!after) diffs.push("Remove");
  else {
    if (notation) diffs.push("Notation");
    if (before[1] !== after[1])
      diffs.push(pitch ? midiNoteName(after[1]) : "Value " + after[1]);
    if (before[0] !== after[0]) diffs.push("Tick " + after[0]);
    if (before[2] !== after[2]) diffs.push("Ch " + (after[2] + 1));
    if (before[3] !== after[3])
      diffs.push((pitch ? "Vel " : "Data ") + before[3] + " → " + after[3]);
    if (!diffs.length && before[4] !== after[4]) diffs.push("Timing memory");
  }
  return {
    label: name + (kind === "Note Off" ? " off" : "") + " · " + before[0],
    result: diffs.join(" · ") || "Repacked record",
  };
}
