import type { CaptureMedia } from "@pond/schema/raw";
import metascraper from "metascraper";
import metascraperAuthor from "metascraper-author";
import metascraperDate from "metascraper-date";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperPublisher from "metascraper-publisher";
import metascraperTitle from "metascraper-title";
import metascraperUrl from "metascraper-url";
import { z } from "zod";
import { renderPageHtml } from "../../../refresh/web-page-renderer";
import { RateLimitedError, TerminalError, TransientError } from "../errors";
import type { Capture, ExtractInput, Extractor } from "../types";
import { parseProfileHtml } from "./profile-page";
import { parseJson } from "./profile-page";
import { searchPageQuery } from "./search-page";
import { faviconRules } from "./web-favicon";
import type { FaviconRequest } from "./web-favicon";
import { fetchHtml } from "./web-fetch";
import type { FetchHtmlSuccess } from "./web-fetch";

type WebExtras = {
  publisher?: string;
  faviconUrl?: string;
  product?: boolean;
  search?: { engine: string; query: string };
  profile?: { followers?: number; following?: number; posts?: number };
  textDocument?: boolean;
};

const PRODUCT_FLAG = "true";

const AMAZON_HOST = /(^|\.)amazon\.[a-z]{2,3}(\.[a-z]{2})?$/;
const AMAZON_COVER_SELECTOR = "#landingImage, #imgBlkFront, #ebooksImgBlkFront";

/** Amazon product pages carry no og:image; the item photo or cover lives in the image block. */
const amazonProductImage: metascraper.Rules = {
  test: ({ url }) => AMAZON_HOST.test(new URL(url).hostname),
  image: ({ htmlDom: $, url }) => {
    const img = $(AMAZON_COVER_SELECTOR).first();
    return (
      resolveHttpUrl(img.attr("data-old-hires"), url) ??
      resolveHttpUrl(img.attr("src"), url)
    );
  },
  product: ({ htmlDom: $ }) =>
    $(AMAZON_COVER_SELECTOR).length > 0 ? PRODUCT_FLAG : undefined,
};

/** A throwing rule makes metascraper skip every later image rule, so bad candidates resolve to undefined. */
function resolveHttpUrl(
  src: string | undefined,
  base: string,
): string | undefined {
  const picked = pickString(src);
  if (!picked) return undefined;
  try {
    const resolved = new URL(picked, base);
    return resolved.protocol === "http:" || resolved.protocol === "https:"
      ? resolved.href
      : undefined;
  } catch {
    return undefined;
  }
}

const PRODUCT_TYPES = new Set([
  "Product",
  "ProductGroup",
  "IndividualProduct",
  "Book",
  "MusicAlbum",
  "MusicRelease",
  "Periodical",
  "PublicationIssue",
]);

/** schema.org's `contentUrl` is the media file; `url` can be the page that shows it. */
const JsonLdImageRef = z.union([
  z.string(),
  z
    .object({ url: z.string().optional(), contentUrl: z.string().optional() })
    .transform((image) => [image.contentUrl, image.url]),
]);
const JsonLdProduct = z.object({
  "@type": z.union([z.string(), z.array(z.string())]),
  image: z.union([JsonLdImageRef, z.array(JsonLdImageRef)]).optional(),
});
const JsonLdGraph = z.object({ "@graph": z.array(z.json()) });
const JSON_LD_SELECTOR = 'script[type="application/ld+json"]';

/** Shops often point og:image at a banner; their JSON-LD product entry names the item photo or cover. */
const jsonLdProductImage: metascraper.Rules = {
  image: ({ htmlDom: $, url }) => {
    for (const script of $(JSON_LD_SELECTOR).toArray()) {
      for (const product of productsFromJsonLd($(script).text())) {
        for (const src of [product.image].flat().flat()) {
          const resolved = resolveHttpUrl(src, url);
          if (resolved && !isSamePage(resolved, url)) return resolved;
        }
      }
    }
    return undefined;
  },
  product: ({ htmlDom: $ }) =>
    $(JSON_LD_SELECTOR)
      .toArray()
      .some((script) => productsFromJsonLd($(script).text()).length > 0)
      ? PRODUCT_FLAG
      : undefined,
};

