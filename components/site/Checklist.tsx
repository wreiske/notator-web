"use client";
import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Link2,
  CircleCheck,
  FlaskConical,
  CircleDashed,
  CircleHelp,
  Search,
  X,
} from "lucide-react";
import {
  checklist,
  checkId,
  checkCount,
  statusNames,
  statusMeaning,
  type Status,
} from "@/lib/site/checklist";
import { normalize } from "@/lib/site/search";
import { ArrowLink } from "./Shared";

const symbols = {
  checked: CircleCheck,
  tested: FlaskConical,
  partial: CircleDashed,
  open: CircleHelp,
};
function Badge({ status }: { status: Status }) {
  const Icon = symbols[status];
  return (
    <span className={"nt-badge nt-" + status}>
      <Icon aria-hidden size={17} strokeWidth={2} /> {statusNames[status]}
    </span>
  );
}
function Filter({
  active,
  choose,
  children,
}: {
  active: boolean;
  choose: () => void;
  children: ReactNode;
}) {
  return (
    <button aria-pressed={active} type="button" onClick={choose}>
      {children}
    </button>
  );
}
export function Checklist() {
  const [needle, change] = useState("");
  const [filter, set] = useState<Status | "all">("all");
  // Search may link to a row that an active filter removed from this page.
  useEffect(() => {
    if (!needle && filter === "all") return;
    function reveal(event: Event) {
      const hash = event instanceof CustomEvent ? event.detail : window.location.hash.slice(1);
      if (!hash || document.getElementById(hash)) return;
      if (
        !checklist.some(
          (area) => area.id === hash || area.rows.some((row) => checkId(row) === hash),
        )
      )
        return;
      set("all");
      change("");
      requestAnimationFrame(() =>
        document.getElementById(hash)?.scrollIntoView({ block: "start" }),
      );
    }
    window.addEventListener("hashchange", reveal);
    window.addEventListener("notator:find", reveal);
    return () => {
      window.removeEventListener("hashchange", reveal);
      window.removeEventListener("notator:find", reveal);
    };
  }, [needle, filter]);
  const tokens = normalize(needle).split(" ");
  const filtered = checklist
    .map((area) => ({
      ...area,
      rows: area.rows.filter((row) => {
        if (filter !== "all" && filter !== row.status) return false;
        const text = normalize(
          [area.title, row.name, row.detail, statusNames[row.status]].join(" "),
        );
        return tokens.every((t) => text.includes(t));
      }),
    }))
    .filter((area) => area.rows.length);
  const matches = filtered.reduce((sum, area) => sum + area.rows.length, 0);
  return (
    <div className="nt-container nt-audit">
      <div className="nt-browse" id="checklist">
        <div className="nt-filter">
          <Search size={21} aria-hidden />
          <input
            type="search"
            aria-label="Search the compatibility checklist"
            value={needle}
            placeholder="Find a feature or instrument"
            onChange={(e) => change(e.target.value)}
          />
          {needle && (
            <button onClick={() => change("")} aria-label="Clear checklist search">
              <X size={19} aria-hidden />
            </button>
          )}
          <span role="status">
            {matches} of {checkCount} checks
          </span>
        </div>
        <div className="nt-check-filters" role="group" aria-label="Filter checks by evidence">
          <Filter active={filter === "all"} choose={() => set("all")}>
            All checks
          </Filter>
          {(Object.keys(statusNames) as Status[]).map((status) => (
            <Filter
              key={status}
              active={filter === status}
              choose={() => set(status === filter ? "all" : status)}
            >
              <Badge status={status} />
            </Filter>
          ))}
        </div>
        <p className="nt-explanation" aria-live="polite">
          {filter === "all"
            ? "Select a status to filter. Link to a check by its badge, or open the test notes with the arrow."
            : statusMeaning[filter]}
        </p>
      </div>
      {!matches ? (
        <div className="nt-empty">
          <h2>No matching checks</h2>
          <p>Clear the filter or try “MIDI”, “voice” or “groove”.</p>
          <button
            className="nt-button nt-soft"
            onClick={() => {
              change("");
              set("all");
            }}
          >
            Show all checks
          </button>
        </div>
      ) : (
        <div className="nt-register">
          <nav aria-label="Checklist sections">
            {filtered.map((c) => (
              <a key={c.id} href={"#" + c.id}>
                {c.title}
                <span>{c.rows.length}</span>
              </a>
            ))}
            <a href="#checklist">Back to filters ↑</a>
          </nav>
          <div>
            {filtered.map(({ id, title, description, rows, guide }) => (
              <section key={id} id={id}>
                <h2>{title}</h2>
                <p>{description}</p>
                <ul>
                  {rows.map((row) => (
                    <li key={row.name} id={checkId(row)}>
                      <a
                        className="nt-result-link"
                        href={"#" + checkId(row)}
                        aria-label={statusNames[row.status] + " · Link to " + row.name}
                        title="Link to this check"
                      >
                        <Badge status={row.status} />
                        <Link2 size={14} aria-hidden />
                      </a>
                      <div>
                        <h3>
                          <a href={row.reference}>
                            {row.name}
                            <ArrowUpRight size={16} aria-hidden />
                            <span className="sr-only"> — test notes</span>
                          </a>
                        </h3>
                        <p>{row.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <div>
                  <ArrowLink href={"/guides/" + guide}>
                    {title === "Hardware" ? "MIDI" : title} guide
                  </ArrowLink>
                  <a href="#checklist">Filters ↑</a>
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
