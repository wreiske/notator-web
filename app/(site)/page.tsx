import Link from "next/link";
import { ArrowRight, Check, ArrowUpRight, Cloud, Users, History, CircleCheck } from "lucide-react";
import {
  ArrowLink,
  Kicker,
  OpenPlayer,
  PageEnd,
  SiteData,
  Illustration,
} from "@/components/site/Shared";
import { Listen } from "@/components/site/Listen";
import { CommunitySongs, DriveLink } from "@/components/site/Community";
import { Picks } from "@/components/site/Picks";
import { meta } from "@/lib/site/meta";
import artwork from "@/lib/site/artwork.json";

export const metadata = meta("/");

// Match .nt-machine in site.css. The 52% desktop column sits inside
// the two page gutters. On phones the illustration uses the whole row.
const machineSizes = [
  "(max-width: 510px) 88vw",
  "(max-width: 760px) min(86.24vw, 465px)",
  "(max-width: 1160px) 47.32vw",
  "min(45.032vw, 644.8px)",
].join(", ");

export default function HomePage() {
  return (
    <>
      <SiteData />
      <div className="nt-container nt-opening">
        <section className="nt-hero" aria-labelledby="studio-heading">
          <div className="nt-lede">
            <Kicker>MIDI sequencer, .SON converter &amp; score editor</Kicker>
            <h1 id="studio-heading">
              Your Atari ST <br />
              studio,{" "}
              <em>
                online.
                <svg aria-hidden="true" viewBox="0 0 260 21" preserveAspectRatio="none">
                  <path d="M3 14Q111 -3 253 10Q257 11 256 14C193 8 101 6 6 20Q0 21 3 14Z" />
                </svg>
              </em>
            </h1>
            <p>
              Play, edit, and convert original C-Lab Notator SL and Creator <strong>.SON</strong>{" "}
              files to Standard MIDI (<strong>.MID</strong>) in your browser. Open{" "}
              <strong>.ST</strong> disk images, use built-in sounds, or connect MIDI gear.
            </p>
            <div className="nt-actions">
              <OpenPlayer id="cta-open-player" />
              <Link href="/son-to-midi" prefetch={false} className="nt-button nt-soft">
                <ArrowRight size={19} aria-hidden />
                Convert .SON to MIDI
              </Link>
            </div>
            <p className="nt-trust">
              <CircleCheck size={16} aria-hidden />
              Free to use. No install or sign-in required.
            </p>
          </div>
          <picture className="nt-machine">
            <source type="image/avif" srcSet={artwork.atari} sizes={machineSizes} />
            <img
              src={artwork.atariWebp.src}
              srcSet={artwork.atariWebp.srcSet}
              sizes={machineSizes}
              width={1440}
              height={1080}
              fetchPriority="high"
              alt="Atari 1040ST with a floppy disk and MIDI cable. Its monitor shows Notator 3.21 with a musical score below the arrangement."
            />
          </picture>
          {/* Recolor the isolated notes and stars in the transparent margins
              of the 4:3 artwork. Both themes share one image download. */}
          <svg width="0" height="0" aria-hidden="true" className="absolute">
            <defs>
              <filter id="studio-accents" primitiveUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
                <feFlood floodColor="#f3e4c6" result="paper" />
                <feComposite in="paper" in2="SourceAlpha" operator="in"
                  x=".07" y=".29" width=".071" height=".12" result="left-note" />
                <feComposite in="paper" in2="SourceAlpha" operator="in"
                  x=".115" y=".20" width=".031" height=".075" result="upper-star" />
                <feComposite in="paper" in2="SourceAlpha" operator="in"
                  x=".12" y=".393" width=".032" height=".073" result="lower-star" />
                {/* Follow the two star tips without picking up the rim of the orange disc. */}
                <feComposite in="paper" in2="SourceAlpha" operator="in"
                  x=".145" y=".23" width=".005" height=".013" result="upper-tip" />
                <feComposite in="paper" in2="SourceAlpha" operator="in"
                  x=".151" y=".424" width=".008" height=".012" result="lower-tip" />
                <feComposite in="paper" in2="SourceAlpha" operator="in"
                  x=".874" y=".22" width=".106" height=".24" result="right-notes" />
                <feMerge>
                  <feMergeNode in="SourceGraphic" />
                  <feMergeNode in="left-note" />
                  <feMergeNode in="upper-star" />
                  <feMergeNode in="lower-star" />
                  <feMergeNode in="upper-tip" />
                  <feMergeNode in="lower-tip" />
                  <feMergeNode in="right-notes" />
                </feMerge>
              </filter>
            </defs>
          </svg>
        </section>
        <Listen />
      </div>
      <Picks />
      <section className="nt-band">
        <div className="nt-container nt-section nt-cloud">
          <div>
            <Kicker>Beyond the floppy</Kicker>
            <h2>
              A shared studio <br />
              for old friends.
            </h2>
            <p>
              Keep 20 MB of songs in a private drive for free. Sign in by email when you’re ready to
              pick up on another device.
            </p>
            <div className="nt-actions">
              <DriveLink />
              <ArrowLink href="/whats-new">What’s different</ArrowLink>
            </div>
          </div>
          <div className="nt-improvements">
            {[
              [
                Cloud,
                "Cloud saves",
                "Library edits save after a short pause. Your original song stays available.",
                "/guides/upload-son-files",
              ],
              [
                Users,
                "Live collaboration",
                "See who’s in the song, share cursors and sync playback across browsers.",
                "/guides/collaborate",
              ],
              [
                History,
                "Revision history",
                "Go back to an earlier take. Restoring it adds a new version to the history.",
                "/guides/revision-history",
              ],
            ].map((row) => {
              const [Icon, title, body, href] = row as [typeof Cloud, string, string, string];
              return (
                <Link key={href} prefetch={false} href={href}>
                  <Icon size={26} aria-hidden />
                  <div>
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </div>
                  <ArrowUpRight size={19} aria-hidden />
                </Link>
              );
            })}
          </div>
        </div>
      </section>
      <section className="nt-container nt-section nt-split">
        <div>
          <Kicker>Notator SL 3.21</Kicker>
          <h2>How close is the playback?</h2>
          <p>
            We captured MIDI from the original Atari program in an emulator and compared it with the
            web sequencer. Across two runs of 129 songs, the order and content of the MIDI messages
            matched.
          </p>
          <div className="nt-actions">
            <ArrowLink href="/compatibility">Check compatibility</ArrowLink>
            <ArrowLink href="/features">All features</ArrowLink>
          </div>
        </div>
        <ul className="nt-evidence">
          {[
            ["Playback", "129 songs in each run"],
            ["Editing", "272 recording tests"],
            ["Groove", "118 timing settings"],
            ["Score", "1,832 bars checked"],
            ["Hardware", "96 port and channel pairs"],
          ].map(([label, stat]) => (
            <li key={label}>
              <Link prefetch={false} href={"/compatibility#" + label.toLowerCase()}>
                <Check size={18} aria-hidden />
                <strong>{label}</strong>
                <span>{stat}</span>
                <ArrowUpRight size={16} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="nt-container nt-section nt-hangout">
        <div className="nt-hangout-head">
          <Illustration art="listen" />
          <div>
            <Kicker>Community</Kicker>
            <h2>Listen to other studios.</h2>
            <p>Hear what other musicians made and see which instruments they used.</p>
          </div>
          <ArrowLink href="/community">Browse songs</ArrowLink>
        </div>
        <CommunitySongs />
      </section>
      <PageEnd
        title="No floppy disk handy?"
        description="Explore an arrangement, a drum map or a score with the demo collection."
        demo="alexa"
      />
    </>
  );
}
