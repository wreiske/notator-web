"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useAnchoredPopup } from "./useAnchoredPopup";

export interface MenuItem {
  label: string;
  /** If set, item opens this URL in a new tab */
  href?: string;
  onClick?: () => void;
  separator?: boolean;
  disabled?: boolean;
  /** Suffix shown right-aligned (e.g. keyboard shortcut) */
  suffix?: string;
}

export interface MenuDefinition {
  label: string;
  className?: string;
  items: MenuItem[];
}

function getItems(panel: HTMLElement | null) {
  return Array.from(
    panel?.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]:enabled',
    ) ?? [],
  );
}

/** Horizontally scrolling GEM application menu with one tab stop. */
export function MenuBar({ menus }: { menus: MenuDefinition[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [focusedTrigger, setFocusedTrigger] = useState(0);
  const triggerRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const initialFocus = useRef<"first" | "last" | null>(null);
  const menuId = useId();
  const { rootRef, panelRef } = useAnchoredPopup(openIndex, () =>
    setOpenIndex(null),
  );
  const activeMenu = openIndex !== null ? menus[openIndex] : null;

  useLayoutEffect(() => {
    if (openIndex === null || !initialFocus.current) return;
    const items = getItems(panelRef.current);
    const index = initialFocus.current === "first" ? 0 : items.length - 1;
    items[index]?.focus();
    initialFocus.current = null;
  }, [openIndex, panelRef]);

  function openMenu(index: number, focus: "first" | "last" | null = null) {
    // Keep the active trigger in view when the bar scrolls horizontally.
    triggerRefs.current[index]?.focus();
    setFocusedTrigger(index);
    if (index === openIndex && focus) {
      const items = getItems(panelRef.current);
      items[focus === "first" ? 0 : items.length - 1]?.focus();
    } else {
      initialFocus.current = focus;
      setOpenIndex(index);
    }
  }

  function closeMenu() {
    if (openIndex !== null)
      triggerRefs.current[openIndex]?.focus({ preventScroll: true });
    setOpenIndex(null);
  }

  function handleKeyDown(event: KeyboardEvent, index: number, inPanel = false) {
    const { key } = event;
    if (openIndex !== null || key === "Tab") event.stopPropagation();
    if (key === "Tab") {
      // Let the browser move to the tab stop following/preceding the entire bar.
      if (openIndex !== null) closeMenu();
      return;
    }
    if (
      key === "ArrowLeft" ||
      key === "ArrowRight" ||
      (!inPanel && (key === "Home" || key === "End"))
    ) {
      event.preventDefault();
      const next =
        key === "Home"
          ? 0
          : key === "End"
            ? menus.length - 1
            : (index + (key === "ArrowLeft" ? -1 : 1) + menus.length) %
              menus.length;
      if (openIndex !== null) openMenu(next, inPanel ? "first" : null);
      else triggerRefs.current[next]?.focus();
      return;
    }
    if (!inPanel) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) {
        event.preventDefault();
        openMenu(index, key === "ArrowUp" ? "last" : "first");
      }
      return;
    }

    const items = getItems(panelRef.current);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (!items.length) return;
    let next: number;
    if (key === "ArrowDown") next = (current + 1) % items.length;
    else if (key === "ArrowUp")
      next = (current + items.length - 1) % items.length;
    else if (key === "Home") next = 0;
    else if (key === "End") next = items.length - 1;
    else if (
      key.length === 1 &&
      key !== " " &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const ordered = items
        .slice(current + 1)
        .concat(items.slice(0, current + 1));
      ordered
        .find((item) =>
          item.textContent
            ?.replace(/^[✓\s]+/, "")
            .toLowerCase()
            .startsWith(key.toLowerCase()),
        )
        ?.focus();
      return;
    } else return;
    event.preventDefault();
    items[next]?.focus();
  }

  function choose(item: MenuItem) {
    if (item.disabled || item.separator) return;
    // Give any dialog opened by the command a durable focus return target.
    closeMenu();
    if (item.href) window.open(item.href, "_blank", "noopener,noreferrer");
    item.onClick?.();
  }

  return (
    <div
      ref={rootRef}
      role="menubar"
      aria-label="Notator application menu"
      className="flex max-w-full flex-nowrap items-center overflow-x-auto no-scrollbar"
    >
      {menus.map((menu, index) => {
        const isOpen = openIndex === index;
        return (
          <button
            key={menu.label}
            ref={(el) => {
              triggerRefs.current[index] = el;
            }}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={isOpen}
            aria-controls={isOpen ? menuId : undefined}
            tabIndex={focusedTrigger === index ? 0 : -1}
            className={`notator-menu-trigger shrink-0 ${isOpen ? "notator-menu-trigger-active" : ""} ${menu.className || ""}`}
            onClick={() => (isOpen ? closeMenu() : openMenu(index))}
            onPointerEnter={(event) => {
              if (
                event.pointerType === "mouse" &&
                openIndex !== null &&
                !isOpen
              )
                openMenu(index);
            }}
            onFocus={() => setFocusedTrigger(index)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            id={`menu-${menu.label.toLowerCase().replace(/\s+/g, "-")}`}
          >
            {menu.label}
          </button>
        );
      })}

      {activeMenu && openIndex !== null && (
        <div
          key={activeMenu.label}
          id={menuId}
          popover="manual"
          ref={panelRef}
          role="menu"
          aria-label={`${activeMenu.label} menu`}
          onKeyDown={(event) => handleKeyDown(event, openIndex, true)}
          className="notator-popup notator-menu-dropdown"
        >
          {activeMenu.items.map((item, index) =>
            item.separator ? (
              <div
                key={`sep-${index}`}
                role="separator"
                className="notator-menu-separator"
              />
            ) : (
              <button
                key={`${item.label}-${index}`}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`notator-menu-item ${item.disabled ? "notator-menu-item-disabled" : ""}`}
                onClick={() => choose(item)}
                disabled={item.disabled}
                id={`menuitem-${item.label
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/-+$/, "")}`}
              >
                <span className="min-w-0 flex-1 text-left">{item.label}</span>
                {item.suffix && (
                  <span className="ml-3 shrink-0 text-[10px]">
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
