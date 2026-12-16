import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ArrowLink, Illustration, Kicker } from "./Shared";

const paths = [
  {
    name: "Convert .SON to MIDI",
    href: "/son-to-midi",
    art: "disk",
    sub: ".SON to .MID converter",
    body: "Turn Atari ST Notator SL and Creator .SON, .BON, or .ST disk files into DAW-ready Standard MIDI (.MID) locally in your browser.",
  },
  {
    name: "Open your first song",
    href: "/guides/getting-started",
    art: "listen",
    sub: "Getting started",
    body: "Drop in an old .SON file or try a demo. Learn the transport, Auto Map sounds, and hear the first few bars.",
  },
  {
    name: "Connect your MIDI gear",
    href: "/guides/connect-midi",
    art: "midi",
    sub: "MIDI setup",
    body: "Play a hardware synth, route a 6-port studio, and check which channels you’re hearing.",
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
