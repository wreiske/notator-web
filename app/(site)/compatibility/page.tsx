import "./checklist.css";
import { ArrowLink, Kicker, PageIntro, PageEnd, JsonLd } from "@/components/site/Shared";
import { Checklist } from "@/components/site/Checklist";
import { checkCount, checkId, checklist } from "@/lib/site/checklist";
import { report, evidence, meta, absolute, publicPages } from "@/lib/site/meta";
export const metadata = meta("/compatibility");

export default function Compatibility() {
  return (
    <>
      <PageIntro
        path="/compatibility"
        title="Compatibility"
        heading={
          <>
            How close to <em>Notator SL?</em>
          </>
        }
        art="midi"
        description="We compare the web sequencer with Notator SL 3.21 running in Hatari, an Atari ST emulator. Many results match exactly in the tested cases. Full feature parity is still an open question."
      >
        <div className="nt-actions">
          <a href="#checklist" className="nt-button nt-soft">
            Browse {checkCount} checks ↓
          </a>
          <ArrowLink href="/whats-new">What’s new online</ArrowLink>
        </div>
      </PageIntro>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: publicPages["/compatibility"][0],
          description: publicPages["/compatibility"][1],
          url: absolute("/compatibility"),
          inLanguage: "en",
          citation: [report, evidence],
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: checkCount,
            itemListElement: checklist
              .flatMap((c) => c.rows)
              .map((row, index) => ({
                "@type": "ListItem",
                position: index + 1,
                name: row.name,
                url: absolute("/compatibility#" + checkId(row)),
              })),
          },
        }}
      />
      <Checklist />
      <section className="nt-container nt-section nt-split nt-method" id="method">
        <div>
          <Kicker>Method</Kicker>
          <h2>How we compare.</h2>
          <p>
            For a playback test, run the same song through both systems, then compare each outgoing
            musical message in order. For an edit, repeat the same operation and inspect what each
            program saved. For a score, measure the printed page.
          </p>
        </div>
        <div>
          <h3>Read the evidence</h3>
          <p>
            Each row links to a result or implementation note. The reference guide includes the
            commands and setup for repeating tests. Some checks require a licensed original program,
            an emulator or a private music collection.
          </p>
          <div className="nt-actions">
            <ArrowLink href={report}>Full report</ArrowLink>
            <ArrowLink href={evidence}>Test procedures</ArrowLink>
          </div>
        </div>
      </section>
      <PageEnd
        title="Compare by ear."
        description="Try an arrangement you know with the built-in synth or your own MIDI gear."
      />
    </>
  );
}
