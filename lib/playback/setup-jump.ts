import type { SysExTiming, TrackEvent } from "@/lib/son-parser/types";
import { validSysEx } from "@/lib/midi/bulk-transfer";

/** Local to one launch. The file, loop settings and follow-up starts stay intact. */
export interface SetupJump {
  pattern: number;
  track: number;
  position: number;
  resume: number;
  attacks: number;
  releases: number;
  bpm: number;
  packet: Uint8Array;
  output?: { id: string; name: string };
}
export type JumpCheck = SetupJump | { reason: string };

type Part = { slot: number; port: number; events: TrackEvent[] };

/** N:15bc8 requests a locate once lag reaches 0x600 file ticks.
 * N:17514..17588 aligns to the previous sixteenth. Restrict the replay
 * to a single opening packet followed by music on the same port. In
 * particular, never skip another setup, controller, or waiting device. */
export function checkOpening(
  timing: SysExTiming | undefined,
  slot: number,
  parts: Part[],
  end: number,
  pattern: number,
  track: number,
): JumpCheck {
  const position = timing?.songPosition;
  if (timing?.risk !== "likely" || !position || position > 0x3fff)
    return {
      reason: "This transfer has no clear opening jump at the saved tempo.",
    };
  const resume = position * 48;
  if (resume >= end)
    return {
      reason:
        "The jump crosses the end of the opening pattern or playback window.",
    };
  let attacks = 0,
    releases = 0;
  let packet: Uint8Array | undefined;
  for (const part of parts) {
    for (const event of part.events) {
      if (event.tick >= resume) break;
      if (part.port !== 0)
        return {
          reason: "The opening uses more than the Atari’s built-in port A.",
        };
      if (
        event.type === "sysex" &&
        part.slot === slot &&
        event.tick === 0 &&
        !event.waits?.length &&
        !packet &&
        timing.bytes === event.data.length &&
        validSysEx(Array.from(event.data))
      ) {
        packet = Uint8Array.from(event.data);
      } else if (
        event.tick <= 0 ||
        (event.type !== "note_on" && event.type !== "note_off")
      ) {
        return {
          reason:
            "Replay needs one dump at the start, followed only by notes before the jump.",
        };
      } else if (event.type === "note_on" && event.velocity > 0) attacks++;
      else releases++;
    }
  }
  if (!packet)
    return {
      reason: "Choose the unmuted setup track that plays first at bar one.",
    };
  return {
    pattern,
    track,
    position,
    resume,
    attacks,
    releases,
    bpm: timing.bpm,
    packet,
  };
}

/** Recheck after async audio initialization and before sending any MIDI. */
export function sameOpening(check: SetupJump, current: SetupJump) {
  return (
    check.pattern === current.pattern &&
    check.track === current.track &&
    check.output?.id === current.output?.id &&
    check.position === current.position &&
    check.bpm === current.bpm &&
    check.attacks === current.attacks &&
    check.releases === current.releases &&
    check.packet.length === current.packet.length &&
    check.packet.every((byte, i) => byte === current.packet[i])
  );
}
