import Link from "next/link";
import { FileMusic, ArrowUpRight, Play } from "lucide-react";
import { demos } from "@/lib/site/demos";
import { absolute, meta } from "@/lib/site/meta";
import { JsonLd, PageIntro, PageEnd, ArrowLink } from "@/components/site/Shared";
import { Listen } from "@/components/site/Listen";

export const metadata = meta("/demos");
export default function DemosPage() {
  return (
    <>
      <PageIntro
        title="Demo songs"
        path="/demos"
        art="listen"
        heading={
          <>
            Press <em>play.</em>
          </>
        }
        description="Choose one of three short previews or open any of the eight .SON files in the sequencer. You can change the parts and save your own copy."
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "Notator demo songs",
          url: absolute("/demos"),
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: demos.length,
            itemListElement: demos.map((d, i) => ({
              "@type": "ListItem",
              position: i + 1,
              item: {
                "@type": "CreativeWork",
                name: d.name,
                url: absolute(d.url),
                description: d.summary,
                ...(d.preview
                  ? {
                      audio: {
                        "@type": "AudioObject",
                        name: d.title + " · preview",
                        contentUrl: absolute(d.preview),
                        encodingFormat: "audio/mpeg",
                        duration: "PT32S",
                      },
                    }
                  : {}),
              },
            })),
          },
        }}
      />
      <div className="nt-container">
        <Listen />
        <p className="nt-clip-info">
          These 32-second excerpts use the built-in instruments. SAVING02 and SAVINGRC use Auto Map.
          Opening the full song starts from the beginning.
        </p>
        <section className="nt-demo-library">
          <div className="nt-section-head">
            <h2>Eight files to explore.</h2>
            <ArrowLink href="/features">Try the four-part mixer</ArrowLink>
          </div>
          <ul>
            {demos.map(({ id, url, title, task, name, bpm, summary, guide, preview }) => (
              <li id={id} key={id}>
                <div>
                  <div className="nt-file-art">
                    <FileMusic size={26} strokeWidth={1.6} aria-hidden />
                  </div>
                  <div>
                    <h3>
                      <Link href={url} prefetch={false}>
                        {title}
                      </Link>
                    </h3>
                    <p>
                      {name} · {bpm} BPM
                    </p>
                  </div>
                </div>
                <div>
                  <h4>{task}</h4>
                  <p>{summary}</p>
                  <Link className="nt-demo-guide" prefetch={false} href={"/guides/" + guide}>
                    Read guide<span className="sr-only"> for {title}</span>{" "}
                    <ArrowUpRight size={15} aria-hidden />
                  </Link>
                </div>
                <Link className="nt-button nt-soft" href={url} prefetch={false}>
                  <Play size={14} fill="currentColor" aria-hidden />
                  {id === "autoload" ? "Use template" : "Open song"}
                  <span className="sr-only"> {name}</span>
                </Link>
                {preview && (
                  <a href={preview} className="nt-preview-file">
                    Listen to MP3<span className="sr-only"> {name}</span>
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <PageEnd
        title="Bring your own music."
        description="Open a .SON, a .BON backup or an Atari .ST disk image."
      />
    </>
  );
}
