import Link from "next/link";
import { CircleCheck, Plus } from "lucide-react";
import {
  ArrowLink,
  JsonLd,
  Kicker,
  OpenPlayer,
  PageEnd,
  PageIntro,
} from "@/components/site/Shared";
import { InfoTable } from "@/components/site/Prose";
import {
  converterComparison,
  converterFaqs,
  converterSteps,
  exportModes,
  supportedFormats,
} from "@/lib/site/converter";
import { absolute, meta, publicPages, shareImageUrl } from "@/lib/site/meta";

export const metadata = meta("/son-to-midi");

export default function SonToMidiPage() {
  const description = publicPages["/son-to-midi"][1];
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebApplication",
              "@id": absolute("/son-to-midi#converter"),
              name: "Notator Online — Atari ST .SON to MIDI Converter",
              url: absolute("/son-to-midi"),
              applicationCategory: "MultimediaApplication",
              operatingSystem: "Web browser",
              isAccessibleForFree: true,
              description,
              image: shareImageUrl("/son-to-midi"),
              offers: {
                "@type": "Offer",
                price: 0,
                priceCurrency: "USD",
              },
              featureList: [
                "Convert Atari ST .SON to Standard MIDI (.MID)",
                "DAW-ready SMF Type 1 export for Logic Pro, Cubase, Ableton Live, Reaper, and Reason",
                "Multi-port A–F MIDI & SysEx export",
                "Read .BON backups and Atari .ST floppy disk images",
                "Local Rust/WebAssembly conversion with no file upload",
                "Import Standard MIDI (.MID) to .SON",
              ],
              publisher: { "@id": absolute("/#team") },
            },
            {
              "@type": "HowTo",
              "@id": absolute("/son-to-midi#howto"),
              name: "How to convert an Atari ST .SON file to MIDI (.MID) online",
              description,
              totalTime: "PT1M",
              tool: [{ "@type": "HowToTool", name: "Notator Online web app" }],
              step: converterSteps.map((step, i) => ({
                "@type": "HowToStep",
                position: i + 1,
                name: step.name,
                text: step.text,
                url: absolute("/son-to-midi#how-to-convert"),
              })),
            },
            {
              "@type": "FAQPage",
              "@id": absolute("/son-to-midi#faq-schema"),
              mainEntity: converterFaqs.map((q) => ({
                "@type": "Question",
                name: q.question,
                url: absolute("/son-to-midi#" + q.id),
                acceptedAnswer: {
                  "@type": "Answer",
                  text: q.answer,
                },
              })),
            },
          ],
        }}
      />
      <PageIntro
        title=".SON to MIDI converter"
        path="/son-to-midi"
        art="disk"
        heading={
          <>
            Atari ST .SON to MIDI <em>converter.</em>
          </>
        }
        description="Convert C-Lab Notator SL and Creator .SON, .BON, and .ST floppy disk files to Standard MIDI (.MID) free in your browser. Preview playback first, then download clean multitrack MIDI for any DAW."
      >
        <div className="nt-actions">
          <OpenPlayer href="/player?open=1">Choose .SON file to convert</OpenPlayer>
          <Link href="/player?demo=alexa" prefetch={false} className="nt-button nt-soft">
            Try with a demo song
          </Link>
        </div>
        <p className="nt-trust">
          <CircleCheck size={16} aria-hidden />
          Free, private, and 100% local in your browser. No upload, sign-in, or Atari emulator
          needed.
        </p>
      </PageIntro>

      <div className="nt-container nt-background">
        <section id="how-to-convert" className="nt-explainer">
          <Kicker>3 steps</Kicker>
          <div>
            <h2>Convert .SON to .MID in seconds.</h2>
            <p>
              Our Rust sequencer parses the original Atari ST song heap right in your browser,
              resolves Arrange chains, loops, and tempo maps, and writes a clean Standard MIDI File
              without uploading your music.
            </p>
            <ol className="nt-steps">
              {converterSteps.map((step) => (
                <li key={step.name}>
                  <strong>{step.name}.</strong> {step.text}
                </li>
              ))}
            </ol>
            <ArrowLink href="/player?open=1">Open the local file picker</ArrowLink>
          </div>
        </section>

        <section id="export-modes" className="nt-explainer">
          <Kicker>Export options</Kicker>
          <div>
            <h2>Four MIDI export modes for DAWs and vintage rigs.</h2>
            <p>
              Pick the Standard MIDI export tailored to your destination: clean DAW multitrack stems,
              General MIDI playback, raw multi-port studio archives, or single-pattern 3.21 output.
            </p>
            <InfoTable caption="Notator Online .SON to .MID export commands" rows={exportModes} />
            <ArrowLink href="/guides/export-midi">Read the full MIDI export walkthrough</ArrowLink>
          </div>
        </section>

        <section id="why-notator-online" className="nt-explainer">
          <Kicker>Why it works better</Kicker>
          <div>
            <h2>Built on a Notator SL 3.21 engine, not a basic dump script.</h2>
            <p>
              Simple conversion utilities often flatten arrangements or leave stuck notes behind.
              Notator Online uses the same Rust engine checked against Notator SL 3.21 running under
              Hatari, where two runs of 129 songs matched the reference MIDI content and order.
            </p>
            <InfoTable
              caption="Notator Online compared with basic converters and Atari emulators"
              rows={converterComparison}
            />
            <ArrowLink href="/compatibility">Inspect the 3.21 compatibility checklist</ArrowLink>
          </div>
        </section>

        <section id="supported-formats" className="nt-explainer">
          <Kicker>Formats &amp; DAWs</Kicker>
          <div>
            <h2>From Atari ST disks to modern studio software.</h2>
            <p>
              Exported .MID files open cleanly in Logic Pro, Cubase, Ableton Live, Reaper, Reason,
              FL Studio, GarageBand, MuseScore, Pro Tools, and hardware synths via Web MIDI. You can
              also open .SON songs inside raw .ST disk images or import a .MID file back into
              Notator.
            </p>
            <InfoTable
              caption="Supported Atari ST and MIDI file formats"
              rows={supportedFormats}
            />
            <div className="nt-actions">
              <ArrowLink href="/guides/atari-disk-images">Open an Atari .ST disk image</ArrowLink>
              <ArrowLink href="/guides/import-midi">Convert .MID back to .SON</ArrowLink>
            </div>
          </div>
        </section>
      </div>

      <section id="converter-faq" className="nt-container nt-questions">
        <nav aria-label="Converter sections">
          <a href="#how-to-convert">How to convert</a>
          <a href="#export-modes">MIDI export modes</a>
          <a href="#why-notator-online">Engine &amp; accuracy</a>
          <a href="#supported-formats">Formats &amp; DAWs</a>
          <a href="#converter-faq">Common questions</a>
          <Link href="/guides/export-midi" prefetch={false}>
            Full MIDI export guide ↗
          </Link>
          <Link href="/faq" prefetch={false}>
            All FAQs ↗
          </Link>
        </nav>
        <div>
          <section>
            <h2>Common conversion questions</h2>
            {converterFaqs.map((q) => (
              <details key={q.id} id={q.id}>
                <summary>
                  {q.question}
                  <Plus size={20} aria-hidden />
                </summary>
                <div className="nt-answer">
                  <p>{q.answer}</p>
                  <ArrowLink href={q.linkHref}>{q.linkLabel}</ArrowLink>
                </div>
              </details>
            ))}
          </section>
        </div>
      </section>

      <PageEnd
        title="Ready to convert your .SON file?"
        description="Open a local .SON, .BON backup, or .ST disk image — or try converting a bundled Atari ST demo first."
      />
    </>
  );
}
