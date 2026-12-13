"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Menu, Search } from "lucide-react";
import { NativeDialog } from "./NativeDialog";
import type { MenuDefinition, MenuItem } from "./MenuBar";

/** Share the live GEM definitions, including disabled states, checks and callbacks. */
export function CommandMenu({ menus }: { menus: MenuDefinition[] }) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<string>();
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const close = () => {
    setOpen(false);
    setGroup(undefined);
    setQuery("");
  };
  const choose = (item: MenuItem) => {
    if (item.disabled || item.separator) return;
    close();
    if (item.href) window.open(item.href, "_blank", "noopener,noreferrer");
    item.onClick?.();
  };

  const results = open
    ? menus.flatMap((menu) => {
        if (!searching && group && group !== menu.label) return [];
        const items = menu.items.filter((item) => {
          if (item.separator) return false;
          const text = [menu.label, item.label, item.suffix].join(" ").toLowerCase();
          return words.every((word) => text.includes(word));
        });
        return items.length ? [{ label: menu.label, items }] : [];
      })
    : [];

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="command-trigger"
        title="Browse or search player commands"
        aria-label="Player menu"
        onClick={() => {
          trigger.current?.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <Menu size={18} aria-hidden />
        <span>Menu</span>
        <Search size={16} aria-hidden />
      </button>
      {open && (
        <NativeDialog
          open
          id="player-commands"
          title="Player menu"
          widthClass="w-[460px]"
          bodyClassName="flex flex-col p-0"
          onClose={close}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <div className="command-search">
            {group && !searching ? (
              <button
                type="button"
                ref={back}
                onClick={() => {
                  setGroup(undefined);
                  requestAnimationFrame(() => {
                    document.getElementById("command-" + group)?.focus();
                  });
                }}
              >
                <ArrowLeft size={17} aria-hidden /> All menus
              </button>
            ) : (
              <label>
                <Search size={17} aria-hidden />
                <input
                  type="search"
                  data-dialog-focus={window.matchMedia("(pointer: fine)").matches || undefined}
                  placeholder="Find a command"
                  aria-label="Find a command"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      e.currentTarget
                        .closest("dialog")
                        ?.querySelector<HTMLButtonElement>(".command-list button:enabled")
                        ?.focus();
                    }
                  }}
                />
              </label>
            )}
          </div>
          <div className="command-list" key={group ?? query}>
            {results.length === 0 && <p role="status">No matching commands</p>}
            {results.map(({ label, items }) =>
              !searching && !group ? (
                <button
                  type="button"
                  key={label}
                  id={"command-" + label}
                  onClick={() => {
                    setGroup(label);
                    requestAnimationFrame(() => back.current?.focus());
                  }}
                >
                  {label}
                  <ChevronRight size={16} aria-hidden />
                </button>
              ) : (
                <section key={label}>
                  <h3>{label}</h3>
                  {items.map((item, index) => (
                    <button
                      key={index}
                      type="button"
                      disabled={item.disabled}
                      onClick={() => choose(item)}
                    >
                      <span>{item.label}</span>
                      {item.suffix && <small>{item.suffix}</small>}
                    </button>
                  ))}
                </section>
              ),
            )}
          </div>
        </NativeDialog>
      )}
    </>
  );
}
