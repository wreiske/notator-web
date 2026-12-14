import {
  hrKit,
  hrSongInfo,
  type Hr16Memory,
  type Hr16Song,
  type Hr16Pattern,
} from "./hr16";
import type { RoutedProfile } from "./device-profile";
import type { SynthFallback } from "./synth-fallback";

// Audition only. This module has no MIDI output or live transport.
export function hrPreview(
  m: Hr16Memory,
  item: Hr16Song | Hr16Pattern,
  pad?: number,
) {
  const steps = "steps" in item ? item.steps : [item.number];
  const { reason, seconds } = hrSongInfo(m, { number: 0, steps });
  if (reason && pad === undefined) throw new Error(reason);
  const patterns = new Map(m.patterns.map((p) => [p.number, p]));
  const samples = new Set<number>();
  const profiles = new Map<number, RoutedProfile>();
  const used = new Set<number>();
  const spans: {
    start: number;
    tick: number;
    pattern: Hr16Pattern;
    lane: number;
    key: number;
  }[] = [];
  let start = 0,
    percent = 100;
  for (const n of steps) {
    if (n >= 100) {
      percent = n - 50;
      continue;
    }
    const pattern = patterns.get(n);
    if (!pattern) throw new Error("This pattern is unavailable.");
    // Each bank of eight kits fits on one isolated preview channel.
    // Virtual keys distinguish even pads that share an external trigger.
    const lane = Math.floor(n / 8),
      key = 16 * (n % 8);
    const tick = (60 * 100) / (96 * m.tempo * percent);
    spans.push({ start, tick, pattern, lane, key });
    start += pattern.clocks * tick;
    if (used.has(n)) continue;
    used.add(n);
    const profile = profiles.get(lane) ?? {
      channel: lane,
      port: 0,
      name: "HR-16 preview",
      hrPreview: true,
      triggers: [],
    };
    const pads = hrKit(m, pattern, true).triggers;
    const active =
      pad !== undefined
        ? new Set([pad])
        : new Set(pattern.hits.map((h) => h.pad));
    pads.forEach((p, i) => {
      const gm = p.gm ?? p.note;
      if (active.has(i)) samples.add(gm);
      profile.triggers!.push({ ...p, note: key + i, gm });
    });
    profiles.set(lane, profile);
  }
  function* notes() {
    for (const { start, tick, pattern, lane, key } of spans) {
      if (pad !== undefined) {
        yield { time: 0, lane, key: key + pad, velocity: 110 };
        return;
      }
      for (const h of pattern.hits)
        yield {
          time: start + h.clock * tick,
          lane,
          key: key + h.pad,
          velocity: 16 * h.dynamic + 15,
        };
    }
  }
  return {
    spans,
    notes,
    seconds: pad === undefined ? seconds : 0.45,
    samples: [...samples],
    profiles: [...profiles.values()],
  };
}

/** Schedule against Web Audio's own clock. Timer callbacks only refill
 * the queue and update the display. A stalled tab skips expired notes. */
export function playHrPreview(
  synth: SynthFallback,
  plan: ReturnType<typeof hrPreview>,
  progress: (slot: number, progress: number) => void,
  done: () => void,
) {
  synth.setDrumChannels(new Set(plan.profiles.map((p) => p.channel)));
  synth.setProfiles(plan.profiles);
  const audio = synth.getAudioContext()!;
  const start = audio.currentTime + 0.06;
  const stream = plan.notes();
  let next = stream.next(),
    span = 0;
  let timer: ReturnType<typeof setTimeout>;
  function fill() {
    const now = audio.currentTime - start;
    let work = 0;
    while (!next.done && next.value.time <= now + 0.17 && work++ < 512) {
      const { lane, key, velocity, time } = next.value;
      if (time >= now - 0.015) synth.noteOn(lane, key, velocity, start + time);
      next = stream.next();
    }
    while (span + 1 < plan.spans.length && plan.spans[span + 1].start <= now)
      span++;
    const part = plan.spans[span];
    if (part)
      progress(
        part.pattern.number,
        Math.max(
          0,
          Math.min(
            1,
            (now - part.start) / (part.tick * part.pattern.clocks || 1),
          ),
        ),
      );
    if (now >= plan.seconds) {
      done();
      return;
    }
    timer = setTimeout(fill, 35);
  }
  fill();
  return () => {
    clearTimeout(timer);
    synth.panic();
  };
}
