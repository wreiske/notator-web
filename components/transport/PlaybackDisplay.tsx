"use client";

import { useSyncExternalStore, type ComponentType } from "react";

const initial = { entry: 0, song: 0, pattern: 0, active: new Set<number>() };
type Frame = typeof initial;

/** Per-player display state. Audio scheduling never waits for React. Only
 * subscribed readouts update, at most once per animation frame, and idle
 * transports don't run a timer. */
export class PlaybackDisplay {
  private frame = initial;
  private listeners = new Set<() => void>();
  private expires = new Map<number, number>();
  private request: number | null = null;
  private pending = initial;

  snapshot = () => this.frame;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  position = (entry: number, song = entry, pattern = entry) => {
    this.pending = { ...this.pending, entry, song, pattern };
    if (this.request === null) this.request = requestAnimationFrame(this.paint);
  };

  pulse = (track: number) => {
    this.expires.set(track, performance.now() + 110);
  };

  clear = () => {
    this.expires.clear();
    if (this.request === null) this.request = requestAnimationFrame(this.paint);
  };

  private paint = (now: number) => {
    this.request = null;
    for (const [track, until] of this.expires) {
      if (until <= now) this.expires.delete(track);
    }
    const active = this.frame.active;
    if (
      active.size !== this.expires.size ||
      [...active].some((i) => !this.expires.has(i))
    ) {
      this.pending = { ...this.pending, active: new Set(this.expires.keys()) };
    }
    this.frame = this.pending;
    for (const listener of this.listeners) listener();
  };

  dispose() {
    if (this.request !== null) cancelAnimationFrame(this.request);
    this.request = null;
    this.expires.clear();
  }
}

/** Bind a single prop without making the entire workstation depend on time. */
export function followPlayback<P extends object, K extends keyof P>(
  Component: ComponentType<P>,
  prop: K,
  field: { [F in keyof Frame]: Frame[F] extends P[K] ? F : never }[keyof Frame],
) {
  return function LiveReadout({
    display,
    ...props
  }: Omit<P, K> & { display: PlaybackDisplay }) {
    const value = useSyncExternalStore(
      display.subscribe,
      () => display.snapshot()[field],
      () => initial[field],
    );
    return <Component {...({ ...props, [prop]: value } as P)} />;
  };
}
