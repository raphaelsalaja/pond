import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Save } from "@pond/schema/db";
import { afterEach, describe, expect, it } from "vitest";
import {
  readEnrichmentSidecar,
  writeEnrichmentSidecar,
} from "./enrichment-sidecar";
import { carousel } from "./split-save.fixtures";

const roots: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("enrichment sidecar", () => {
  it("round-trips portable sensitive-content metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-enrichment-test-"));
    roots.push(root);
    const dir = join(root, "items", "save-1.info");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "enrichment.json"),
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: 1,
        data: {
          sensitiveScore: 0.91,
          sensitiveModel: "model@revision",
        },
      }),
    );

    expect(await readEnrichmentSidecar("save-1", root)).toEqual({
      sensitiveScore: 0.91,
      sensitiveModel: "model@revision",
    });
  });

  it("does not recreate the folder of a Save purged while enrichment ran", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-enrichment-test-"));
    roots.push(root);
    const save = enrichedSave("purged");

    await writeEnrichmentSidecar(save, root);

    await expect(access(join(root, "items", "purged.info"))).rejects.toThrow();
  });

  it("writes the sidecar next to the Save's record", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-enrichment-test-"));
    roots.push(root);
    const dir = join(root, "items", "live.info");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "info.json"), "{}");

    await writeEnrichmentSidecar(enrichedSave("live"), root);

    expect(await readEnrichmentSidecar("live", root)).toMatchObject({
      caption: "A heron",
      captionModel: "model@revision",
    });
  });
});

function enrichedSave(id: string): Save {
  return carousel({ id, caption: "A heron", captionModel: "model@revision" });
}
