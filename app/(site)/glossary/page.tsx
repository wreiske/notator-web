import { ArrowLink, JsonLd, PageEnd, PageIntro } from "@/components/site/Shared";
import { definitions, letters } from "@/lib/site/glossary";
import { guidePaths } from "@/lib/site/guides";
import { absolute, meta } from "@/lib/site/meta";
import "./glossary.css";

export const metadata = meta("/glossary");
export default function Glossary() {
  return (
    <>
      <PageIntro
        title="Glossary"
        path="/glossary"
        art="score"
        heading={
          <>
            Notator &amp; MIDI <em>glossary.</em>
          </>
        }
        description="Look up a term from a song, the original manual or a studio setup. Each definition links to a lesson you can try in the player."
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "DefinedTermSet",
          name: "Notator & MIDI glossary",
          url: absolute("/glossary"),
          inLanguage: "en",
          hasDefinedTerm: definitions.map(({ name, description, id }) => ({
            "@type": "DefinedTerm",
            name,
            description,
            url: absolute("/glossary#" + id),
          })),
        }}
      />
      <div className="nt-container nt-definitions">
        <nav aria-label="Glossary index" id="index">
          <span className="nt-tag">Jump to a letter</span>
          <div>
            {letters.map((letter) => (
              <a key={letter} href={"#letter-" + letter}>
                {letter}
              </a>
            ))}
          </div>
        </nav>
        <div>
          {letters.map((letter) => (
            <section key={letter} id={"letter-" + letter}>
              <header>
                <h2>{letter}</h2>
                <a href="#index">Index ↑</a>
              </header>
              <dl>
                {definitions
                  .filter((d) => d.letter === letter)
                  .map(({ name, description, guide, id }) => (
                    <div key={id} id={id}>
                      <dt>
                        <a href={"#" + id}>{name}</a>
                      </dt>
                      <dd>
                        <p>{description}</p>
                        <ArrowLink href={"/guides/" + guide}>
                          {guidePaths.get(guide)!.title}
                        </ArrowLink>
                      </dd>
                    </div>
                  ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
      <PageEnd
        title="Learn the controls."
        description="Play a demo and try the sequencer’s shortcuts for yourself."
        demo="alexa"
      />
    </>
  );
}
