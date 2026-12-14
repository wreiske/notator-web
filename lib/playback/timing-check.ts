// One set of scalar counters per loaded song. The UI samples a snapshot,
// never subscribing to individual voices or storing the musical data.
function initial() {
  return {
    callbacks: 0,
    maxGapMs: 0,
    overruns: 0,
    recoveries: 0,
    queueMs: 0,
    attacks: 0,
    late: 0,
    skipped: 0,
    worstLateMs: 0,
    dinMessages: 0,
    dinBytes: 0,
    dinSaved: 0,
    dinWaitMs: 0,
  };
}

export class PlaybackTiming {
  private counts = initial();
  private previous?: number;

  reset() {
    this.counts = initial();
    this.breakRun();
  }

  breakRun() {
    this.previous = undefined;
  }

  pump(wallMs: number, ahead: number) {
    const v = this.counts;
    if (this.previous !== undefined) {
      const gap = wallMs - this.previous;
      v.maxGapMs = Math.max(v.maxGapMs, gap);
      if (gap > v.queueMs) v.overruns++;
    }
    this.previous = wallMs;
    v.queueMs = ahead * 1000;
    v.callbacks++;
  }

  recover() {
    this.counts.recoveries++;
    this.breakRun();
  }

  din(bytes: number, reserved: number, waitMs: number) {
    const v = this.counts;
    v.dinMessages++;
    v.dinBytes += reserved;
    v.dinSaved += bytes - reserved;
    v.dinWaitMs = Math.max(v.dinWaitMs, waitMs);
  }

  // Compare to the engine clock at the beginning of this scheduler pass.
  attack(when: number, now: number, skipped: boolean) {
    const v = this.counts;
    v.attacks++;
    if (skipped) v.skipped++;
    else if (when < now - 0.001) v.late++;
    else return;
    v.worstLateMs = Math.max(v.worstLateMs, (now - when) * 1000);
  }

  read() {
    return { ...this.counts };
  }
}
