import type {
  PlaySource,
  SysExTiming,
  TrackEvent,
} from "@/lib/son-parser/types";
import { validSysEx } from "@/lib/midi/bulk-transfer";
import { AtariRunningStatus, ST_DUMP_BYTE_MS } from "./midi-wire";
import { atariTickRate, stDoubleStep } from "./tempo-clock";

type Packet = {
  tick: number;
  slot: number;
  data: Uint8Array;
  skipped?: boolean;
  between?: number;
};

export interface Landing {
  position: number;
  resume: number;
  /** 1-based Arrange row and pattern after crossing a row boundary. */
  destination?: { row: number; pattern: number };
  attacks: number;
  releases: number;
  changes: number;
  /** Ordered port A program/volume messages from the Rust locate scan. */
  chase: number[][];
}

export interface JumpStep extends Landing {
  through: number;
  liveTick: number;
  primary: number;
  alternate?: Landing;
}

/** Local to one launch. The file, loop settings and follow-up starts stay intact. */
export interface SetupJump extends JumpStep {
  pattern: number;
  track: number;
  bpm: number;
  packets: Packet[];
  bytes: number;
  skipped: number;
  following?: JumpStep[];
  output?: { id: string; name: string };
}
export type JumpCheck = SetupJump | { reason: string; needed?: number };

type Part = {
  slot: number;
  port: number;
  events: TrackEvent[];
  channel?: number;
  eventChannels?: number[];
};
type Write =
  | { tick: number; packet: Packet }
  | { tick: number; status: number; forced: boolean };

function channelStatus(event: TrackEvent) {
  switch (event.type) {
    case "note_off":
      return event.viaNoteOn ? 0x90 : 0x80;
    case "note_on":
      return 0x90;
    case "aftertouch":
      return 0xa0;
    case "control_change":
      return 0xb0;
    case "program_change":
      return 0xc0;
    case "channel_pressure":
      return 0xd0;
    case "pitch_wheel":
      return 0xe0;
    default:
      return 0;
  }
}

// The ST sends F8 before the track scan. A note and its zero-velocity
// release use the same status, which F8 and a dump both invalidate.
function countTraffic(writes: Write[], clock: boolean) {
  const status = new AtariRunningStatus();
  let pulse = 0,
    bytes = 0;
  for (const w of writes.sort((a, b) => a.tick - b.tick)) {
    const now = Math.floor(w.tick / 8);
    if (clock && now > pulse) {
      bytes += now - pulse;
      status.reset();
      pulse = now;
    }
    if ("packet" in w) {
      w.packet.between = bytes;
      bytes = 0;
      status.reset();
    } else {
      const length = (w.status & 0xe0) === 0xc0 ? 2 : 3;
      bytes += status.size(w.status, length, w.forced ? "release" : undefined);
    }
  }
}

export function jumpSteps(plan: SetupJump): JumpStep[] {
  return [plan, ...(plan.following ?? [])];
}

function countBefore(ticks: number[], before: number) {
  let lo = 0,
    hi = ticks.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (ticks[i] < before) lo = i + 1;
    else hi = i;
  }
  return lo;
}

/** N:15bc8 requests a locate once lag reaches 0x600 file ticks.
 * N:17514..17588 aligns to the previous sixteenth. Use absolute ticks
 * within the checked rows. Nearby writes share a ring. Require time for
 * it to drain between groups, even at the later possible landing. */
