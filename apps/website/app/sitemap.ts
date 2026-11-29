import type { MetadataRoute } from "next";
import { POLICY_UPDATED } from "@/lib/policies";
import { SITE_URL } from "@/lib/site";

/**
 * Every page on the site, for search engines: the homepage and the two policies. The homepage
 * changes with every release, so it carries no date rather than a wrong one.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE_URL },
    {
      url: `${SITE_URL}/privacy`,
      lastModified: POLICY_UPDATED.privacy,
    },
    {
      url: `${SITE_URL}/responsible-use`,
      lastModified: POLICY_UPDATED.responsibleUse,
    },
  ];
}
