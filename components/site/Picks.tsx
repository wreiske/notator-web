import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ArrowLink, Illustration, Kicker } from "./Shared";

const paths = [
  {
    name: "Open your first song",
    href: "/guides/getting-started",
    art: "disk",
    sub: "Getting started",
    body: "Find an old .SON file or try a demo. Learn the transport and hear the first few bars.",
  },
  {
    name: "Connect your MIDI gear",
    href: "/guides/connect-midi",
    art: "midi",
    sub: "MIDI setup",
    body: "Play a hardware synth, route a keyboard, and check which channels you’re hearing.",
  },
  {
    name: "Share a private drive",
    href: "/guides/share-a-drive",
    art: "cloud",
    sub: "Collaboration",
    body: "Invite a bandmate to listen or edit, follow playback together, and save revisions.",
  },
] as const;

export function Picks() {
  return (
    <section className="nt-section nt-container">
      <div className="nt-section-head">
        <div>
          <Kicker>Guides</Kicker>
          <h2>Find your starting point.</h2>
        </div>
        <ArrowLink href="/guides">Browse all guides</ArrowLink>
      </div>
      <div className="nt-picks">
        {paths.map(({ name, href, art, sub, body }) => (
          <Link className="nt-pick" key={href} href={href} prefetch={false}>
            <div className="nt-artbox">
              <Illustration art={art} />
            </div>
            <div>
              <div className="nt-tag">{sub}</div>
              <h3>
                {name}
                <ArrowUpRight size={22} aria-hidden />
              </h3>
              <p>{body}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
