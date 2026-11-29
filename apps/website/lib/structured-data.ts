import type { Release } from "./release";
import { SITE_DESCRIPTION, SITE_URL } from "./site";

const REPO = "https://github.com/raphaelsalaja/pond";

/**
 * The homepage's schema.org description of Pond as an app, so search engines and AI answers can
 * read its platforms, price, and current version without parsing the page.
 */
export function softwareApplication(release: Release | null) {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Pond",
    description: SITE_DESCRIPTION,
    url: SITE_URL,
    image: `${SITE_URL}/opengraph-image`,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "macOS, Windows, Linux",
    isAccessibleForFree: true,
    license: `${REPO}/blob/main/LICENSE`,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    downloadUrl: release?.url ?? `${REPO}/releases`,
    /* Left out of the JSON when GitHub didn't answer. */
    softwareVersion: release?.tag.replace(/^v/, ""),
    sameAs: [REPO],
  };
}

/** JSON for an inline `<script>`, with `<` escaped so the data can never close the tag. */
export function scriptJson(
  data: ReturnType<typeof softwareApplication>,
): string {
  return JSON.stringify(data).replaceAll("<", String.raw`\u003c`);
}
