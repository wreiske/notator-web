import { FaqHash } from "@/components/site/FaqHash";
import Link from "next/link";
import { Plus } from "lucide-react";
import { questions } from "@/lib/site/faq";
import { slugify } from "@/lib/site/types";
import { absolute, meta } from "@/lib/site/meta";
import { guidePaths } from "@/lib/site/guides";
import { ArrowLink, JsonLd, PageEnd, PageIntro } from "@/components/site/Shared";
export const metadata = meta("/faq");
export default function FAQPage() {
  const groups = Array.from(new Set(questions.map((q) => q.topic)));
  return (
    <>
      <FaqHash />
      <PageIntro
        title="FAQ"
        path="/faq"
        art="listen"
        heading={
          <>
            Common <em>questions.</em>
          </>
        }
        description="Quick answers about playing old songs, recovering files and working with other musicians."
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          url: absolute("/faq"),
          mainEntity: questions.map((q) => ({
            "@type": "Question",
            name: q.question,
            url: absolute("/faq#" + q.id),
            acceptedAnswer: { "@type": "Answer", text: q.answer },
          })),
        }}
      />
      <div className="nt-container nt-questions">
        <nav aria-label="Question topics">
          {groups.map((g) => (
            <a key={g} href={"#" + slugify(g)}>
              {g}
            </a>
          ))}
          <Link href="/glossary" prefetch={false}>
            MIDI glossary ↗
          </Link>
          <Link href="/compatibility" prefetch={false}>
            Compatibility checklist ↗
          </Link>
        </nav>
        <div>
          {groups.map((g) => (
            <section key={g} id={slugify(g)}>
              <h2>{g}</h2>
              {questions
                .filter((q) => q.topic === g)
                .map((q) => (
                  <details key={q.id} id={q.id}>
                    <summary>
                      {q.question}
                      <Plus size={20} aria-hidden />
                    </summary>
                    <div className="nt-answer">
                      <p>{q.answer}</p>
                      <ArrowLink href={"/guides/" + q.guide}>
                        {guidePaths.get(q.guide)!.title}
                      </ArrowLink>
                    </div>
                  </details>
                ))}
            </section>
          ))}
        </div>
      </div>
      <PageEnd
        title="Try the first lesson."
        description="Start with a complete arrangement and follow the transport, one bar at a time."
        demo="alexa"
      />
    </>
  );
}
