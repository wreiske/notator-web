"use client";

import { Check, ChevronDown, Monitor, Moon, Sun } from "lucide-react";
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useAnchoredPopup } from "./useAnchoredPopup";

const themes = {
  system: { label: "System", Icon: Monitor },
  light: { label: "Light", Icon: Sun },
  dark: { label: "Dark", Icon: Moon },
} as const;
type Preference = keyof typeof themes;
type Theme = Exclude<Preference, "system">;
const key = "notator.theme";
const media = "(prefers-color-scheme: dark)";

const ThemeContext = createContext<{
  preference: Preference;
  resolvedTheme: Theme;
  changeTheme: (value: Preference) => void;
}>({ preference: "system", resolvedTheme: "dark", changeTheme: () => {} });

function subscribe(listener: () => void) {
  const system = window.matchMedia(media);
  system.addEventListener("change", listener);
  return () => system.removeEventListener("change", listener);
}

function getSystemTheme(): Theme | null {
  return window.matchMedia(media).matches ? "dark" : "light";
}

function readPreference(): Preference {
  if (typeof window === "undefined") return "system";
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark") return value;
  } catch {
    /* Storage may be unavailable in a private window. */
  }
  return "system";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<Preference>(readPreference);
  const system = useSyncExternalStore(subscribe, getSystemTheme, () => null);
  // Hydrate the same markup as the static export without overriding the pre-paint theme.
  const selected = system === null ? "system" : preference;
  const resolvedTheme = selected === "system" ? (system ?? "dark") : selected;
  useLayoutEffect(() => {
    const update = (event: StorageEvent) => {
      if (!event.key || event.key === key) setPreference(readPreference());
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  useLayoutEffect(() => {
    if (system) document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme, system]);

  function changeTheme(next: Preference) {
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Still work in this tab. */
    }
    setPreference(next);
  }
  return (
    <ThemeContext.Provider
      value={{ preference: selected, resolvedTheme, changeTheme }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { preference, changeTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { rootRef, panelRef } = useAnchoredPopup(
    open ? 1 : null,
    () => setOpen(false),
    "end",
  );
  const id = useId();
  const { Icon, label } = themes[preference];
  useLayoutEffect(() => {
    if (open)
      panelRef.current
        ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
        ?.focus({ preventScroll: true });
  }, [open, panelRef]);
  return (
    <div
      className="shrink-0 font-sans"
      ref={rootRef}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (
          !open ||
          !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
        )
          return;
        event.preventDefault();
        const buttons = Array.from(
          panelRef.current!.querySelectorAll("button"),
        );
        const index = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) %
                buttons.length;
        buttons[next]?.focus();
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        ref={trigger}
        aria-controls={open ? id : undefined}
        aria-label={"Theme, " + label}
        title={"Theme · " + label}
        onClick={() => setOpen(!open)}
        className={
          "inline-flex items-center justify-center gap-1 rounded-md text-notator-text-muted hover:text-notator-text hover:bg-notator-surface-hover aria-expanded:bg-notator-surface-active " +
          (compact ? "size-7" : "h-9 px-2")
        }
      >
        <Icon size={compact ? 15 : 17} />
        {!compact && <ChevronDown className="hidden sm:block" size={13} />}
      </button>
      {open && (
        <div
          id={id}
          role="group"
          aria-label="Appearance"
          ref={panelRef}
          popover="manual"
          className="notator-popup w-44 p-1.5"
        >
          <p className="px-2.5 py-1.5 text-xs font-medium text-notator-text-dim">
            Appearance
          </p>
          {(Object.keys(themes) as Preference[]).map((value) => {
            const { Icon, label } = themes[value];
            return (
              <button
                key={value}
                type="button"
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm font-medium hover:bg-notator-surface-hover aria-pressed:text-notator-accent aria-pressed:bg-notator-accent/10"
                aria-pressed={value === preference}
                onClick={() => {
                  changeTheme(value);
                  setOpen(false);
                  trigger.current?.focus({ preventScroll: true });
                }}
              >
                <Icon size={16} />
                {label}
                {value === preference && (
                  <Check size={15} className="ml-auto" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
