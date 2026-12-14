import type {
  PlaySource,
  SysExTiming,
  TrackEvent,
} from "@/lib/son-parser/types";
import { validSysEx } from "@/lib/midi/bulk-transfer";
import { atariTickRate, stDoubleStep } from "./tempo-clock";

type Packet = {
  tick: number;
  slot: number;
  data: Uint8Array;
  skipped?: boolean;
};

export interface Landing {
  position: number;
  resume: number;
  attacks: number;
  releases: number;
}

export interface JumpStep extends Landing {
  through: number;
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
export type JumpCheck = SetupJump | { reason: string };

type Part = { slot: number; port: number; events: TrackEvent[] };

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
 * N:17514..17588 aligns to the previous sixteenth. Analyze the first
 * playback window only. Require enough time for the queue to drain
 * between transfers, even at the later of two possible landings. */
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
  const scanLength = (3000 * (stDoubleStep(timing.bpm, scale) ? 2 : 1)) / scale;
  const scans: number[] = [];
  for (const events of muted) {
    for (const e of events) {
      if (e.tick >= end + scanLength) break;
      scans.push(e.tick);
    }
  }
  const packets: Packet[] = [];
  const attacks: number[] = [],
    releases: number[] = [];
  let unsupported = Infinity;
  for (const part of parts) {
    for (const event of part.events) {
      if (event.tick >= end + scanLength) break;
      if (event.type !== "sysex") {
        scans.push(event.tick);
        if (
          part.port !== 0 ||
          event.tick < 0 ||
          (event.type !== "note_on" && event.type !== "note_off")
        ) {
          unsupported = Math.min(unsupported, event.tick);
        } else if (event.type === "note_on" && event.velocity > 0) {
          attacks.push(event.tick);
        } else {
          releases.push(event.tick);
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
      packets.push({
        tick: event.tick,
        slot: part.slot,
        data: Uint8Array.from(event.data),
      });
    }
  }
  if (!packets.some((p) => p.slot === slot))
    return { reason: "Choose an unmuted setup track in the opening pattern." };
  // Stable sort retains scheduler order for simultaneous writes.
  packets.sort((a, b) => a.tick - b.tick);
  for (const ticks of [scans, attacks, releases]) ticks.sort((a, b) => a - b);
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
    while (
      last < packets.length &&
      (packets[last].tick === start || (start === 0 && packets[last].tick < 8))
    )
      last++;
    if (previous) {
      const gap = start - previous.tick;
      // Bound the earlier work at three bytes per note, one per F8 and
      // 50 ms for a seek and scan. Don't assume independent transfers if
      // the 511-byte ST ring could still be full.
      const queue =
        previous.queued +
        Math.ceil(gap / 8) +
        3 *
          (count(attacks, previous.tick, start) +
            count(releases, previous.tick, start));
      if (gap * msPerTick < queue * 0.32064 + 50)
        return {
          reason:
            "The Atari could still be sending an earlier packet. These transfers are too close to compare separately.",
        };
    }
    const group = packets.slice(i, last);
    const plan = estimate(
      group.map((p) => ({ tick: p.tick * scale, bytes: p.data.length })),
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
      previous = { tick: group.at(-1)!.tick, queued: plan.bytes };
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
      };
    };
    const primary = landing(plan.songPosition);
    if (!primary)
      return {
        reason:
          plan.songPosition * 48 >= end
            ? "The jump crosses the end of the opening pattern or playback window."
            : "Replay needs only notes and setup packets on port A before the restart.",
      };
    const alternate = plan.alternatePosition
      ? landing(plan.alternatePosition)
      : undefined;
    steps.push({ ...primary, through, primary: primary.position, alternate });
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
  const { resume, attacks, releases } = plan;
  return {
    ...plan,
    ...plan.alternate,
    alternate: { position: plan.position, resume, attacks, releases },
  };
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
        step.attacks === now.attacks &&
        step.releases === now.releases &&
        step.through === now.through
      );
    }) &&
    check.packets.length === current.packets.length &&
    check.packets.every((p, i) => {
      const now = current.packets[i];
      return (
        p.tick === now.tick &&
        p.slot === now.slot &&
        p.skipped === now.skipped &&
        p.data.length === now.data.length &&
        p.data.every((byte, j) => byte === now.data[j])
      );
    })
  );
}
