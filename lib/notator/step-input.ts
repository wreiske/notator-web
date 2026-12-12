import type { StepInputState } from "../son-parser/types";
import type { SonDocument } from "../son-parser/wasm-adapter";

/** Notator names MIDI 60 C3. Preserve the incoming pitch and channel. */
export const QWERTY_MIDI: Readonly<Record<string, number>> = Object.fromEntries(
  [..."awsedftgyhujk"].map((k, i) => [k, i + 60]),
);

export const stepLengths = [
  [768, "1/1"],
  [512, "1/1T"],
  [384, "1/2"],
  [288, "1/4."],
  [256, "1/2T"],
  [192, "1/4"],
  [144, "1/8."],
  [128, "1/4T"],
  [96, "1/8"],
  [72, "1/16."],
  [64, "1/8T"],
  [48, "1/16"],
  [36, "1/32."],
  [32, "1/16T"],
  [24, "1/32"],
  [16, "1/32T"],
  [12, "1/64"],
  [8, "1/64T"],
] as const;

export interface StepNote {
  key: number;
  velocity: number;
  channel: number;
  first: boolean;
  start: number;
  end: number;
}

export interface StepSource {
  doc: Pick<
    SonDocument,
    | "stepInputArm"
    | "stepInputConfigure"
    | "stepInputMidi"
    | "stepInputProject"
    | "stepInputInsertRest"
    | "stepInputState"
  >;
  pattern: number;
  track: number;
  channel: number;
  tick: number;
  scale: number;
  revision?: string;
  draft?: boolean;
}

/** One armed destination. Durations and rests never reset the preceding
 * gate or chord. File ticks stay integral, including odd 1536 positions. */
export class StepEntry {
  state: StepInputState;
  constructor(
    readonly source: StepSource,
    length: number,
    gate: number,
  ) {
    const { doc, pattern, track, tick, revision } = source;
    this.state = doc.stepInputArm(pattern, track, tick, revision);
    this.configure(length, gate);
  }
  configure(length: number, gate: number) {
    if (
      !Number.isInteger(length) ||
      length < 1 ||
      length > 0x7fff ||
      !Number.isInteger(gate) ||
      gate < 1 ||
      gate > 100
    )
      throw new Error("Choose a valid length and gate.");
    this.state = this.source.doc.stepInputConfigure(true, length, gate);
  }
  rest() {
    this.source.doc.stepInputInsertRest();
    this.state = this.source.doc.stepInputState();
  }
  midi(status: number, key: number, velocity: number): StepNote | undefined {
    if (
      (status >> 4 !== 9 && status >> 4 !== 8) ||
      key < 0 ||
      key > 127 ||
      velocity < 0 ||
      velocity > 127
    )
      return;
    const { doc, pattern, track, draft } = this.source;
    const first = this.state.heldChordCount === 0;
    const before = this.state.cursorFileTick;
    let bounds;
    if (draft) bounds = doc.stepInputProject(status, velocity);
    else {
      doc.stepInputMidi(pattern, track, status, key, velocity);
      if (status >> 4 === 9 && velocity)
        bounds = [before, before + this.state.gateFileTicks];
    }
    this.state = doc.stepInputState();
    if (!bounds) return;
    return {
      key,
      channel: status & 15,
      velocity,
      first,
      start: bounds[0],
      end: bounds[1],
    };
  }
}

/** Track the actual post-transpose pitches Web MIDI heard while stepping.
 * Changing destinations with keys down must end them on the old output. */
export class StepMonitor {
  private held = new Map<
    number,
    { port: number; channel: number; key: number; count: number }
  >();
  observe(port: number, bytes: readonly number[]) {
    const [status, key, value] = bytes;
    const channel = status & 15;
    if (status >> 4 !== 9 && status >> 4 !== 8) return;
    const id = (port * 16 + channel) * 128 + key;
    const count = this.held.get(id)?.count ?? 0;
    if (status >> 4 === 9 && value > 0)
      this.held.set(id, { port, channel, key, count: count + 1 });
    else if (count > 1)
      this.held.set(id, { port, channel, key, count: count - 1 });
    else this.held.delete(id);
  }
  release(send: (bytes: number[], port: number) => void) {
    const notes = [...this.held.values()];
    this.held.clear();
    for (const { channel, key, port, count } of notes)
      for (let i = 0; i < count; i++) send([0x80 | channel, key, 0], port);
  }
}
