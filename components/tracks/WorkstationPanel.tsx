"use client";

import { Activity, type ReactNode, useState, useSyncExternalStore } from "react";

// Follow Tailwind's lg breakpoint, including non-default root font sizes.
const desktop = "(min-width: 64rem)";
function subscribe(notify: () => void) {
  const media = window.matchMedia(desktop);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
export function useDesktopPanes() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(desktop).matches,
    () => false,
  );
}

/** Do not build hidden arrangement tables and parameter forms on first load.
 * Once opened, preserve their tabs, scroll offsets and uncommitted fields
 * across navigation while suspending subscriptions during playback. */
export function WorkstationPanel({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(visible);
  if (!visited && !visible) return null;
  if (!visited) setVisited(true);
  return <Activity mode={visible ? "visible" : "hidden"}>{children}</Activity>;
}
