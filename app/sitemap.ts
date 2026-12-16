import type { MetadataRoute } from "next";
import { paths } from "@/lib/site/discovery";
import { absolute, published } from "@/lib/site/meta";

const highPriority = new Set([
  "/player",
  "/features",
  "/guides",
  "/guides/export-midi",
  "/guides/son-file-format",
  "/guides/atari-disk-images",
]);
const mediumPriority = new Set([
  "/demos",
  "/compatibility",
  "/faq",
  "/glossary",
  "/whats-new",
  "/community",
]);

function entryConfig(path: string): Pick<MetadataRoute.Sitemap[number], "changeFrequency" | "priority"> {
  if (path === "/") return { changeFrequency: "weekly", priority: 1.0 };
  if (path === "/son-to-midi") return { changeFrequency: "weekly", priority: 0.95 };
  if (highPriority.has(path)) return { changeFrequency: "weekly", priority: 0.9 };
  if (mediumPriority.has(path) || path.startsWith("/features/"))
    return { changeFrequency: "monthly", priority: 0.8 };
  return { changeFrequency: "monthly", priority: 0.7 };
}

export const dynamic = "force-static";
export default function sitemap(): MetadataRoute.Sitemap {
  return paths.map((path) => ({
    url: absolute(path),
    lastModified: published,
    ...entryConfig(path),
  }));
}
