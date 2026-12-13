import Link from "next/link";
import { ArrowLink, Kicker, PageIntro, PageEnd, JsonLd } from "@/components/site/Shared";
import { absolute, brand, evidence, meta, report, source } from "@/lib/site/meta";
import { InfoTable } from "@/components/site/Prose";

export const metadata = meta("/about");
export default function About() {
  return (
    <>
      <PageIntro
        title="About"
        path="/about"
        art="keys"
        heading={
          <>
            The music on <em>those disks.</em>
          </>
        }
        description="A disk full of .SON files holds performances, handwritten patch names, arrangements and unfinished ideas. Notator Online is an independent project to make that music playable and editable again."
      >
        <div className="nt-actions">
          <ArrowLink href={source}>Project on GitHub</ArrowLink>
          <ArrowLink href="/demos">Listen to the demos</ArrowLink>
        </div>
      </PageIntro>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "AboutPage",
          url: absolute("/about"),
          name: "About " + brand,
          about: {
            "@type": "Organization",
            "@id": absolute("/#team"),
            name: brand,
            url: absolute("/"),
            sameAs: [source],
          },
        }}
      />
      <div className="nt-container nt-background">
        <section className="nt-explainer">
          <Kicker>The project</Kicker>
          <div>
            <h2>A player built around the file.</h2>
            <p>
              C-Lab’s Creator and Notator SL gave Atari ST musicians a way to arrange MIDI tracks
              and write music for players. An old file can still carry the performance down to
              individual note releases. It may also assume a very particular studio was waiting at
              the other end of the MIDI cable.
            </p>
            <p>
              Our Rust library reads the file, interprets its patterns and schedules the
              performance. WebAssembly brings that library into the browser. Listen through the
              built-in instruments or connect a MIDI interface. Save a copy before experimenting,
              especially with an early format or a damaged disk.
            </p>
            <p>
              The web app runs independently of the Atari software. This is a tribute to C-Lab,
              Emagic and the musicians who kept these files and techniques alive.
            </p>
            <ArrowLink href="/guides/son-file-format">Inside a .SON file</ArrowLink>
          </div>
        </section>
        <section className="nt-explainer">
          <Kicker>Verification</Kicker>
          <div>
            <h2>Back to the original.</h2>
            <p>
              We use Notator SL 3.21 running under Hatari as a reference. A MIDI capture lets us
              compare messages and order. A saved edit lets us compare the actual track data.
              Printed GEM images let us check where the original placed each mark.
            </p>
            <p>
              The <a href={report}>compatibility report</a> describes the measurements and
              limitations. The <a href={evidence}>reference procedures</a> explain how to repeat the
              checks. A matching MIDI stream can still sound different through a modern synth.
            </p>
            <ArrowLink href="/compatibility">Explore the checklist</ArrowLink>
          </div>
        </section>
        <section id="privacy" className="nt-explainer">
          <Kicker>Privacy</Kicker>
          <div>
            <h2>What leaves your device?</h2>
            <p>
              Opening a local song or disk image reads it on this device. The site serves the app
              and demo files. The built-in synth may download instrument samples from
              surikov.github.io. MIDI playback can send messages to outputs you connect. Loading a
              companion bank for local audition leaves that file on your device.
            </p>
            <p>
              When you use a drive, Cloudflare stores file contents and account data for the
              service. Email handles sign-in codes and invitations. Your browser stores your session
              and appearance preference locally. Use Sign out on shared devices. Stripe handles
              checkout and subscription management where available.
            </p>
            <InfoTable
              caption="Visibility of your song"
              rows={[
                ["Action", "Who gets access"],
                ["Open locally", "You. Opening a local file does not add it to the library."],
                [
                  "Save to My files",
                  "You and anyone already invited to that drive. Saved revisions use the drive owner’s space.",
                ],
                [
                  "Invite to a drive",
                  "Invited accounts can access existing files, available versions and future uploads. Editors can also save and restore.",
                ],
                [
                  "Create a link",
                  "Anyone with the URL can download the latest file until the link is revoked.",
                ],
                [
                  "Publish",
                  "Visitors can see the public listing and download that version of the song, including its Notepad and setup data.",
                ],
              ]}
            />
            <p>
              Shared sessions can show a display name or email address to participants. Optional
              cursor sharing sends pointer positions. Playback sync shares transport changes while
              each browser renders its own audio.
            </p>
            <p>
              Review{" "}
              <Link href="/guides/publish-song" prefetch={false}>
                sharing settings
              </Link>{" "}
              before making a file available. Removing a collaborator, revoking a link and taking a
              song out of the community are independent actions. Recipients keep copies they already
              downloaded.
            </p>
          </div>
        </section>
        <section className="nt-explainer">
          <Kicker>Contribute</Kicker>
          <div>
            <h2>Found a different result?</h2>
            <p>
              Tell us which editor or device you’re using, the pattern and bar number, what you
              expected and what happened. A short example you made for the report is ideal. Keep
              private songs, setup dumps, account details and invitation links out of public issues.
            </p>
            <ArrowLink href={source + "/issues"}>Report a problem</ArrowLink>
          </div>
        </section>
      </div>
      <PageEnd />
    </>
  );
}
