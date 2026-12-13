import { logoPath } from "@/lib/site/brand";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, Play } from "lucide-react";
import { absolute, brand, origin, source } from "@/lib/site/meta";

export type ObjectArt = "disk" | "keys" | "score" | "midi" | "cloud" | "listen";
export function Illustration({ art, intro = false }: { art: ObjectArt; intro?: boolean }) {
  const source = "/studio/art/" + art;
  return (
    <picture className="nt-spot">
      <source
        type="image/avif"
        srcSet={`${source}-240.avif 240w, ${source}-360.avif 360w, ${source}.avif 480w`}
        sizes={intro ? "(max-width: 580px) 1px, clamp(178px, 19vw, 263px)" : "auto, 220px"}
      />
      {/* The artwork is already sized and encoded at build time. */}
      <img
        loading={intro ? "eager" : "lazy"}
        decoding="async"
        src={source + ".webp"}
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
            url: absolute("/player"),
            applicationCategory: "MultimediaApplication",
            operatingSystem: "Web browser",
            isAccessibleForFree: true,
            description:
              "Play and edit Atari ST Notator SL and Creator .SON files in a browser. Use a built-in synthesizer or Web MIDI, prepare scores and save versions in a private drive.",
            image: absolute("/studio/notator-online.jpg"),
            offers: {
              "@type": "Offer",
              name: "Free player and 20 MB personal storage",
              price: 0,
              priceCurrency: "USD",
            },
            featureList: [
              "Local .SON and .BON playback",
              "Atari .ST disk image reader",
              "Auto Map",
              "Web MIDI input and output",
              "MIDI export",
              "Score editor and printing",
              "Shared drives",
              "Revision history",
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
