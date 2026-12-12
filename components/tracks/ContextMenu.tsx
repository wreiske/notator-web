"use client";

import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useAnchoredPopup } from "@/components/ui/useAnchoredPopup";

const itemSelector = 'button[role="menuitem"]:enabled';

interface ContextMenuProps {
  id?: string;
  label: string;
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
}

/** Mouse- or touch-positioned menus escape the scrolling track and arrangement panels. */
export function ContextMenu({
  id,
  label,
  x,
  y,
  onClose,
  children,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const dismiss = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    opener.current = document.activeElement as HTMLElement | null;
    el.showPopover?.();
    const viewport = window.visualViewport;
    const position = () => {
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? window.innerWidth) - 16;
      const height = (viewport?.height ?? window.innerHeight) - 16;
      el.style.maxWidth = `${width}px`;
      el.style.maxHeight = `${height}px`;
      el.style.left = `${Math.max(left, Math.min(x, left + width - el.offsetWidth))}px`;
      el.style.top = `${Math.max(top, Math.min(y, top + height - el.offsetHeight))}px`;
    };
    position();
    el.querySelector<HTMLButtonElement>(itemSelector)?.focus({
      preventScroll: true,
    });
    const outside = (event: Event) => {
      if (!el.contains(event.target as Node)) dismiss();
    };
    const observer = new ResizeObserver(position);
    observer.observe(el);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      observer.disconnect();
      el.hidePopover?.();
    };
  }, [x, y]);

  function handleKey(event: KeyboardEvent) {
    event.stopPropagation();
    const { key } = event;
    if (key === "Escape" || key === "Tab") {
      if (key === "Escape") event.preventDefault();
      opener.current?.focus({ preventScroll: true });
      onClose();
      return;
    }
    const target = event.target as HTMLElement;
    const menu = target.closest('[role="menu"]');
    if (!menu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>(itemSelector),
    ).filter((item) => item.closest('[role="menu"]') === menu);
    const current = items.indexOf(target as HTMLButtonElement);
    if (current < 0) return;
    let next;
    if (key === "ArrowDown") next = (current + 1) % items.length;
    else if (key === "ArrowUp")
      next = (current + items.length - 1) % items.length;
    else if (key === "Home") next = 0;
    else if (key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      popover="manual"
      aria-label={label}
      className="notator-popup notator-menu-dropdown notator-context-menu"
      onKeyDown={handleKey}
      id={id}
    >
      {children}
    </div>
  );
}

interface ContextSubmenuProps {
  id: string;
  icon: string;
  label: string;
  children: ReactNode;
}

export function ContextSubmenu({
  id,
  icon,
  label,
  children,
}: ContextSubmenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { rootRef, panelRef } = useAnchoredPopup(open ? id : null, () =>
    setOpen(false),
  );
  useLayoutEffect(() => {
    if (open)
      panelRef.current?.querySelector<HTMLButtonElement>(itemSelector)?.focus();
  }, [open, panelRef]);

  return (
    <div ref={rootRef} id={id}>
      <button
        type="button"
        ref={trigger}
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="notator-menu-item aria-expanded:bg-notator-surface-active"
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="mr-2 text-notator-text-dim" aria-hidden>
          {icon}
        </span>
        {label}
        <span className="ml-auto pl-3" aria-hidden>
          ▸
        </span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="menu"
          popover="manual"
          aria-label={label}
          className="notator-popup notator-menu-dropdown"
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              trigger.current?.focus({ preventScroll: true });
              setOpen(false);
            }
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