function withoutHash(href: string): string {
  const parsed = new URL(href);
  parsed.hash = "";
  return parsed.href;
}

/** Some shops set an ImageObject's `url` to the product page, which is no image. */
function isSamePage(candidate: string, pageUrl: string): boolean {
  return withoutHash(candidate) === withoutHash(pageUrl);
}

const OG_PRODUCT_TYPES = new Set(["product", "product.item", "product.group"]);
/** Top-level microdata items; an item with itemprop is a property of another item, like an Offer. */
const MICRODATA_ITEM_SELECTOR = "[itemscope][itemtype]:not([itemprop])";

/** Shops without JSON-LD still mark product pages with og:type or schema.org microdata. */
const pageMarkupProduct: metascraper.Rules = {
  product: ({ htmlDom: $ }) => {
    const ogType = $('meta[property="og:type"]').attr("content");
    if (OG_PRODUCT_TYPES.has(ogType?.trim().toLowerCase() ?? "")) {
      return PRODUCT_FLAG;
    }
    const isProductItem = $(MICRODATA_ITEM_SELECTOR)
      .toArray()
      .some((item) =>
        ($(item).attr("itemtype") ?? "")
          .split(/\s+/)
          .some((type) => PRODUCT_TYPES.has(type.split("/").pop() ?? "")),
      );
    return isProductItem ? PRODUCT_FLAG : undefined;
  },
};

function productsFromJsonLd(
  text: string,
): Array<z.infer<typeof JsonLdProduct>> {
  const data = parseJson(text);
  if (data === undefined) {
    return [];
  }
  const roots = Array.isArray(data) ? data : [data];
  const nodes = roots.flatMap((root) => {
    const graph = JsonLdGraph.safeParse(root);
    return graph.success ? [root, ...graph.data["@graph"]] : [root];
  });
  return nodes.flatMap((node) => {
    const product = JsonLdProduct.safeParse(node);
    if (!product.success) return [];
    const types = [product.data["@type"]].flat();
    return types.some((type) => PRODUCT_TYPES.has(type)) ? [product.data] : [];
  });
}

function createScrape(request: FaviconRequest) {
  return metascraper([
    metascraperTitle(),
    metascraperDescription(),
    amazonProductImage,
    jsonLdProductImage,
    pageMarkupProduct,
    metascraperImage(),
    faviconRules(request),
    metascraperAuthor(),
    metascraperDate(),
    metascraperPublisher(),
    metascraperUrl(),
  ]);
}

/** Extractors are made per Save, so each favicon request builds its rule set once. */
const scrapers = new WeakMap<FaviconRequest, ReturnType<typeof createScrape>>();

function scrapeWith(request: FaviconRequest) {
  const existing = scrapers.get(request);
  if (existing) return existing;
  const created = createScrape(request);
  scrapers.set(request, created);
  return created;
}

interface WebPageExtractorDependencies {
  fetchHtml: (url: string) => Promise<FetchHtmlSuccess | null>;
  renderHtml: (url: string, signal?: AbortSignal) => Promise<string>;
  /** Probes favicon candidates; only the first bytes of each response are read. */
  fetchFavicon: FaviconRequest;
}

const defaultDependencies: WebPageExtractorDependencies = {
  fetchHtml,
  renderHtml,
  fetchFavicon: fetch,
};

function searchCapture(
  url: URL,
  search: { engine: string; query: string },
): Capture {
  return {
    id: url.href,
    source: "web",
    url: url.href,
    title: search.query,
    media: [],
    extras: { publisher: search.engine, search },
  };
}

export class WebPageExtractor implements Extractor {
  readonly id = "web-page";
  readonly source = "web" as const;
  readonly validUrl: ReadonlyArray<RegExp> = [];
  readonly cookieDomain = null;

  constructor(
    private readonly dependencies: WebPageExtractorDependencies = defaultDependencies,
  ) {}

  authCookies(): boolean {
    return false;
  }

  suitable(url: URL): boolean {
    return url.protocol === "http:" || url.protocol === "https:";
  }

