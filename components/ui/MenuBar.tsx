"use client";

import { useState, useRef, useEffect, useCallback } from "react";

export interface MenuItem {
  label: string;
  /** If set, item opens this URL in a new tab */
  href?: string;
  /** Callback when clicked */
  onClick?: () => void;
  /** Render as a separator line */
  separator?: boolean;
  /** Show item as disabled/grayed out */
  disabled?: boolean;
  /** Suffix shown right-aligned (e.g. keyboard shortcut) */
  suffix?: string;
}

export interface MenuDefinition {
  label: string;
  /** Custom class for the top-level label (e.g. bold for MIDI) */
  className?: string;
  items: MenuItem[];
}

interface MenuBarProps {
  menus: MenuDefinition[];
}

/**
 * Accessible GEM-style Application Menu Bar (`role="menubar"`).
 * - Implements roving `tabIndex` (single tab stop) + ArrowLeft/ArrowRight switching
 *   and ArrowDown/ArrowUp/Home/End item navigation per Modern Web Guidance `app-menus`.
 * - Horizontally scrollable on narrow phones without causing page-level overflow.
 * - Renders open dropdowns via viewport-clamped `position: fixed` coordinates so
 *   menus on the right edge (Flags, Options, Edit, Copy, Help) never clip off-screen.
 */
export function MenuBar({ menus }: MenuBarProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [focusedTrigger, setFocusedTrigger] = useState(0);
  const [dropdownPos, setDropdownPos] = useState<{
    left: number;
    top: number;
    maxHeight: number;
  } | null>(null);

  const barRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const computePosition = useCallback((idx: number) => {
    const trigger = triggerRefs.current[idx];
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const estW = 225;
    const left = Math.max(8, Math.min(rect.left, vw - estW - 8));
    const top = Math.min(rect.bottom + 1, vh - 120);
    const maxHeight = Math.max(160, vh - top - 12);
    setDropdownPos({ left, top, maxHeight });
  }, []);

  // Re-clamp with actual measured width once dropdown renders & on resize/scroll
  useEffect(() => {
    if (openIndex === null) return;
    const adjust = () => {
      const trigger = triggerRefs.current[openIndex];
      const dd = dropdownRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const ddW = dd ? dd.getBoundingClientRect().width : 225;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(8, Math.min(rect.left, vw - ddW - 8));
      const top = Math.min(rect.bottom + 1, vh - 120);
      const maxHeight = Math.max(160, vh - top - 12);
      setDropdownPos({ left, top, maxHeight });
    };
    const raf = requestAnimationFrame(adjust);
    window.addEventListener("resize", adjust);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", adjust);
    };
  }, [openIndex]);

  // Close on outside click or Escape
  useEffect(() => {
    if (openIndex === null) return;

    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      const inBar = barRef.current?.contains(target);
      const inDropdown = dropdownRef.current?.contains(target);
      if (!inBar && !inDropdown) {
        setOpenIndex(null);
      }
    }

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        const prevIdx = openIndex;
        setOpenIndex(null);
        if (prevIdx !== null) triggerRefs.current[prevIdx]?.focus();
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [openIndex]);

  const openMenuAt = useCallback(
    (idx: number) => {
      setFocusedTrigger(idx);
      computePosition(idx);
      setOpenIndex(idx);
    },
    [computePosition],
  );

  const handleTopClick = useCallback(
    (idx: number) => {
      if (openIndex === idx) {
        setOpenIndex(null);
      } else {
        openMenuAt(idx);
      }
    },
    [openIndex, openMenuAt],
  );

  const handleTopEnter = useCallback(
    (idx: number) => {
      if (openIndex !== null && openIndex !== idx) {
        openMenuAt(idx);
      }
    },
    [openIndex, openMenuAt],
  );

  const focusFirstMenuItem = () => {
    requestAnimationFrame(() => {
      const first = dropdownRef.current?.querySelector<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)',
      );
      first?.focus();
    });
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = (idx + 1) % menus.length;
      setFocusedTrigger(next);
      triggerRefs.current[next]?.focus();
      if (openIndex !== null) openMenuAt(next);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = (idx - 1 + menus.length) % menus.length;
      setFocusedTrigger(prev);
      triggerRefs.current[prev]?.focus();
      if (openIndex !== null) openMenuAt(prev);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      openMenuAt(idx);
      focusFirstMenuItem();
    } else if (e.key === "Home") {
      e.preventDefault();
      setFocusedTrigger(0);
      triggerRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      const last = menus.length - 1;
      setFocusedTrigger(last);
      triggerRefs.current[last]?.focus();
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent) => {
    if (openIndex === null) return;
    const dd = dropdownRef.current;
    if (!dd) return;
    const items = Array.from(
      dd.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)',
      ),
    );
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(cur + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(cur - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = (openIndex + 1) % menus.length;
      openMenuAt(next);
      triggerRefs.current[next]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = (openIndex - 1 + menus.length) % menus.length;
      openMenuAt(prev);
      triggerRefs.current[prev]?.focus();
    } else if (e.key === "Tab") {
      setOpenIndex(null);
    }
  };

  const handleItemClick = useCallback((item: MenuItem) => {
    if (item.disabled || item.separator) return;
    if (item.href) {
      window.open(item.href, "_blank", "noopener,noreferrer");
    }
    item.onClick?.();
    setOpenIndex(null);
  }, []);

  const activeMenu = openIndex !== null ? menus[openIndex] : null;

  return (
    <div
      ref={barRef}
      role="menubar"
      aria-label="Notator application menu"
      className="flex max-w-full flex-nowrap items-center overflow-x-auto no-scrollbar"
    >
      {menus.map((menu, idx) => {
        const isOpen = openIndex === idx;
        return (
          <button
            key={menu.label}
            ref={(el) => {
              triggerRefs.current[idx] = el;
            }}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={isOpen}
            tabIndex={focusedTrigger === idx ? 0 : -1}
            className={`notator-menu-trigger shrink-0 ${
              isOpen ? "notator-menu-trigger-active" : ""
            } ${menu.className || ""}`}
            onClick={() => handleTopClick(idx)}
            onMouseEnter={() => handleTopEnter(idx)}
            onKeyDown={(e) => handleTriggerKeyDown(e, idx)}
            id={`menu-${menu.label.toLowerCase().replace(/\s+/g, "-")}`}
          >
            {menu.label}
          </button>
        );
      })}

      {/* Viewport-clamped fixed dropdown */}
      {activeMenu && activeMenu.items.length > 0 && dropdownPos && (
        <div
          ref={dropdownRef}
          role="menu"
          aria-label={`${activeMenu.label} menu`}
          onKeyDown={handleMenuKeyDown}
          className="notator-menu-dropdown !fixed overflow-y-auto"
          style={{
            left: dropdownPos.left,
            top: dropdownPos.top,
            maxHeight: dropdownPos.maxHeight,
          }}
        >
          {activeMenu.items.map((item, itemIdx) =>
            item.separator ? (
              <div
                key={`sep-${itemIdx}`}
                role="separator"
                className="notator-menu-separator"
              />
            ) : (
              <button
                key={`${item.label}-${itemIdx}`}
                type="button"
                role="menuitem"
                className={`notator-menu-item ${
                  item.disabled ? "notator-menu-item-disabled" : ""
                }`}
                onClick={() => handleItemClick(item)}
                disabled={item.disabled}
                id={`menuitem-${item.label
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/-+$/, "")}`}
              >
                <span className="flex-1 text-left">{item.label}</span>
                {item.suffix && (
                  <span className="ml-4 text-[9px] text-notator-text-dim">
                    {item.suffix}
                  </span>
                )}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
