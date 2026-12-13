"use client";

import { Activity, type ReactNode, useState, useSyncExternalStore } from "react";

// Follow Tailwind's lg breakpoint, including non-default root font sizes.
const desktop = "(min-width: 64rem)";
const landscape = "(min-width: 530px) and (max-height: 540px)";
function subscribe(notify: () => void) {
  const media = [window.matchMedia(desktop), window.matchMedia(landscape)];
  media.forEach((m) => m.addEventListener("change", notify));
  return () => media.forEach((m) => m.removeEventListener("change", notify));
}
function panelLayout() {
  if (window.matchMedia(desktop).matches) return "desktop";
  return window.matchMedia(landscape).matches ? "rail" : "tabs";
}
export function usePanelLayout() {
  return useSyncExternalStore(subscribe, panelLayout, () => "tabs");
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
