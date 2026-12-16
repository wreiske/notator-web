import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight, Lightbulb } from "lucide-react";
import { absolute, brand, pageMeta, published, shareImage } from "@/lib/site/meta";
import { guides, guidePaths, asCard } from "@/lib/site/guides";
import { slugify } from "@/lib/site/types";
import {
  Breadcrumbs,
  Illustration,
  JsonLd,
  OpenPlayer,
  ArrowLink,
  Kicker,
} from "@/components/site/Shared";
import { Text, InfoTable } from "@/components/site/Prose";
import { Diagram } from "@/components/site/Diagram";
import { ArticleTools } from "@/components/site/ArticleTools";

type Route = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export function generateStaticParams() {
  return guides.map(({ slug }) => ({ slug }));
}
async function article({ params }: Route) {
  const { slug } = await params;
  const guide = guidePaths.get(slug);
  if (!guide) notFound();
  const { path, minutes, count } = asCard(guide);
  return { guide, path, minutes, count, image: shareImage(path) };
}
export async function generateMetadata(route: Route) {
  const { guide, path } = await article(route);
  return pageMeta(path, guide.title, guide.description, true);
}

export default async function GuidePage(route: Route) {
  const { guide, path, minutes, count, image } = await article(route);
  const { title, description, keywords, art, topic, parts, action } = guide;
  const outline = (
    <ol>
      {parts.map(({ title }) => (
        <li key={title}>
          <a href={"#" + slugify(title)}>{title}</a>
        </li>
      ))}
    </ol>
  );
  return (
    <article className="nt-article nt-container">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Article",
          headline: title,
          description,
          mainEntityOfPage: absolute(path),
          url: absolute(path),
          datePublished: published,
          dateModified: published,
          image: absolute(image),
          inLanguage: "en",
          articleSection: topic,
          keywords,
          wordCount: count,
          timeRequired: "PT" + minutes + "M",
          isAccessibleForFree: true,
          author: { "@type": "Organization", name: brand, url: absolute("/about") },
          publisher: {
            "@type": "Organization",
            name: brand,
            url: absolute("/"),
            logo: { "@type": "ImageObject", url: absolute("/studio/mark.png") },
          },
          isPartOf: {
            "@type": "CollectionPage",
            name: brand + " guides",
            url: absolute("/guides"),
          },
        }}
      />
      <Breadcrumbs
        items={[
          ["Guides", "/guides"],
          [title, path],
        ]}
      />
      <header className="nt-story-head">
        <div>
          <Kicker>
            {topic}
            <span>·</span>
            {minutes} min read
          </Kicker>
          <h1>{title}</h1>
          <p>{description}</p>
          <div className="nt-actions">
            <OpenPlayer href={action[1]}>{action[0]}</OpenPlayer>
            <ArticleTools path={path} />
          </div>
        </div>
        <Illustration art={art} />
      </header>
      <div className="nt-reading">
        <div className="nt-contents">
          <nav aria-label="On this page" className="nt-outline">
            <span className="nt-tag">In this guide</span>
            {outline}
          </nav>
          <details className="nt-small-outline">
            <summary>In this guide</summary>
            <nav aria-label="On this page">{outline}</nav>
          </details>
        </div>
        <div className="nt-prose">
          {parts.map(({ title, body, steps, table, note, diagram }) => (
            <section key={title} id={slugify(title)}>
              <h2>
                <a href={"#" + slugify(title)}>{title}</a>
              </h2>
              <p>
                <Text>{body}</Text>
              </p>
              {diagram && <Diagram kind={diagram} />}
              {steps && (
                <ol className="nt-steps">
                  {steps.map((s) => (
                    <li key={s}>
                      <Text>{s}</Text>
                    </li>
                  ))}
                </ol>
              )}
              {table && <InfoTable rows={table} caption={title} />}
              {note && (
                <div className="nt-note">
                  <Lightbulb aria-label="Tip" size={22} strokeWidth={1.7} />
                  <p>
                    <Text>{note}</Text>
                  </p>
                </div>
              )}
            </section>
          ))}
          <div className="nt-byline">
            By{" "}
            <Link prefetch={false} href="/about">
              {brand}
            </Link>{" "}
            · Updated{" "}
            <time dateTime={published}>
              {new Intl.DateTimeFormat("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: "UTC",
              }).format(new Date(published))}
            </time>
          </div>
        </div>
      </div>
      <section className="nt-related nt-section">
        <div className="nt-section-head">
          <h2>Keep exploring.</h2>
          <ArrowLink href="/guides">All guides</ArrowLink>
        </div>
        <div>
          {guide.related.map((slug) => {
            const g = guidePaths.get(slug)!;
            return (
              <Link key={slug} href={"/guides/" + slug} prefetch={false}>
                <span className="nt-tag">{g.topic}</span>
                <h3>{g.title}</h3>
                <ArrowUpRight aria-hidden size={19} />
              </Link>
            );
          })}
        </div>
      </section>
    </article>
  );
}
