/** Web MIDI ports without clear() cannot retract a timestamped send. Keep the
 * engine's normal lookahead, but only hand its last few milliseconds to those
 * drivers. All aliases of a port (including transport and Panic) share one
 * queue. Ports with native cancellation keep their full scheduling window. */
export const MIDI_HANDOFF_MS = 10;

type Port = MIDIOutput & { clear?: () => void };
type Entry = { data: number[]; at: number };

function counters() {
  return { sent: 0, late: 0, worstMs: 0, cleared: 0, errors: 0, waitMs: 0 };
}

class PortQueue {
  private pending: Entry[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private submitted = 0;
  private barrier = 0;
  private stats = counters();
  private local: boolean;

  constructor(private port: Port) {
    this.local = typeof port.clear !== "function";
  }

  read() {
    return { ...this.stats, local: this.local, pending: this.pending.length };
  }

  reset() {
    // Resetting the meter during playback must leave the queue intact.
    this.stats = counters();
  }

  cancelDumps() {
    const size = this.pending.length;
    if (!size) return;
    this.pending = this.pending.filter((p) => !p.data.includes(0xf0));
    if (this.pending.length !== size) {
      this.stats.cleared += size - this.pending.length;
      this.arm();
    }
  }

  clear() {
    if (!this.local) {
      try {
        this.port.clear!();
        this.submitted = 0;
        return;
      } catch {
        // The first clear can fail after a full window was submitted.
        // Keep its deadline, then stage the following batches locally.
        this.local = true;
      }
    }
    this.cancel();
  }

  cancel() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.stats.cleared += this.pending.length;
    this.pending.length = 0;
    // The driver may already own a note start. Stop, releases, and a
    // subsequent restart must follow it, even when called in the same turn.
    this.barrier = this.submitted;
    this.stats.waitMs = Math.max(
      this.stats.waitMs,
      this.barrier - performance.now(),
    );
  }

  private commit(data: number[], at?: number, timed = true) {
    const delay =
      timed && at !== undefined && at > 0 ? performance.now() - at : undefined;
    try {
      this.port.send(data, at);
    } catch (error) {
      this.stats.errors++;
      throw error;
    }
    if (delay !== undefined) {
      this.stats.sent++;
      if (delay > 1) this.stats.late++;
      this.stats.worstMs = Math.max(this.stats.worstMs, delay);
    }
    if (at !== undefined && at > this.submitted) this.submitted = at;
  }

  private arm() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    const next = this.pending[0];
    this.timer = next
      ? setTimeout(
          this.drain,
          Math.min(
            0x7fffffff,
            Math.max(
              1,
              Math.ceil(next.at - MIDI_HANDOFF_MS - performance.now()),
            ),
          ),
        )
      : undefined;
  }

  private drain = () => {
    this.timer = undefined;
    if (this.port.state !== "connected") {
      this.cancel();
      return;
    }
    const limit = performance.now() + MIDI_HANDOFF_MS;
    let n = 0;
    while (n < this.pending.length && this.pending[n].at <= limit) {
      const item = this.pending[n++];
      try {
        this.commit(item.data, item.at);
      } catch (error) {
        // A rejected packet on a working port should not drop the
        // releases behind it. Never replay a batch after disconnect.
        if (
          this.port.state !== "connected" ||
          (error instanceof Error && error.name === "InvalidStateError")
        ) {
          this.pending.splice(0, n);
          this.cancel();
          return;
        }
      }
    }
    this.pending.splice(0, n);
    this.arm();
  };

  send(data: number[], at?: number) {
    if (!this.local) return this.commit(data, at);
    const now = performance.now();
    const timed = at !== undefined && at > 0;
    if (now < this.barrier && (at === undefined || at < this.barrier))
      at = this.barrier;
    if (at === undefined || at <= now + MIDI_HANDOFF_MS) {
      // A late timer must not allow a newly scheduled release to
      // overtake its attack. Unscheduled live messages remain immediate.
      if (at !== undefined && this.pending.length && this.pending[0].at <= at) {
        if (this.timer !== undefined) clearTimeout(this.timer);
        this.drain();
      }
      this.commit(data, at, timed);
      return;
    }

    // Clock, tracks and locates can arrive out of order. Insert *after*
    // ties so a mute release cannot precede the corresponding attack.
    let lo = 0,
      hi = this.pending.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.pending[mid].at <= at) lo = mid + 1;
      else hi = mid;
    }
    this.pending.splice(lo, 0, { data: data.slice(), at });
    if (!lo) this.arm();
  }
}

const queues = new WeakMap<MIDIOutput, PortQueue>();

function portQueue(port: Port) {
  let queue = queues.get(port);
  if (!queue) {
    queue = new PortQueue(port);
    queues.set(port, queue);
  }
  return queue;
}

export function sendToPort(port: Port, data: number[], at?: number) {
  if (port.state !== "connected") throw new Error("MIDI output disconnected.");
  if (at !== undefined && !Number.isFinite(at))
    throw new Error("Invalid MIDI timestamp.");
  portQueue(port).send(data, at);
}

export function discardStaged(port: Port) {
  queues.get(port)?.cancel();
}

export function clearPending(port: Port) {
  portQueue(port).clear();
}

export function cancelStagedDumps(port: Port) {
  queues.get(port)?.cancelDumps();
}

/** Aliases of the same device read and reset the very same counters. */
export function portControls(port: Port) {
  return {
    clear: () => clearPending(port),
    cancelDumps: () => cancelStagedDumps(port),
    readTiming: () => portQueue(port).read(),
    resetTiming: () => queues.get(port)?.reset(),
  };
}