export function checkOpening(
  timing: SysExTiming | undefined,
  slot: number,
  parts: Part[],
  end: number,
  pattern: number,
  track: number,
  estimate: PlaySource["openingTiming"],
  muted: TrackEvent[][] = [],
  clock = true,
  mapped?: readonly number[],
  probeEnd = false,
): JumpCheck {
  if (!timing?.bytes || !estimate || timing.risk === "waitForReply")
    return {
      reason: "Choose a setup track that does not wait for device replies.",
    };
  const scale = timing.ppqn / 192;
  const scanLength = (3000 * (stDoubleStep(timing.bpm, scale) ? 2 : 1)) / scale;
  const scans: number[] = [];
  for (const events of muted) {
    for (const e of events) {
      if (e.tick >= end + scanLength) break;
      scans.push(e.tick);
    }
  }
  const packets: Packet[] = [];
  const writes: Write[] = [];
  const attacks: number[] = [],
    releases: number[] = [],
    changes: number[] = [];
  let unsupported = Infinity;
  for (const part of parts) {
    for (const [idx, event] of part.events.entries()) {
      if (event.tick >= end + scanLength) break;
      if (event.type !== "sysex") {
        scans.push(event.tick);
        const status = channelStatus(event);
        if (part.port !== 0 || event.tick < 0 || !status) {
          unsupported = Math.min(unsupported, event.tick);
        } else {
          if (event.type === "note_on" && event.velocity > 0)
            attacks.push(event.tick);
          else if (event.type === "note_off" || event.type === "note_on")
            releases.push(event.tick);
          else changes.push(event.tick);
          const ch = part.eventChannels?.[idx] ?? part.channel ?? 0;
          writes.push({
            tick: event.tick,
            status: status | (mapped?.[ch] ?? ch),
            forced: event.type === "note_off" && !!event.forced,
          });
        }
        continue;
      }
      if (event.tick >= end) break;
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
      const packet = {
        tick: event.tick,
        slot: part.slot,
        data: Uint8Array.from(event.data),
      };
      packets.push(packet);
      writes.push({ tick: event.tick, packet });
    }
  }
  if (!packets.some((p) => p.slot === slot))
    return { reason: "Choose an unmuted setup track that plays in the selected pattern." };
  // Stable sort retains scheduler order for simultaneous writes.
  packets.sort((a, b) => a.tick - b.tick);
  if (packets.length > 1) countTraffic(writes, clock);
  for (const ticks of [scans, attacks, releases, changes])
    ticks.sort((a, b) => a - b);
  const count = (ticks: number[], from: number, to: number) =>
    countBefore(ticks, to) - countBefore(ticks, from);
  const msPerTick = 1000 / atariTickRate(timing.bpm, scale);
  const steps: JumpStep[] = [];
  let bytes = 0,
    skipped = 0;
  let previous: { tick: number; queued: number } | undefined;
  let quiet = "";
  for (let i = 0; i < packets.length;) {
    const start = packets[i].tick;
    let last = i + 1;
    while (last < packets.length && packets[last].tick - start <= 96) last++;
    if (previous) {
      const gap = start - previous.tick;
      // Bound the earlier work at three bytes per message, one per F8 and
      // 50 ms for a seek and scan. Don't assume independent transfers if
      // the 511-byte ST ring could still be full.
      const queue =
        previous.queued +
        Math.ceil(gap / 8) +
        3 *
          (count(attacks, previous.tick, start) +
            count(releases, previous.tick, start) +
            count(changes, previous.tick, start));
      if (gap * msPerTick < queue * ST_DUMP_BYTE_MS + 50)
        return {
          reason:
            "The Atari could still be sending an earlier packet. These transfers are too close to compare separately.",
        };
    }
    const group = packets.slice(i, last);
    group[0].between = 0;
    const plan = estimate(
      group.map((p) => ({
        tick: p.tick * scale,
        bytes: p.data.length,
        between: p.between ?? 0,
      })),
      count(scans, start, start + scanLength),
    );
    if (!plan?.packets || plan.packets > group.length)
      return { reason: "This transfer could not be measured." };
    const prefix = `${group.length} ${start ? "" : "opening "}packet${group.length === 1 ? "" : "s"} on port A.`;
    if (plan.watchdog)
      return {
        reason:
          prefix +
          " The 3.21 timer could stop playback during or just after setup. There is no reliable restart point.",
      };
    bytes += plan.bytes;
    i = last;
    if (
      plan.risk !== "likely" ||
      !plan.songPosition ||
      plan.songPosition > 0x3fff
    ) {
      const lag =
        prefix +
        ` Estimated lag of ${plan.peakLag.toLocaleString("en-US")} file ticks. `;
      if (plan.risk !== "low")
        return {
          reason: lag + "Too close to the jump threshold to predict a landing.",
        };
      quiet =
        lag +
        (start
          ? "No jump expected at the saved tempo."
          : "No opening jump expected at the saved tempo.");
      previous = {
        tick: group.at(-1)!.tick,
        queued: group.reduce((n, p) => n + (p.between ?? 0), plan.bytes),
      };
      continue;
    }
    const through = group[plan.packets - 1].tick;
    for (const packet of group.slice(plan.packets)) {
      packet.skipped = true;
      skipped++;
    }
    // Finish every write on this tick. At the locate the ST releases
    // the keys still pressed, including notes that just started.
    const landing = (position: number): Landing | undefined => {
      const resume = position * 48;
      if (resume >= end || resume <= through || unsupported < resume) return;
      const next = through + 1 / scale;
      return {
        position,
        resume,
        attacks: count(attacks, next, resume),
        releases: count(releases, next, resume),
        changes: count(changes, next, resume),
        chase: [],
      };
    };
    const primary = landing(plan.songPosition);
    // A lookahead slice can end exactly on the second candidate.
    // Ask the player to read that far once. At a real Stop only the
    // earlier candidate remains available.
    const beyond = plan.songPosition * 48 >= end ||
      (probeEnd && !!primary && (plan.alternatePosition ?? 0) * 48 >= end);
    if (!primary || beyond)
      return {
        needed: beyond
          ? Math.max(plan.songPosition, plan.alternatePosition ?? 0) * 48
          : undefined,
        reason:
          beyond
            ? "The jump crosses the end of the song or playback window."
            : "Replay needs channel messages and complete setup packets on port A before the restart.",
      };
    const alternate = plan.alternatePosition
      ? landing(plan.alternatePosition)
      : undefined;
    steps.push({
      ...primary,
      through,
      liveTick: plan.liveTick,
      primary: primary.position,
      alternate,
    });
    // A write between the transfer and either possible restart cannot
    // reach the cable. An incomplete setup is always synth-only.
    const earliest = Math.min(primary.resume, alternate?.resume ?? Infinity);
    while (i < packets.length && packets[i].tick < earliest) {
      packets[i++].skipped = true;
      skipped++;
    }
    previous = {
      tick: Math.max(primary.resume, alternate?.resume ?? 0),
      queued: 511,
    };
  }
  if (!steps.length) return { reason: quiet };
  const [first, ...following] = steps;
  return {
    pattern,
    track,
    ...first,
    following,
    bpm: timing.bpm,
    packets,
    bytes,
    skipped,
  };
}

