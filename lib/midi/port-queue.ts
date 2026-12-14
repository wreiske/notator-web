/** Web MIDI ports without clear() cannot retract a timestamped send. Keep the
 * engine's normal lookahead, but only hand its last few milliseconds to those
 * drivers. All aliases of a port (including transport and Panic) share one
 * queue. Ports with native cancellation keep their full scheduling window. */
export const MIDI_HANDOFF_MS = 10;

type Port = MIDIOutput & { clear?: () => void };
type Entry = { data: number[]; at: number };

class PortQueue {
  private pending: Entry[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private submitted = 0;
  private barrier = 0;

  constructor(private port: MIDIOutput) {}

  cancel() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending.length = 0;
    // The driver may already own a note start. Stop, releases, and a
    // subsequent restart must follow it, even when called in the same turn.
    this.barrier = this.submitted;
  }

  private commit(data: number[], at?: number) {
    this.port.send(data, at);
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
      } catch {
        // A disappearing device or revoked permission must never cause
        // an uncaught timer exception or replay on a reconnected port.
        this.cancel();
        return;
      }
    }
    this.pending.splice(0, n);
    this.arm();
  };

  send(data: number[], at?: number) {
    const now = performance.now();
    if (now < this.barrier && (at === undefined || at < this.barrier))
      at = this.barrier;
    if (at === undefined || at <= now + MIDI_HANDOFF_MS) {
      // A late timer must not allow a newly scheduled release to
      // overtake its attack. Unscheduled live messages remain immediate.
      if (at !== undefined && this.pending.length && this.pending[0].at <= at) {
        if (this.timer !== undefined) clearTimeout(this.timer);
        this.drain();
      }
      this.commit(data, at);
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

export function sendToPort(port: Port, data: number[], at?: number) {
  if (port.state !== "connected") throw new Error("MIDI output disconnected.");
  if (at !== undefined && !Number.isFinite(at))
    throw new Error("Invalid MIDI timestamp.");
  let queue = queues.get(port);
  if (!queue) {
    if (typeof port.clear === "function" || at === undefined)
      return port.send(data, at);
    queue = new PortQueue(port);
    queues.set(port, queue);
  }
  queue.send(data, at);
}

export function discardStaged(port: Port) {
  queues.get(port)?.cancel();
}

export function clearPending(port: Port) {
  discardStaged(port);
  try {
    port.clear?.();
  } catch {
    // Some ports expose clear but reject it. Retain future sends locally.
    if (!queues.has(port)) queues.set(port, new PortQueue(port));
  }
}
