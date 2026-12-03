import { describe, expect, it } from "vitest";
import { RateLimitedError } from "../errors";
import { fetchHtml } from "./web-fetch";

/** Resolves with the rate-limit error a fetch rejects with, so a test can read its retry-after. */
async function rateLimited(
  pending: Promise<unknown>,
): Promise<RateLimitedError> {
  try {
    await pending;
  } catch (cause) {
    if (cause instanceof RateLimitedError) {
      return cause;
    }
    throw cause;
  }
  throw new Error("Expected the fetch to be rate limited");
}

function htmlResponse(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function networkError(code: string) {
  const cause = Object.assign(new Error(code), { code });
  return Object.assign(new TypeError("fetch failed"), { cause });
}

async function respondMissing() {
  return htmlResponse("", 404);
}

async function respondMarkdown() {
  return new Response("# Design Principles\n\nSome **bold** text.", {
    status: 200,
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
}

async function respondPlainMarkdown() {
  return new Response("# Readme", {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

async function respondPlainText() {
  return new Response("line one\nline <two>", {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

describe("fetchHtml", () => {
  it("returns the page markup when the request succeeds", async () => {
    await expect(
      fetchHtml("https://example.com/", async () => htmlResponse("<html/>")),
    ).resolves.toEqual({ kind: "page", html: "<html/>" });
  });

  it("uses the caller's user agent for source-specific metadata reads", async () => {
    let userAgent: string | null = null;
    await fetchHtml(
      "https://example.com/",
      async (_url, init) => {
        userAgent = new Headers(init.headers).get("user-agent");
        return htmlResponse("<html/>");
      },
      { userAgent: "Pond/1.0" },
    );

    expect(userAgent).toBe("Pond/1.0");
  });

  it("reports a PDF as a direct file instead of rejecting it", async () => {
    await expect(
      fetchHtml(
        "https://example.com/download/report",
        async () =>
          new Response("%PDF-1.7", {
            status: 200,
            headers: { "content-type": "application/pdf" },
          }),
      ),
    ).resolves.toEqual({
      kind: "file",
      filename: "report.pdf",
      mimeType: "application/pdf",
    });
  });

  it("keeps RSS and Atom feeds on the page path", async () => {
    for (const type of ["application/rss+xml", "application/atom+xml"]) {
      await expect(
        fetchHtml(
          "https://example.com/feed",
          async () =>
            new Response("<rss><channel><title>Feed</title></channel></rss>", {
              status: 200,
              headers: { "content-type": type },
            }),
        ),
      ).resolves.toMatchObject({ kind: "page" });
    }
  });

  it("reports an SVG image as a direct file", async () => {
    await expect(
      fetchHtml(
        "https://example.com/assets/logo",
        async () =>
          new Response("<svg/>", {
            status: 200,
            headers: { "content-type": "image/svg+xml" },
          }),
      ),
    ).resolves.toEqual({
      kind: "file",
      filename: "logo.svg",
      mimeType: "image/svg+xml",
    });
  });

  it("uses the URL extension when a direct file arrives as octet-stream", async () => {
    await expect(
      fetchHtml(
        "https://example.com/files/report.pdf?download=1",
        async () =>
          new Response("%PDF-1.7", {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          }),
      ),
    ).resolves.toEqual({
      kind: "file",
      filename: "report.pdf",
      mimeType: "application/octet-stream",
    });
  });

  it("uses a known file extension when the server omits the content type", async () => {
    await expect(
      fetchHtml(
        "https://example.com/files/report.pdf",
        async () => new Response("%PDF-1.7", { status: 200 }),
      ),
    ).resolves.toEqual({
      kind: "file",
      filename: "report.pdf",
      mimeType: null,
    });
  });

  it("keeps HTML content on the page path even when the URL names a file", async () => {
    await expect(
      fetchHtml("https://example.com/report.pdf", async () =>
        htmlResponse("<html><body>download</body></html>"),
      ),
    ).resolves.toEqual({
      kind: "page",
      html: "<html><body>download</body></html>",
    });
  });

  it("reports no html on a bot wall so the caller can render the page", async () => {
    await expect(
      fetchHtml("https://example.com/", async () => htmlResponse("", 403)),
    ).resolves.toBeNull();
  });

  it("reports no html when the response headers exceed the client limit", async () => {
    /** YouTube sends more than undici's 16 KiB of headers; a browser does not. */
    await expect(
      fetchHtml("https://www.youtube.com/@XanderGouws", async () => {
        throw networkError("UND_ERR_HEADERS_OVERFLOW");
      }),
    ).resolves.toBeNull();
  });

  it("keeps other network failures transient and names the cause", async () => {
    await expect(
      fetchHtml("https://example.com/", async () => {
        throw networkError("ECONNRESET");
      }),
    ).rejects.toThrow("web fetch failed: fetch failed (ECONNRESET)");
  });

  it("defers a 429 as rate limited with the response retry-after", async () => {
    const error = await rateLimited(
      fetchHtml(
        "https://example.com/",
        async () =>
          new Response("", {
            status: 429,
            headers: { "retry-after": "60" },
          }),
      ),
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.retryAfterSec).toBe(60);
    expect(error.message).toContain("web fetch 429");
  });

  it("parses a retry-after HTTP date into seconds", async () => {
    const error = await rateLimited(
      fetchHtml(
        "https://example.com/",
        async () =>
          new Response("", {
            status: 429,
            headers: {
              "retry-after": new Date(Date.now() + 120_000).toUTCString(),
            },
          }),
      ),
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.retryAfterSec).toBeGreaterThan(100);
    expect(error.retryAfterSec).toBeLessThanOrEqual(120);
  });

  it("defers a 429 without a retry-after header", async () => {
    const error = await rateLimited(
      fetchHtml(
        "https://example.com/",
        async () => new Response("", { status: 429 }),
      ),
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.retryAfterSec).toBeUndefined();
  });

  it("treats a server error as transient and a missing page as terminal", async () => {
    await expect(
      fetchHtml("https://example.com/", async () => htmlResponse("", 503)),
    ).rejects.toThrow("web fetch 503");

    await expect(
      fetchHtml("https://example.com/", respondMissing),
    ).rejects.toThrow("web fetch 404");
    await expect(
      fetchHtml("https://example.com/", respondMissing),
    ).rejects.not.toThrow("web fetch failed");
  });

  it("converts a markdown document instead of rejecting it", async () => {
    const result = await fetchHtml(
      "https://vercel.com/design.md",
      respondMarkdown,
    );
    expect(result?.document?.format).toBe("markdown");
    expect(result?.document?.title).toBe("Design Principles");
    expect(result?.document?.bodyHtml).toContain("<h1>");
    expect(result?.document?.bodyHtml).toContain("<strong>bold</strong>");
    expect(result?.html).toContain("<title>Design Principles</title>");
  });

  it("parses markdown served as plain text when the URL names it", async () => {
    const result = await fetchHtml(
      "https://example.com/readme.md",
      respondPlainMarkdown,
    );
    expect(result?.document?.format).toBe("markdown");
  });

  it("wraps plain text in a pre block and titles it from the filename", async () => {
    const result = await fetchHtml(
      "https://example.com/llms.txt",
      respondPlainText,
    );
    expect(result?.document?.format).toBe("plain");
    expect(result?.document?.title).toBe("llms");
    expect(result?.document?.bodyHtml).toBe(
      "<pre>line one\nline &lt;two&gt;</pre>",
    );
  });

  it("reports JSON as a direct file", async () => {
    await expect(
      fetchHtml(
        "https://example.com/api",
        async () =>
          new Response("{}", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    ).resolves.toEqual({
      kind: "file",
      filename: "api.json",
      mimeType: "application/json",
    });
  });
});
