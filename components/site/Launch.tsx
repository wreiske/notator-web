import Link from "next/link";
import { logoPath } from "@/lib/site/brand";

const content = {
  player: {
    title: "Notator .SON player",
    summary:
      "Play and edit Notator SL and Creator songs from the Atari ST. Open a local file or a saved project, choose the built-in synth or MIDI gear and follow the score.",
    status: "Loading the sequencer…",
    links: [
      ["Getting started", "/guides/getting-started"],
      ["Demo songs", "/demos"],
    ],
  },
  community: {
    title: "Notator community",
    summary:
      "Explore public songs, read the stories behind the recordings and discover the hardware other musicians used. Publish a version of your song when you’re ready.",
    status: "Loading community songs…",
    links: [
      ["How to publish", "/guides/publish-song"],
      ["My files", "/files"],
    ],
  },
  missing: {
    title: "Page not found",
    summary:
      "This address doesn’t lead to a song or a page. Open the player, look through your library or find an article in the guides.",
    status: "404",
    links: [
      ["Open player", "/player"],
      ["My files", "/files"],
      ["Guides", "/guides"],
    ],
  },
};

export function Launch({ page }: { page: keyof typeof content }) {
  const { title, summary, status, links } = content[page];
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-notator-bg-deep p-7 font-sans">
      <div className="max-w-xl">
        <Link
          href="/"
          prefetch={false}
          className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-notator-text"
        >
          <svg width="31" height="29" viewBox="0 0 40 36" aria-hidden="true" fill="#fc5722">
            <path d={logoPath} />
          </svg>
          Notator Online
        </Link>
        <h1 className="mt-7 text-4xl leading-tight font-semibold tracking-tight text-notator-text">
          {title}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-notator-text-muted">{summary}</p>
        <p role="status" className="mt-6 font-mono text-sm text-notator-text-muted">
          {status}
        </p>
        {page !== "missing" && (
          <noscript>
            Enable JavaScript to use this part of the site. The guides are available without it.
          </noscript>
        )}
        <nav
          aria-label="Explore Notator"
          className="mt-5 flex flex-wrap gap-5 text-sm text-notator-accent"
        >
          {links.map(([name, path]) => (
            <Link href={path} key={path} prefetch={false} className="underline underline-offset-4">
              {name}
            </Link>
          ))}
        </nav>
      </div>
    </main>
  );
}
