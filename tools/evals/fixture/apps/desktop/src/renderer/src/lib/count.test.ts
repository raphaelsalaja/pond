import assert from "node:assert/strict";
import { test } from "node:test";
import { saveCount } from "./count.ts";

test("uses the singular for one", () => {
  assert.equal(saveCount(1), "1 item");
  assert.equal(saveCount(3), "3 items");
});
