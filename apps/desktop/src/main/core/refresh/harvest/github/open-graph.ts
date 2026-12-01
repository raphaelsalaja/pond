import { createHash } from "node:crypto";

const GENERATED_HOST = "opengraph.githubassets.com";

/**
 * GitHub draws this card from the repository's stats.
 * The host rate-limits, so a missed download must not hold the save.
 */
export function isGithubGeneratedOpenGraph(url: string): boolean {
  try {
    return new URL(url).hostname === GENERATED_HOST;
  } catch {
    return false;
  }
}

/**
 * The hash segment of a generated card URL is a pure cache key: any value
 * serves the repository's current card. Folding state the card displays into
 * the segment busts the CDN cache when that state changes, where a constant
 * would pin the first card the CDN ever generated.
 */
export function generatedOpenGraphUrl(name: string, stateSeed: string): string {
  const segment = createHash("sha256")
    .update(`${name}:${stateSeed}`)
    .digest("hex");
  return `https://${GENERATED_HOST}/${segment}/${name}`;
}

/** A custom og:image when the repository set one, otherwise GitHub's generated card. */
export function selectRepositoryPreview<T extends { url: string }>(
  media: ReadonlyArray<T>,
): Array<T> {
  const custom = media.find((entry) => !isGithubGeneratedOpenGraph(entry.url));
  const chosen = custom ?? media[0];
  return chosen ? [chosen] : [];
}
