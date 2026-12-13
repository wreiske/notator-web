import { notFound } from "next/navigation";
import Link from "next/link";
import {
  PageEnd,
  Illustration,
  OpenPlayer,
  Breadcrumbs,
  JsonLd,
  ArrowLink,
  Kicker,
} from "@/components/site/Shared";
import { GrooveLab, LoopLab } from "@/components/site/Audition";
import { HistoryExample, ScoreDemo, SelectExample } from "@/components/site/TourDemos";
import { features, tourPath } from "@/lib/site/tour";
import { guidePaths } from "@/lib/site/guides";
import { absolute, pageMeta, shareImage } from "@/lib/site/meta";

type Route = { params: Promise<{ id: string }> };
export const dynamicParams = false;
export function generateStaticParams() {
  return features.map(({ id }) => ({ id }));
}
async function find({ params }: Route) {
  const { id } = await params;
  const f = features.find((t) => t.id === id);
  if (!f) notFound();
  return f;
}
export async function generateMetadata(route: Route) {
  const f = await find(route);
  return pageMeta(tourPath(f.id), f.title, f.summary);
}
function Example({ id }: { id: string }) {
  switch (id) {
    case "son-player":
      return <SelectExample />;
    case "midi-editor":
      return <LoopLab />;
    case "groove":
      return <GrooveLab />;
    case "score-editor":
      return <ScoreDemo />;
    case "cloud-studio":
      return <HistoryExample />;
    case "midi-hardware":
      return <SelectExample device />;
  }
}
export default async function TourItem(route: Route) {
  const f = await find(route);
  const next = features[(features.indexOf(f) + 1) % features.length];
  return (
    <div className="nt-container nt-tour">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebPage",
          name: f.title,
          description: f.summary,
          url: absolute(tourPath(f.id)),
          image: absolute(shareImage(tourPath(f.id))),
          inLanguage: "en",
          about: { "@id": absolute("/#app") },
          isPartOf: { "@id": absolute("/#site") },
          relatedLink: f.examples.map(([, , slug]) => absolute("/guides/" + slug)),
        }}
      />
      <Breadcrumbs
        items={[
          ["Features", "/features"],
          [f.name, tourPath(f.id)],
        ]}
      />
      <section className="nt-tour-head nt-tour-detail">
        <div>
          <Kicker>{f.name}</Kicker>
          <h1>{f.title}</h1>
          <p>{f.lead}</p>
          <div className="nt-actions">
            <OpenPlayer href={f.action[1]}>{f.action[0]}</OpenPlayer>
            {f.extra ? (
              <ArrowLink href={f.extra[1]}>{f.extra[0]}</ArrowLink>
            ) : (
              <ArrowLink href={"/compatibility#" + f.area}>Compatibility</ArrowLink>
            )}
          </div>
        </div>
        <Example id={f.id} />
      </section>
      <section className="nt-section nt-tour-notes">
        <div>
          <Illustration art={f.art} />
          <h2>{f.name}</h2>
          <p>{f.summary}</p>
        </div>
        <div>
          {f.examples.map(([title, body, slug]) => (
            <section key={slug}>
              <h3>{title}</h3>
              <p>{body}</p>
              <ArrowLink href={"/guides/" + slug}>{guidePaths.get(slug)!.title}</ArrowLink>
            </section>
          ))}
        </div>
      </section>
      <nav className="nt-tour-next" aria-label="Feature tour">
        <Link href="/features" prefetch={false}>
          ← All features
        </Link>
        <ArrowLink href={tourPath(next.id)}>Next · {next.name}</ArrowLink>
      </nav>
      <PageEnd
        title="Open the studio."
        description="Use an existing project or start a new song."
      />
    </div>
  );
}
