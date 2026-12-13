"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BookOpen, Folder, Globe, Menu, Music2, X } from "lucide-react";
import { NotatorMark } from "./NotatorMark";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { UserMenu } from "@/components/auth/UserMenu";
import { useAnchoredPopup } from "./useAnchoredPopup";

const links = [
  { href: "/player", label: "Player", Icon: Music2, page: "player" },
  { href: "/community", label: "Community", Icon: Globe, page: "community" },
  { href: "/files", label: "My Files", Icon: Folder, page: "files" },
  { href: "/guides", label: "Guides", Icon: BookOpen, page: "guides" },
  {
    href: "https://github.com/wreiske/notator-web",
    label: "GitHub",
    Icon: ArrowUpRight,
    page: "github",
  },
];

export function MobileNav({
  onLoginClick,
  activePage,
}: {
  onLoginClick: () => void;
  activePage?: "home" | "player" | "community" | "files";
}) {
  const [open, setOpen] = useState(false);
  const { rootRef, panelRef } = useAnchoredPopup(
    open ? 1 : null,
    () => setOpen(false),
    "end",
  );
  const id = useId();
  const navigation = links.map(({ href, label, Icon, page }) => (
    <Link
      key={href}
      prefetch={false}
      href={href}
      aria-current={activePage === page ? "page" : undefined}
      onClick={() => setOpen(false)}
      className="flex items-center gap-2 rounded-md px-3 py-2.5 text-sm font-medium text-notator-text-muted hover:bg-notator-surface-hover hover:text-notator-text aria-[current=page]:bg-notator-accent/10 aria-[current=page]:text-notator-accent min-[870px]:py-2"
      {...(page === "github"
        ? { target: "_blank", rel: "noopener noreferrer" }
        : {})}
    >
      <Icon size={16} className="min-[870px]:hidden" />
      {label}
      {page === "github" && (
        <ArrowUpRight size={13} className="hidden min-[870px]:block" />
      )}
    </Link>
  ));
  return (
    <nav
      aria-label="Main"
      className="border-b border-notator-border bg-notator-panel px-3 font-sans sm:px-6"
    >
      <div className="mx-auto flex min-h-15 max-w-[71rem] items-center gap-1 sm:gap-3">
        <Link
          href="/"
          prefetch={false}
          className="mr-auto flex items-center gap-2 text-[15px] font-semibold tracking-tight"
          aria-label="Notator Online home"
        >
          <NotatorMark size={30} />
          <span>
            Notator<span className="max-[360px]:hidden"> Online</span>
          </span>
        </Link>
        <div className="mr-1 hidden items-center gap-1 border-r border-notator-border pr-4 min-[870px]:flex">
          {navigation}
        </div>
        <ThemeSwitcher />
        <UserMenu onLoginClick={onLoginClick} />
        <div className="min-[870px]:hidden" ref={rootRef}>
          <button
            className="flex size-10 items-center justify-center rounded-md text-notator-text-muted hover:bg-notator-surface-hover"
            aria-label="Toggle menu"
            id="mobile-menu-toggle"
            aria-controls={open ? id : undefined}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
          {open && (
            <div
              popover="manual"
              className="notator-popup w-60 p-2"
              id={id}
              ref={panelRef}
            >
              {navigation}
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
