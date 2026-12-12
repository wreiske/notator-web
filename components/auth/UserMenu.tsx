"use client";

import { useState, useRef, useEffect, useId } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/AuthContext";
import type { UserPublic } from "@/lib/auth/api";

const itemClass =
  "flex min-h-10 w-full cursor-pointer items-center rounded px-3 text-left text-sm font-medium hover:bg-notator-surface-hover focus-visible:bg-notator-surface-hover";

function AccountMenu({ user }: { user: UserPublic }) {
  const { logout } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!isOpen) return;
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [isOpen]);

  const name = user.display_name || "Notator member";
  const initials = name.slice(0, 2).toUpperCase();
  const links = [
    { href: "/files", title: "My files", id: "user-menu-files" },
    {
      href: `/profile?id=${encodeURIComponent(user.id)}`,
      title: "My profile",
      id: "user-menu-profile",
    },
    { href: "/community", title: "Community", id: "user-menu-community" },
  ];

  return (
    <div
      ref={container}
      className="relative"
      id="user-menu"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          setIsOpen(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (isOpen && e.key === "Escape") {
          setIsOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-notator-accent/60 bg-notator-accent/15 text-xs font-bold text-notator-accent hover:bg-notator-accent/25"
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
          id={menuId}
          className="absolute right-0 top-full z-100 mt-1 w-60 max-w-[calc(100vw-5rem)] rounded-lg border border-notator-border-bright bg-notator-panel p-1 font-sans text-notator-text shadow-xl"
        >
          <div className="mb-1 border-b border-notator-border px-3 py-2.5">
            <div className="truncate text-sm font-semibold">{name}</div>
            <div className="truncate text-xs text-notator-text-muted">
              {user.email}
            </div>
          </div>
          {links.map((link) => (
            <Link
              key={link.id}
              href={link.href}
              className={itemClass}
              onClick={() => setIsOpen(false)}
              id={link.id}
            >
              {link.title}
            </Link>
          ))}
          <div className="my-1 border-t border-notator-border" />
          <button
            type="button"
            className={`${itemClass} text-notator-red`}
            onClick={logout}
            id="user-menu-logout"
          >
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