function selectStep<T extends JumpStep>(plan: T, position: number): T {
  if (position !== plan.alternate?.position) return plan;
  const { resume, destination, attacks, releases, changes, chase } = plan;
  const next = {
    ...plan,
    ...plan.alternate,
    alternate: {
      position: plan.position,
      resume,
      ...(destination ? { destination } : {}),
      attacks,
      releases,
      changes,
      chase,
    },
  };
  if (!plan.alternate.destination) delete next.destination;
  return next;
}

/** Switch only between the two landings validated for this transfer. */
export function chooseLanding(
  plan: SetupJump,
  position: number,
  index = 0,
): SetupJump {
  if (!index) return selectStep(plan, position);
  if (!plan.following?.[index - 1]) return plan;
  const following = plan.following.slice();
  following[index - 1] = selectStep(following[index - 1], position);
  return { ...plan, following };
}

/** Reapply choices only to the newly checked alternatives. */
export function applyLandings(fresh: SetupJump, choice: SetupJump) {
  const plan = selectStep(fresh, choice.position);
  if (!plan.following?.length) return plan;
  return {
    ...plan,
    following: plan.following.map((step, i) =>
      selectStep(step, choice.following?.[i]?.position ?? step.position),
    ),
  };
}

/** Recheck after async audio initialization and before sending any MIDI. */
export function sameOpening(check: SetupJump, current: SetupJump) {
  const desired = jumpSteps(check),
    available = jumpSteps(current);
  return (
    check.pattern === current.pattern &&
    check.track === current.track &&
    check.output?.id === current.output?.id &&
    check.bpm === current.bpm &&
    check.bytes === current.bytes &&
    check.skipped === current.skipped &&
    desired.length === available.length &&
    desired.every((step, i) => {
      const now = available[i];
      return (
        step.position === now.position &&
        step.primary === now.primary &&
        step.resume === now.resume &&
        step.destination?.row === now.destination?.row &&
        step.destination?.pattern === now.destination?.pattern &&
        step.attacks === now.attacks &&
        step.releases === now.releases &&
        step.changes === now.changes &&
        step.chase?.length === now.chase.length &&
        step.chase.every(
          (msg, k) =>
            msg.length === now.chase[k].length &&
            msg.every((byte, j) => byte === now.chase[k][j]),
        ) &&
        step.through === now.through &&
        step.liveTick === now.liveTick
      );
    }) &&
    check.packets.length === current.packets.length &&
    check.packets.every((p, i) => {
      const now = current.packets[i];
      return (
        p.tick === now.tick &&
        p.slot === now.slot &&
        p.skipped === now.skipped &&
        p.between === now.between &&
        p.data.length === now.data.length &&
        p.data.every((byte, j) => byte === now.data[j])
      );
    })
  );
}
