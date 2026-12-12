"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";

/**
 * Put a popup in the browser's top layer while keeping it inside its owning
 * dialog and in DOM tab order. The root contains one expanded trigger and one
 * conditionally rendered popover="manual". Change the key to switch triggers.
 */
export function useAnchoredPopup(
  openKey: string | number | null,
  onDismiss: () => void,
  align: "start" | "end" = "start",
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(onDismiss);

  useLayoutEffect(() => {
    if (openKey === null) return;
    const root = rootRef.current;
    const panel = panelRef.current;
    const anchor = root?.querySelector<HTMLElement>('[aria-expanded="true"]');
    if (!root || !anchor || !panel) return;

    panel.showPopover?.();
    const viewport = window.visualViewport;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const x = (viewport?.offsetLeft ?? 0) + 8;
      const y = (viewport?.offsetTop ?? 0) + 8;
      const width =
        (viewport?.width ?? document.documentElement.clientWidth) - 16;
      const height = (viewport?.height ?? window.innerHeight) - 16;
      // A pinch zoom or software keyboard can leave the anchor outside
      // the visual viewport while it still intersects the layout viewport.
      const above = Math.min(height, rect.top - y - 4);
      const below = Math.min(height, y + height - rect.bottom - 4);

      panel.style.setProperty("--anchor-width", `${rect.width}px`);
      panel.style.setProperty("--popup-width", `${width}px`);
      panel.style.maxWidth = `${width}px`;
      // Use available space so filtering results doesn't flip the list
      // between above and below the input.
      const up = below < 280 && above > below;
      const left = align === "end" ? rect.right - panel.offsetWidth : rect.left;
      panel.style.setProperty(
        "--popup-height",
        `${Math.max(0, up ? above : below)}px`,
      );
      panel.style.left = `${Math.max(x, Math.min(left, x + width - panel.offsetWidth))}px`;
      panel.style.top = `${y + (up ? above : height - below)}px`;
      panel.style.transform = up ? "translateY(-100%)" : "";
    };
    position();

    // A nested scroller can move the trigger without a window resize.
    const scroll = (event: Event) => {
      if (!panel.contains(event.target as Node)) position();
    };
    const outside = (event: Event) => {
      if (!root.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      anchor.focus({ preventScroll: true });
      dismiss();
    };
    const resize = new ResizeObserver(position);
    resize.observe(anchor);
    resize.observe(panel);
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) dismiss();
    });
    visibility.observe(anchor);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      resize.disconnect();
      visibility.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      panel.hidePopover?.();
    };
  }, [openKey, align]);

  return { rootRef, panelRef };
}
