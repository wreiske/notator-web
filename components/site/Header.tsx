"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, useEffect, useId } from "react";
import { ArrowRight, ArrowUpRight, Menu, Search, X } from "lucide-react";
import { Brand } from "./Shared";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { UserMenu } from "@/components/auth/UserMenu";
import { SiteLogin } from "./SiteLogin";
import { useAuth } from "@/lib/auth/AuthContext";
import { search, type SearchItem } from "@/lib/site/search";

const links = [
  ["Features", "/features"],
  ["Demos", "/demos"],
  ["Guides", "/guides"],
  ["Compatibility", "/compatibility"],
  ["Community", "/community"],
];
const more = [
  [".SON to MIDI", "/son-to-midi"],
  ["What’s different", "/whats-new"],
  ["Glossary", "/glossary"],
  ["FAQ", "/faq"],
  ["About", "/about"],
  ["My files", "/files"],
];
let pending: Promise<SearchItem[]> | undefined;
function siteIndex() {
  return (pending ??= fetch("/site-search.json")
    .then((r) => {
      if (!r.ok) throw new Error("Index offline");
      return r.json() as Promise<SearchItem[]>;
    })
    .catch((e) => {
      pending = undefined;
      throw e;
    }));
}
function Find({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<SearchItem[]>();
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState(0);
  const [failed, setFailed] = useState(false);
  const id = useId();
  const results = search(items ?? [], query).slice(0, query ? 24 : 6);
  useEffect(() => {
    const node = ref.current!;
    const opener = document.activeElement;
    node.showModal();
    node.querySelector("input")?.focus();
    siteIndex()
      .then(setItems)
      .catch(() => setFailed(true));
    return () => {
      node.close();
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);
  function move(amount: number) {
    if (!results.length) return;
    const next = (focus + amount + results.length) % results.length;
    setFocus(next);
    document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
  }
  return (
    <dialog
      className="nt-find"
      ref={ref}
      aria-label="Search Notator Online"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <div className="nt-findbar">
          <Search size={22} aria-hidden />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            inputMode="search"
            value={query}
            autoComplete="off"
            placeholder="Search Notator…"
            aria-label="Search guides, tools and demos"
            aria-controls={id}
            aria-activedescendant={results.length ? id + "-" + focus : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setFocus(0);
              document.getElementById(id)?.scrollTo({ top: 0 });
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
              }
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                document.getElementById(id + "-" + focus)?.click();
              }
            }}
          />
          <button type="button" aria-label="Close search" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div className="nt-search-status" role="status">
          {failed
            ? "Search is unavailable. Browse the guides below."
            : !items
              ? "Loading…"
              : !query
                ? "Quick links"
                : results.length
                  ? "Search results"
                  : "No matches. Try “floppy”, “MIDI”, or “cloud”."}
        </div>
        <ul id={id} role="listbox" aria-label="Matching pages">
          {results.map((item, i) => (
            <li key={item.path} role="presentation">
              <Link
                prefetch={false}
                role="option"
                tabIndex={-1}
                aria-selected={i === focus}
                id={id + "-" + i}
                href={item.path}
                onClick={() => {
                  const hash = item.path.split("#")[1];
                  if (hash && item.path.split("#")[0] === window.location.pathname) {
                    window.dispatchEvent(new CustomEvent("notator:find", { detail: hash }));
                  }
                  close();
                }}
                onPointerMove={() => setFocus(i)}
                onFocus={() => setFocus(i)}
              >
                <span>
                  {item.title}
                  <small>{item.section}</small>
                </span>
                <ArrowRight size={18} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        <div className="nt-find-foot">
          <Link href="/guides" prefetch={false} onClick={close}>
            Browse all guides
          </Link>
          <span>↑ ↓ Move &nbsp; ↵ Open &nbsp; Esc Close</span>
        </div>
      </div>
    </dialog>
  );
}
export function Header() {
  const active = usePathname();
  const { isAuthenticated, user, logout } = useAuth();
  const [login, setLogin] = useState(false);
  const [menu, setMenu] = useState(false);
  const [find, setFind] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const close = (event: Event) => {
      if (!nav.current?.contains(event.target as Node)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menu) {
        setMenu(false);
        trigger.current?.focus();
      }
      if (
        login ||
        find ||
        e.isComposing ||
        e.altKey ||
        (e.target instanceof Element &&
          e.target.closest("input, textarea, select, [contenteditable], dialog"))
      )
        return;
      if ((e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) || e.key === "/") {
        e.preventDefault();
        setMenu(false);
        searchButton.current?.focus();
        setFind(true);
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("focusin", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("focusin", close);
      window.removeEventListener("keydown", key);
    };
  }, [menu, login, find]);
  const pages = ([name, path]: string[]) => (
    <Link
      prefetch={false}
      key={path}
      href={path}
      onClick={() => setMenu(false)}
      aria-current={active === path || active.startsWith(path + "/") ? "page" : undefined}
    >
      {name}
    </Link>
  );
  return (
    <>
      <header
        ref={nav}
        className="nt-mast"
        onClick={(e) => {
          if ((e.target as Element).closest("a")) setMenu(false);
        }}
      >
        <div className="nt-container nt-nav">
          <Brand />
          <nav className="nt-pages" aria-label="Main">
            {links.map(pages)}
          </nav>
          <div className="nt-user">
            <button
              type="button"
              className="nt-icon-button"
              ref={searchButton}
              title="Search (⌘ K or Ctrl K)"
              aria-label="Search site"
              aria-keyshortcuts="Meta+k Control+k /"
              onClick={() => {
                setMenu(false);
                setFind(true);
              }}
            >
              <Search size={20} />
            </button>
            <div className="nt-appearance">
              <ThemeSwitcher compact />
            </div>
            <div className="nt-account">
              {isAuthenticated && (
                <Link href="/files" prefetch={false}>
                  My files
                </Link>
              )}
              <UserMenu onLoginClick={() => setLogin(true)} />
            </div>
            <Link className="nt-button nt-ink-button" href="/player" prefetch={false}>
              Open player <ArrowUpRight size={17} strokeWidth={2.2} aria-hidden />
            </Link>
            <button
              type="button"
              ref={trigger}
              id="mobile-menu-toggle"
              aria-expanded={menu}
              aria-controls={id}
              onClick={() => setMenu(!menu)}
              aria-label={menu ? "Close menu" : "Open menu"}
              className="nt-icon-button nt-toggle"
            >
              {menu ? <X size={23} /> : <Menu size={24} />}
            </button>
          </div>
          <nav id={id} hidden={!menu} className="nt-mini-nav" aria-label="Mobile">
            {links.map(pages)}
            {more.map(pages)}
            <Link href="/player" prefetch={false}>
              Open player ↗
            </Link>
            {user && (
              <Link href={"/profile?id=" + encodeURIComponent(user.id)} prefetch={false}>
                My profile
              </Link>
            )}
            <div>
              {user ? (
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    setMenu(false);
                    trigger.current?.focus();
                  }}
                >
                  Sign out
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLogin(true);
                    setMenu(false);
                    trigger.current?.focus();
                  }}
                >
                  Sign in
                </button>
              )}
              <ThemeSwitcher />
            </div>
          </nav>
        </div>
      </header>
      {login && <SiteLogin onClose={() => setLogin(false)} />}
      {find && <Find close={() => setFind(false)} />}
    </>
  );
}
