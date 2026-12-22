/** Reads the article ID from the X and Twitter article URL forms. */
export function twitterArticleId(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      !/^(?:www\.)?(?:x|twitter)\.com$/i.test(parsed.hostname)
    )
      return undefined;
    return parsed.pathname.match(
      /^\/(?:i|[A-Za-z0-9_]+)\/article\/(\d+)(?:\/|$)/i,
    )?.[1];
  } catch {
    return undefined;
  }
}
