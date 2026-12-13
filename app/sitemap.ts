import type { MetadataRoute } from "next";
import { paths } from "@/lib/site/discovery";
import { absolute, published } from "@/lib/site/meta";

export const dynamic = "force-static";
export default function sitemap(): MetadataRoute.Sitemap {
  return paths.map((path) => ({ url: absolute(path), lastModified: published }));
}
