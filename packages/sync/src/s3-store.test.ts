import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createS3Store } from "./s3-store";

/**
 * Runs against a real bucket only when `POND_SYNC_TEST_S3_ENDPOINT`, `_REGION`,
 * `_BUCKET`, `_ACCESS_KEY_ID` and `_SECRET_ACCESS_KEY` are set, such as a
 * Cloudflare R2 bucket or a local MinIO. Each run writes under its own prefix.
 */
const env = {
  endpoint: process.env.POND_SYNC_TEST_S3_ENDPOINT,
  region: process.env.POND_SYNC_TEST_S3_REGION ?? "auto",
  bucket: process.env.POND_SYNC_TEST_S3_BUCKET,
  accessKeyId: process.env.POND_SYNC_TEST_S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.POND_SYNC_TEST_S3_SECRET_ACCESS_KEY,
};

describe.skipIf(!env.bucket || !env.accessKeyId || !env.secretAccessKey)(
  "S3 store against a live bucket",
  () => {
    it("puts, gets, checks and lists objects", async () => {
      const store = createS3Store({
        endpoint: env.endpoint,
        region: env.region,
        bucket: env.bucket ?? "",
        accessKeyId: env.accessKeyId ?? "",
        secretAccessKey: env.secretAccessKey ?? "",
        prefix: `pond-sync-test/${randomBytes(6).toString("hex")}`,
      });
      const body = new Uint8Array(randomBytes(1024));
      expect(await store.get("v1/devices/a/head")).toBeNull();
      expect(await store.exists("v1/devices/a/head")).toBe(false);
      await store.put("v1/devices/a/head", body);
      await store.put("v1/devices/b c/head", body);
      expect(await store.get("v1/devices/a/head")).toEqual(body);
      expect(await store.exists("v1/devices/a/head")).toBe(true);
      expect(await store.listFolders("v1/devices/")).toEqual(["a", "b c"]);
    });
  },
);
