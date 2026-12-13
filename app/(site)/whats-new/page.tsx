import {
  ArrowLink,
  Kicker,
  PageIntro,
  PageEnd,
  Illustration,
  JsonLd,
} from "@/components/site/Shared";
import { DriveLink } from "@/components/site/Community";
import { InfoTable } from "@/components/site/Prose";
import { meta, publicPages, absolute } from "@/lib/site/meta";
import { advances, differences } from "@/lib/site/differences";

export const metadata = meta("/whats-new");

export default function Improvements() {
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebPage",
          name: publicPages["/whats-new"][0],
          description: publicPages["/whats-new"][1],
          url: absolute("/whats-new"),
          inLanguage: "en",
          about: { "@id": absolute("/#app") },
          isPartOf: { "@id": absolute("/#site") },
          relatedLink: advances.map((a) => absolute("/guides/" + a.guide)),
        }}
      />
      <PageIntro
        title="What’s different"
        path="/whats-new"
        art="cloud"
        heading={
          <>
            What’s new <em>online?</em>
          </>
        }
        description="Your old patterns, arrangements and score markings are still the starting point. Now you can hear a song without finding the original synth, work with a friend across town and keep alternate takes in one place."
      >
        <div className="nt-actions">
          <DriveLink />
          <ArrowLink href="/features">Tour the studio</ArrowLink>
        </div>
      </PageIntro>
      <section className="nt-container nt-advances">
        <h2 className="sr-only">Six things to try online</h2>
        {advances.map((a) => (
          <article key={a.guide}>
            <Illustration art={a.art} />
            <h3>{a.title}</h3>
            <p>{a.body}</p>
            <ArrowLink href={"/guides/" + a.guide}>{a.link}</ArrowLink>
          </article>
        ))}
      </section>
      <section className="nt-band">
        <div className="nt-container nt-section nt-split nt-plans" id="storage">
          <div>
            <Kicker>Personal storage</Kicker>
            <h2>20 MB for free.</h2>
            <p>
              For a sense of scale, all eight included demo files together take up less than half a
              megabyte. Your allowance covers both songs and retained versions.
            </p>
          </div>
          <div>
            <h3>Keep it local or save to your drive.</h3>
            <p>
              Open and save locally without an account. Sign in by email for private storage. When
              additional storage is available, check My files for the plan size and Stripe checkout
              for the subscription price. Each upload is limited to 20 MB.
            </p>
            <div className="nt-actions">
              <ArrowLink href="/files">My files</ArrowLink>
              <ArrowLink href="/about#privacy">Privacy and sharing</ArrowLink>
            </div>
          </div>
        </div>
      </section>
      <section className="nt-container nt-section">
        <div className="nt-section-head">
          <div>
            <Kicker>Side by side</Kicker>
            <h2>From Atari to browser.</h2>
          </div>
          <ArrowLink href="/compatibility">Full compatibility checklist</ArrowLink>
        </div>
        <InfoTable
          rows={differences}
          caption="How the original Atari workflow compares with the online studio"
        />
      </section>
      <PageEnd
        title="Hear the difference."
        demo="saving02"
        description="Try SAVING02 with the suggested instruments, then compare the original channel assignments."
      />
    </>
  );
}
