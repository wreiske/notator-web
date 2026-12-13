import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import {
  PageEnd,
  Illustration,
  OpenPlayer,
  Kicker,
  Breadcrumbs,
  ArrowLink,
  JsonLd,
} from "@/components/site/Shared";
import { DemoMix } from "@/components/site/Audition";
import { features, tourPath } from "@/lib/site/tour";
import { meta, absolute } from "@/lib/site/meta";

export const metadata = meta("/features");

export default function Features() {
  return (
    <div className="nt-container nt-tour">
      <Breadcrumbs items={[["Features", "/features"]]} />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: "Notator Online feature tour",
          itemListElement: features.map((f, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: f.title,
            url: absolute(tourPath(f.id)),
          })),
        }}
      />
      <section className="nt-tour-head">
        <div>
          <Kicker>Studio tour</Kicker>
          <h1>
            Inside the <em>sequencer.</em>
          </h1>
          <p>
            Start with four bars of Alexa’s Song. Press Play, solo the bass, then bring the drums
            back in. This mix groups the original MIDI channels into four parts for listening.
          </p>
          <div className="nt-actions">
            <OpenPlayer href="/player?demo=alexa">Open full song</OpenPlayer>
            <ArrowLink href="/demos">More demos</ArrowLink>
          </div>
        </div>
        <DemoMix />
      </section>
      <section className="nt-section nt-tour-index" id="tools">
        <div className="nt-section-head">
          <div>
            <Kicker>Features</Kicker>
            <h2>Explore the studio.</h2>
          </div>
          <ArrowLink href="/compatibility">See compatibility</ArrowLink>
        </div>
        <div>
          {features.map(({ id, name, summary, art }) => (
            <Link key={id} href={tourPath(id)} prefetch={false}>
              <Illustration art={art} />
              <div>
                <h3>
                  {name}
                  <ArrowUpRight size={21} aria-hidden />
                </h3>
                <p>{summary}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <PageEnd
        title="Have a song in mind?"
        description="Open your own .SON locally, or play a song from your drive."
      />
    </div>
  );
}
