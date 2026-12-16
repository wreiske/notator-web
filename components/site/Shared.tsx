import { logoPath } from "@/lib/site/brand";
import artwork from "@/lib/site/artwork.json";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, Play } from "lucide-react";
import { absolute, brand, origin, shareImageUrl, source } from "@/lib/site/meta";

export type ObjectArt = "disk" | "keys" | "score" | "midi" | "cloud" | "listen";
export function Illustration({ art, intro = false }: { art: ObjectArt; intro?: boolean }) {
  const fallback = "/studio/art/" + art + ".webp";
  const sizes = intro ? "(max-width: 760px) 21.12vw, clamp(178px, 19vw, 263px)" : "auto, 220px";
  return (
    <picture className="nt-spot">
      {/* Match the hidden intro in sections.css. The inline transparent pixel
          skips the request even during preload and switches back on rotation. */}
      {intro && (
        <source
          media="(max-width: 580px)"
          srcSet="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
        />
      )}
      <source type="image/avif" srcSet={artwork[art]} sizes={sizes} />
      {/* The lazy image itself needs sizes="auto" for its picture sources
          to select candidates from the rendered width of each card. */}
      <img
        loading={intro ? "eager" : "lazy"}
        fetchPriority={intro ? "high" : undefined}
        decoding="async"
        src={fallback}
        srcSet={fallback + " 480w"}
        sizes={sizes}
        width={480}
        height={480}
        alt=""
      />
    </picture>
  );
}

export function Brand() {
  return (
    <Link href="/" prefetch={false} className="nt-brand" aria-label="Notator Online home">
      <svg width="40" height="36" viewBox="0 0 40 36" aria-hidden="true" fill="currentColor">
        <path d={logoPath} />
      </svg>
      <span>
        Notator <span>Online</span>
      </span>
    </Link>
  );
}

export function Kicker({ children }: { children: ReactNode }) {
  return (
    <div className="nt-label">
      <i aria-hidden="true" />
      {children}
    </div>
  );
}
export function ArrowLink({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link prefetch={false} className={"nt-link " + className} href={href}>
      {children} <ArrowRight size={18} aria-hidden />
    </Link>
  );
}
export function OpenPlayer({
  href = "/player",
  children = "Open player",
  id,
}: {
  href?: string;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <Link id={id} className="nt-button nt-action" href={href} prefetch={false}>
      <Play size={17} strokeWidth={2} fill="currentColor" aria-hidden />
      {children}
    </Link>
  );
}
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
export function SiteData() {
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            "@id": origin + "/#team",
            name: brand,
            url: origin,
            logo: absolute("/studio/mark.png"),
            sameAs: [source],
          },
          {
            "@type": "WebSite",
            "@id": origin + "/#site",
            name: brand,
            url: origin,
            inLanguage: "en",
            publisher: { "@id": origin + "/#team" },
          },
          {
            "@type": "WebApplication",
            "@id": origin + "/#app",
            name: brand,
            alternateName: ["Notator .SON to MIDI Converter", "Atari ST .SON Player"],
            url: absolute("/player"),
            applicationCategory: "MultimediaApplication",
            operatingSystem: "Web browser",
            isAccessibleForFree: true,
            description:
              "Play, edit, and convert Atari ST C-Lab Notator SL and Creator .SON, .BON, and .ST disk files to Standard MIDI (.MID) in your browser. Includes a built-in GM synthesizer, Web MIDI routing, score editor, and private drive.",
            image: shareImageUrl("/"),
            offers: {
              "@type": "Offer",
              name: "Free player, MIDI converter and 20 MB personal storage",
              price: 0,
              priceCurrency: "USD",
            },
            featureList: [
              "Convert Atari ST .SON to Standard MIDI (.MID)",
              "DAW-ready multitrack MIDI export (Logic, Cubase, Ableton, Reaper, Reason)",
              "Import Standard MIDI (.MID) to .SON",
              "Local .SON and .BON playback",
              "Atari .ST floppy disk image reader",
              "Auto Map General MIDI assignment",
              "Web MIDI 6-port input and output",
              "Score editor, SVG, GEM and PDF printing",
              "Shared drives and revision history",
            ],
            publisher: { "@id": origin + "/#team" },
          },
        ],
      }}
    />
  );
}
export function Breadcrumbs({ items }: { items: [string, string][] }) {
  const crumbs = [["Home", "/"], ...items];
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: crumbs.map(([name, url], i) => ({
            "@type": "ListItem",
            position: i + 1,
            name,
            item: absolute(url),
          })),
        }}
      />
      <nav className="nt-crumbs" aria-label="Breadcrumb">
        {crumbs.map(([label, path], i) =>
          i === crumbs.length - 1 ? (
            <span key={path} aria-current="page">
              {label}
            </span>
          ) : (
            <span key={path}>
              <Link prefetch={false} href={path}>
                {label}
              </Link>
              <ChevronRight size={13} aria-hidden />
            </span>
          ),
        )}
      </nav>
    </>
  );
}
export function PageIntro({
  title,
  heading,
  description,
  path,
  art,
  children,
  parent,
}: {
  title: string;
  heading?: ReactNode;
  description: string;
  path: string;
  art?: ObjectArt;
  children?: ReactNode;
  parent?: [string, string];
}) {
  return (
    <header className="nt-page-intro nt-container">
      <Breadcrumbs items={parent ? [parent, [title, path]] : [[title, path]]} />
      <div className="nt-intro-main">
        <div>
          <h1>{heading ?? title}</h1>
          <p>{description}</p>
          {children}
        </div>
        {art && <Illustration art={art} intro />}
      </div>
    </header>
  );
}
export function PageEnd({
  title = "Ready to play?",
  description = "Start with a demo or open a file on your device.",
  demo,
}: {
  title?: string;
  description?: string;
  demo?: string;
}) {
  return (
    <section className="nt-container nt-end">
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      <div className="nt-actions">
        <OpenPlayer href={demo ? "/player?demo=" + demo : "/player"}>
          {demo ? "Try the demo" : "Open player"}
        </OpenPlayer>
        {demo ? (
          <ArrowLink href="/demos">All demo files</ArrowLink>
        ) : (
          <ArrowLink href="/guides">All guides</ArrowLink>
        )}
      </div>
    </section>
  );
}
