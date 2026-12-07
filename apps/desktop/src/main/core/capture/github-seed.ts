import type { JsonValue } from "@pond/schema/json";
import type { RawJson } from "@pond/schema/raw";
import { z } from "zod";
import type { EnqueueSeed } from "../pipeline/seed";
import { saveAuthorFrom } from "../pipeline/ytdlp-author";
import { adapt, RepoPageHtmlSchema } from "../refresh/harvest/github/item";
import type { parseRepoPage } from "../refresh/harvest/github/page";

/** The repository the page names, `owner/name` as GitHub spells it. */
const RepoNameSchema = z.object({ title: z.string() });

let parsePage: typeof parseRepoPage | undefined;

/** Cheerio's parser chain breaks the main startup budget when statically imported, so a GitHub Seed loads it first. */
export async function loadGithubSeedReader(): Promise<void> {
  parsePage ??= (await import("../refresh/harvest/github/page")).parseRepoPage;
}

function isGithubPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === "github.com";
  } catch {
    return false;
  }
}

/**
 * Reads the repository page a star was clicked on, the same `{ html, url }`
 * the harvest window hands back, with the parser repository harvest uses. A
 * page for another repository, or one GitHub rendered without a repository,
 * reads as nothing, and so does any page before `loadGithubSeedReader` resolves.
 */
export function githubSeedFromPage(
  post: JsonValue,
  sourceId: string,
): EnqueueSeed | null {
  const parsed = RepoPageHtmlSchema.safeParse(post);
  if (!parsePage || !parsed.success || !isGithubPage(parsed.data.url)) {
    return null;
  }
  const page = parsePage(parsed.data.html, parsed.data.url);
  const name = RepoNameSchema.safeParse(page);
  if (!page || !name.success) return null;
  if (name.data.title.toLowerCase() !== sourceId.toLowerCase()) return null;
  const capture = adapt(page, {
    source: "github",
    url: `https://github.com/${sourceId}`,
    sourceId: sourceId.toLowerCase(),
  });
  if (!capture) return null;
  const rawJson: RawJson = {
    capture,
    extractorId: "github-seed",
    extractedAt: new Date().toISOString(),
  };
  return {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: saveAuthorFrom(capture),
    mediaUrl: capture.media[0]?.url ?? null,
    mediaType: capture.media.length > 0 ? "image" : null,
    publishedAt: null,
    lang: null,
  };
}
