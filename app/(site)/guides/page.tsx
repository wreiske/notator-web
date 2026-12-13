import { GuideList } from "@/components/site/GuideList";
import { JsonLd, PageIntro, PageEnd, ArrowLink } from "@/components/site/Shared";
import { guideCards } from "@/lib/site/guides";
import { brand, absolute, meta } from "@/lib/site/meta";

export const metadata = meta("/guides");

export default function GuidesPage() {
  return (
    <>
      <PageIntro
        title="Guides"
        path="/guides"
        art="disk"
        heading={
          <>
            Guides &amp; <em>how-tos.</em>
          </>
        }
        description="Start with your first song or go deep into a specific instrument. Follow along with a demo, then bring your own music."
      >
        <div className="nt-actions">
          <ArrowLink href="/guides/getting-started">First lesson</ArrowLink>
          <ArrowLink href="/glossary">MIDI glossary</ArrowLink>
        </div>
      </PageIntro>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: brand + " guides",
          url: absolute("/guides"),
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: guideCards.length,
            itemListElement: guideCards.map(({ title, path }, i) => ({
              "@type": "ListItem",
              position: i + 1,
              url: absolute(path),
              name: title,
            })),
          },
        }}
      />
      <GuideList items={guideCards} />
      <PageEnd
        title="Try it on a real song."
        description="Open a complete arrangement with 18 entries and a short setup before the first notes."
        demo="alexa"
      />
    </>
  );
}
