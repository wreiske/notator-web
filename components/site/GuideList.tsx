"use client";

import { useRef, useState } from "react";
import { ArrowUpRight, Search, X } from "lucide-react";
import Link from "next/link";
import type { asCard } from "@/lib/site/guides";
import { topics } from "@/lib/site/types";
import { search } from "@/lib/site/search";
import { Illustration } from "./Shared";

const all = "All topics";
export function GuideList({ items }: { items: ReturnType<typeof asCard>[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>(all);
  const ref = useRef<HTMLInputElement>(null);
  const results = search(filter === all ? items : items.filter((c) => c.section === filter), query);
  const groups = query.trim() ? ["Results"] : topics;
  const count = results.length + " guide" + (results.length === 1 ? "" : "s");
  const reset = () => {
    setFilter(all);
    setQuery("");
    ref.current?.focus();
  };
  return (
    <div className="nt-container nt-index">
      <div className="nt-browse">
        <div className="nt-filter">
          <Search size={21} aria-hidden />
          <input
            type="search"
            aria-label="Search guides"
            ref={ref}
            value={query}
            placeholder="Search by task, instrument or file type"
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              onClick={() => {
                setQuery("");
                ref.current?.focus();
              }}
              aria-label="Clear guide search"
            >
              <X size={19} aria-hidden />
            </button>
          )}
          <span role="status">{count}</span>
        </div>
        <div className="nt-chips" role="group" aria-label="Filter by topic">
          {[all, ...topics].map((t) => (
            <button key={t} aria-pressed={t === filter} onClick={() => setFilter(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>
      {groups.map((topic) => {
        const list = topic === "Results" ? results : results.filter((c) => c.section === topic);
        return list.length ? (
          <section className="nt-catalog" key={topic}>
            <div>
              <h2>{topic}</h2>
              <Illustration art={list[0].art} />
            </div>
            <ul>
              {list.map((g) => (
                <li key={g.path}>
                  <Link prefetch={false} href={g.path}>
                    <div>
                      <h3>{g.title}</h3>
                      <p>{g.summary}</p>
                    </div>
                    <span>
                      {g.minutes} min <ArrowUpRight size={19} aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })}
      {!results.length && (
        <div className="nt-empty">
          <h2>No matching guides</h2>
          <p>Try a shorter phrase like “disk”, “MIDI” or “record”.</p>
          <button className="nt-button nt-soft" onClick={reset}>
            Show all guides
          </button>
        </div>
      )}
    </div>
  );
}
