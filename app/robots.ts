import type { MetadataRoute } from "next";
import { absolute } from "@/lib/site/meta";

export const dynamic = "force-static";
export default function robots(): MetadataRoute.Robots {
  // The library, profiles and shared pages carry noindex so crawlers can read
  // that directive. APIs and private song/session query strings are out of scope.
  return {
    rules: [
      {
        userAgent: ["*", "OAI-SearchBot"],
        allow: "/",
        disallow: ["/api/", "/player?*file=", "/player?*shared="],
      },
    ],
    sitemap: absolute("/sitemap.xml"),
  };
}
