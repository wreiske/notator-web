"use client";

import { useState, useRef, useId, type KeyboardEvent } from "react";
import { CircleUserRound, Folder, Globe, LogOut } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/AuthContext";
import type { UserPublic } from "@/lib/auth/api";
import { useAnchoredPopup } from "@/components/ui/useAnchoredPopup";

const itemClass =
  "flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-md px-3 text-left text-sm font-medium hover:bg-notator-surface-hover focus-visible:bg-notator-surface-hover";

function AccountMenu({ user }: { user: UserPublic }) {
  const { logout } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const { rootRef, panelRef } = useAnchoredPopup(
    isOpen ? menuId : null,
    () => setIsOpen(false),
    "end",
  );

  const name =
    user.display_name?.trim() || user.email?.split("@")[0] || "Notator member";
  const initials = (
    name.includes(" ")
      ? name
          .split(/\s+/)
          .map((word) => word[0])
          .join("")
      : name
  )
    .slice(0, 2)
    .toUpperCase();
  const links = [
    { href: "/files", title: "My files", id: "user-menu-files", Icon: Folder },
    {
      href: `/profile?id=${encodeURIComponent(user.id)}`,
      title: "My profile",
      id: "user-menu-profile",
      Icon: CircleUserRound,
    },
    {
      href: "/community",
      title: "Community",
      id: "user-menu-community",
      Icon: Globe,
    },
  ];

  // A disclosure with native links keeps Tab, modifier clicks, and link menus.
  function handleKeys(event: KeyboardEvent) {
    const { key } = event;
    if (isOpen || key === "Tab") event.stopPropagation();
    if (
      key !== "ArrowDown" &&
      key !== "ArrowUp" &&
      !(isOpen && (key === "Home" || key === "End"))
    )
      return;
    event.preventDefault();
    setIsOpen(true);
    requestAnimationFrame(() => {
      const items = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>("a,button") ?? [],
      );
      const current = items.indexOf(document.activeElement as HTMLElement);
      if (key === "Home") items[0]?.focus();
      else if (key === "End" || (key === "ArrowUp" && current < 0))
        items.at(-1)?.focus();
      else
        items[
          (current + (key === "ArrowUp" ? -1 : 1) + items.length) % items.length
        ]?.focus();
    });
  }

  return (
    <div
      ref={rootRef}
      className="shrink-0"
      id="user-menu"
      onKeyDown={handleKeys}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => {
          trigger.current?.focus({ preventScroll: true });
          setIsOpen((open) => !open);
        }}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-notator-accent/60 bg-notator-accent/15 text-xs font-bold text-notator-accent hover:bg-notator-accent/25 aria-expanded:border-notator-accent aria-expanded:bg-notator-surface-active"
        id="user-menu-trigger"
        title={name}
        aria-label="Account menu"
        aria-controls={isOpen ? menuId : undefined}
        aria-expanded={isOpen}
      >
        {initials}
      </button>
      {isOpen && (
        <div
          ref={panelRef}
          popover="manual"
          id={menuId}
          className="notator-popup w-64 p-1.5 font-sans text-notator-text"
        >
          <div className="mb-1 border-b border-notator-border px-3 py-2.5">
            <div className="truncate text-sm font-semibold" title={name}>
              {name}
            </div>
            {user.email && (
              <div className="wrap-anywhere text-xs text-notator-text-muted">
                {user.email}
              </div>
            )}
          </div>
          {links.map((link) => (
            <Link
              key={link.id}
              href={link.href}
              className={itemClass}
              onClick={() => setIsOpen(false)}
              id={link.id}
            >
              <link.Icon
                aria-hidden="true"
                size={16}
                className="text-notator-text-muted"
              />
              {link.title}
            </Link>
          ))}
          <div className="my-1 border-t border-notator-border" />
          <button
            type="button"
            className={`${itemClass} text-notator-red`}
            onClick={() => {
              setIsOpen(false);
              void logout();
            }}
            id="user-menu-logout"
          >
            <LogOut aria-hidden="true" size={16} />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function UserMenu({ onLoginClick }: { onLoginClick: () => void }) {
  const { user, isLoading } = useAuth();
  if (isLoading)
    return (
      <span
        aria-label="Checking sign-in"
        role="status"
        className="h-8 w-8 animate-pulse rounded-full bg-notator-surface"
      />
    );
  if (user) return <AccountMenu user={user} />;
  return (
    <button
      type="button"
      onClick={onLoginClick}
      className="min-h-8 cursor-pointer whitespace-nowrap rounded-md border border-notator-accent/60 bg-notator-accent/10 px-2.5 text-xs font-semibold text-notator-accent hover:bg-notator-accent/20"
      id="login-trigger-btn"
      title="Sign in or create a free account"
    >
      Sign in
    </button>
  );
}
