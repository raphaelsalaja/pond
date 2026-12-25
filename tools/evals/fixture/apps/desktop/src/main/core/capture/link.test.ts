import assert from "node:assert/strict";
import { test } from "node:test";
import { kindForLink } from "./link.ts";

test("reads the kind from the link", () => {
  assert.equal(kindForLink("https://www.youtube.com/watch?v=1"), "video");
  assert.equal(kindForLink("https://example.com/cat.png"), "image");
  assert.equal(kindForLink("https://example.com/post"), "article");
});
