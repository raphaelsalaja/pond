import type { Capture } from "@pond/schema/raw";
import { describe, expect, it } from "vitest";
import { inlineCaptureAvatars } from "./inline-card-avatars";

function capture(url: string): Capture {
  return {
    id: "post-1",
    source: "threads",
    url: "https://www.threads.net/@alice/post/abc",
    description: "A post",
    media: [{ type: "image", url }],
  };
}

describe("inlineCaptureAvatars card media tracking", () => {
  it("reports card imagery that neither disk nor the remote CDN could provide", async () => {
    const url = "http://127.0.0.1:9/image-1.jpg";

    const inlined = await inlineCaptureAvatars(capture(url), {
      id: "save-1",
      files: [],
    });

    expect(inlined.unresolvedCardMedia).toEqual([url]);
    expect(inlined.capture.media[0]?.url).toBe(url);
  });
});