  async extract(input: ExtractInput): Promise<Capture> {
    const search = searchPageQuery(input.url);
    if (search) return searchCapture(input.url, search);

    const fetched = await this.dependencies.fetchHtml(input.url.href);
    if (fetched?.kind === "file") {
      return directFileCapture(input.url.href, fetched);
    }
    const html =
      fetched?.html ??
      (await this.dependencies.renderHtml(input.url.href, input.signal));
    const scrape = scrapeWith(this.dependencies.fetchFavicon);
    const meta = await scrape({ url: input.url.href, html });

    const canonical = pickString(meta.url) ?? input.url.href;

    const profile = parseProfileHtml({ url: input.url.href, html });
    const faviconUrl = pickString(meta.logo);
    /** Profile pages render a generated card as their visual; original media would replace it as the thumbnail. */
    const coverUrl = profile
      ? undefined
      : (pickString(meta.image) ?? faviconUrl);
    const media: Array<CaptureMedia> = coverUrl
      ? [{ url: coverUrl, type: "image" }]
      : [];

    const authorName = profile?.name ?? pickString(meta.author);
    const author = profile
      ? {
          name: profile.name,
          handle: profile.handle,
          avatarUrl: profile.avatarUrl,
          profileUrl: canonical,
          verified: profile.verified,
        }
      : authorName
        ? { name: authorName }
        : undefined;

    const publishedAt = profile ? undefined : pickString(meta.date);
    const publisher = profile?.platform ?? pickString(meta.publisher);

    const extras: WebExtras = {};
    if (publisher) extras.publisher = publisher;
    if (faviconUrl) extras.faviconUrl = faviconUrl;
    if (meta.product === PRODUCT_FLAG) extras.product = true;
    if (profile) {
      extras.profile = {
        followers: profile.followers,
        following: profile.following,
        posts: profile.posts,
      };
    }
    if (fetched?.document) extras.textDocument = true;

    const title = profile?.name ?? profile?.handle ?? pickString(meta.title);
    /** Profile pages put platform boilerplate in descriptions; profiles keep only bio-like text. */
    const description = profile
      ? profile.description
      : pickString(meta.description);
    const capture: Capture = {
      id: canonical,
      source: "web",
      url: canonical,
      media,
    };
    if (title) capture.title = title;
    if (description) capture.description = description;
    if (author) capture.author = author;
    if (publishedAt) capture.publishedAt = publishedAt;
    if (Object.keys(extras).length > 0) capture.extras = extras;
    if (fetched?.document) {
      capture.article = {
        html: fetched.document.bodyHtml,
        canonicalUrl: canonical,
        source: fetched.document.source,
      };
    }
    return capture;
  }
}

function directFileCapture(
  url: string,
  file: Extract<FetchHtmlSuccess, { kind: "file" }>,
): Capture {
  const media: CaptureMedia = {
    url,
    type: "file",
    filename: file.filename,
  };
  if (file.mimeType) media.mimeType = file.mimeType;
  const extensionIndex = file.filename.lastIndexOf(".");
  const title = (
    extensionIndex > 0 ? file.filename.slice(0, extensionIndex) : file.filename
  ).trim();
  const capture: Capture = {
    id: url,
    source: "web",
    url,
    media: [media],
  };
  if (title) capture.title = title;
  return capture;
}

async function renderHtml(url: string, signal?: AbortSignal): Promise<string> {
  const rendered = await renderPageHtml(url, signal);
  if (!rendered.ok) {
    if (rendered.reason === "navigation") {
      throw new TransientError("web render: navigation failed");
    }
    if (rendered.reason === "read-timeout") {
      throw new TransientError("web render: read timed out");
    }
    throw new TerminalError("web render returned empty document");
  }
  assertPageStatus(rendered.status, "web render");
  return rendered.html;
}

function assertPageStatus(status: number, label: string): void {
  if (status < 400) return;
  if (status === 429) {
    throw new RateLimitedError(undefined, `${label} 429`);
  }
  if (status >= 500) {
    throw new TransientError(`${label} ${status}`);
  }
  throw new TerminalError(`${label} ${status}`);
}

function pickString(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
