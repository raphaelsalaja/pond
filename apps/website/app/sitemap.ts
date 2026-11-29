import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/** Every page on the site, for search engines: the homepage and the two policies. */
export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/privacy", "/responsible-use"].map((page) => ({
    url: `${SITE_URL}${page}`,
  }));
}
