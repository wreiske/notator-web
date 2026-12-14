import type {
  PlaySource,
  SysExTiming,
  TrackEvent,
} from "@/lib/son-parser/types";
import { validSysEx } from "@/lib/midi/bulk-transfer";
import { stDoubleStep } from "./tempo-clock";

type Packet = { tick: number; slot: number; data: Uint8Array };

export interface Landing {
  position: number;
  resume: number;
  attacks: number;
  releases: number;
}

/** Local to one launch. The file, loop settings and follow-up starts stay intact. */
export interface SetupJump extends Landing {
  pattern: number;
  track: number;
  through: number;
  primary: number;
  alternate?: Landing;
  bpm: number;
  packets: Packet[];
  bytes: number;
  skipped: number;
  output?: { id: string; name: string };
}
export type JumpCheck = SetupJump | { reason: string };

type Part = { slot: number; port: number; events: TrackEvent[] };

/** N:15bc8 requests a locate once lag reaches 0x600 file ticks.
 * N:17514..17588 aligns to the previous sixteenth. Model an opening
 * burst or an isolated later transfer in a port A note passage.
 * If the ST skips part of a setup, replay is synth-only. */
export function checkOpening(
  timing: SysExTiming | undefined,
  slot: number,
  parts: Part[],
  end: number,
  pattern: number,
  track: number,
  estimate: PlaySource["openingTiming"],
  muted: TrackEvent[][] = [],
): JumpCheck {
  if (!timing?.bytes || !estimate || timing.risk === "waitForReply")
    return {
      reason: "Choose a setup track that does not wait for device replies.",
    };
  const scale = timing.ppqn / 192;
  const selected = parts
    .find((p) => p.slot === slot)
    ?.events.find((e) => e.type === "sysex");
  const start = selected && selected.tick >= 8 ? selected.tick : 0;
  const timerEnd =
    start + (3000 * (stDoubleStep(timing.bpm, scale) ? 2 : 1)) / scale;
  let scanEvents = 0;
  for (const events of muted) {
    for (const e of events) {
      if (e.tick >= timerEnd) break;
      if (e.tick >= start) scanEvents++;
    }
  }
  const packets: Packet[] = [];
  for (const part of parts) {
    for (const event of part.events) {
      if (event.tick >= timerEnd) break;
      if (event.type !== "sysex") {
        if (event.tick >= start) scanEvents++;
        continue;
      }
      if (event.tick < start)
        return {
          reason: "The Atari could still be sending an earlier packet.",
        };
      if (start ? event.tick !== start : event.tick >= 8) continue;
      if (part.port !== 0)
        return {
          reason: "The transfer uses more than the Atari’s built-in port A.",
        };
      if (event.waits?.length || !validSysEx(Array.from(event.data)))
        return {
          reason: "Replay requires complete setup packets without reply gates.",
        };
      if (event.tick < 0 || !Number.isInteger(event.tick * scale))
        return { reason: "The setup has a pickup or a fractional file tick." };
      packets.push({
        tick: event.tick,
        slot: part.slot,
        data: Uint8Array.from(event.data),
      });
    }
  }
  // Preserve the scheduler's slot order for writes on the same file tick.
  packets.sort((a, b) => a.tick - b.tick);
  if (packets[0]?.tick !== start || !packets.some((p) => p.slot === slot))
    return { reason: "Choose an unmuted setup track in the opening pattern." };
  const plan = estimate(
    packets.map((p) => ({ tick: p.tick * scale, bytes: p.data.length })),
    scanEvents,
  );
  if (!plan?.packets || plan.packets > packets.length)
    return { reason: "This opening could not be measured." };
  const prefix = `${packets.length} ${start ? "" : "opening "}packet${packets.length === 1 ? "" : "s"} on port A.`;
  if (plan.watchdog)
    return {
      reason:
        prefix +
        " The 3.21 timer could stop playback during or just after setup. There is no reliable restart point.",
    };
  const position = plan.songPosition;
  if (plan.risk !== "likely" || !position || position > 0x3fff)
    return {
      reason:
        prefix +
        ` Estimated lag of ${plan.peakLag.toLocaleString("en-US")} file ticks. ` +
        (plan.risk === "nearLimit"
          ? "Too close to the jump threshold to predict a landing."
          : start
            ? "No jump expected at the saved tempo."
            : "No opening jump expected at the saved tempo."),
    };
  if (position * 48 >= end)
    return {
      reason:
        "The jump crosses the end of the opening pattern or playback window.",
    };
  const through = packets[plan.packets - 1].tick;
  function landing(position: number): Landing | undefined {
    const resume = position * 48;
    if (resume >= end) return;
    let attacks = 0,
      releases = 0;
    for (const part of parts) {
      for (const event of part.events) {
        if (event.tick >= resume) break;
        if (
          event.type === "sysex" &&
          (start ? event.tick === start : event.tick < 8)
        )
          continue;
        if (
          part.port !== 0 ||
          event.tick < 0 ||
          (!start && event.tick <= through) ||
          (event.type !== "note_on" && event.type !== "note_off")
        )
          return;
        // At a later interruption all writers at the current tick
        // complete before N:17514. Any attack here also needs a release.
        if (event.tick <= through) continue;
        if (event.type === "note_on" && event.velocity > 0) attacks++;
        else releases++;
      }
    }
    return { position, resume, attacks, releases };
  }
  const primary = landing(position);
  if (!primary)
    return {
      reason: start
        ? "Replay needs one isolated transfer with only notes on port A before the restart."
        : "Replay needs opening packets on port A, then only notes on that port before the jump.",
    };
  return {
    pattern,
    track,
    ...primary,
    primary: position,
    through,
    alternate: plan.alternatePosition
      ? landing(plan.alternatePosition)
      : undefined,
    bpm: timing.bpm,
    packets,
    bytes: plan.bytes,
    skipped: packets.length - plan.packets,
  };
}

/** Switch only between the two landings validated for this exact opening. */
export function chooseLanding(plan: SetupJump, position: number): SetupJump {
  if (position !== plan.alternate?.position) return plan;
  const { resume, attacks, releases } = plan;
  return {
    ...plan,
    ...plan.alternate,
    alternate: { position: plan.position, resume, attacks, releases },
  };
}

/** Recheck after async audio initialization and before sending any MIDI. */
export function sameOpening(check: SetupJump, current: SetupJump) {
  return (
    check.pattern === current.pattern &&
    check.track === current.track &&
    check.output?.id === current.output?.id &&
    check.position === current.position &&
    check.primary === current.primary &&
    check.resume === current.resume &&
    check.bpm === current.bpm &&
    check.attacks === current.attacks &&
    check.releases === current.releases &&
    check.through === current.through &&
    check.skipped === current.skipped &&
    check.packets.length === current.packets.length &&
    check.packets.every((p, i) => {
      const now = current.packets[i];
      return (
        p.tick === now.tick &&
        p.slot === now.slot &&
        p.data.length === now.data.length &&
        p.data.every((byte, j) => byte === now.data[j])
      );
    })
  );
}
