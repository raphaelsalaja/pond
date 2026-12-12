/**
 * Refreshes the model catalog Pond ships with, so names, context sizes and
 * prices show on first run and offline. Keeps only the fields Pond reads.
 * Run with `pnpm --filter @pond/desktop models:snapshot`.
 */
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const CATALOG_URL = "https://ai-gateway.vercel.sh/v1/models";
const OUT = new URL(
  "../src/main/core/agent/model-catalog-snapshot.json",
  import.meta.url,
);
const PRICING = ["input", "output", "input_cache_read", "input_cache_write"];

const response = await fetch(CATALOG_URL, {
  signal: AbortSignal.timeout(20_000),
});
if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
const { data } = await response.json();

const models = data
  .filter((model) => model.type === "language")
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((model) => {
    const pricing = model.pricing
      ? Object.fromEntries(
          PRICING.flatMap((key) =>
            model.pricing[key] === undefined ? [] : [[key, model.pricing[key]]],
          ),
        )
      : undefined;
    return {
      id: model.id,
      name: model.name,
      type: model.type,
      description: model.description ?? undefined,
      context_window: model.context_window ?? undefined,
      max_tokens: model.max_tokens ?? undefined,
      tags: model.tags ?? [],
      reasoning_options: model.reasoning_options ?? undefined,
      pricing,
    };
  });

await writeFile(OUT, `${JSON.stringify({ data: models })}\n`);
execFileSync(
  fileURLToPath(new URL("../../../node_modules/.bin/oxfmt", import.meta.url)),
  [fileURLToPath(OUT)],
);
console.log(`Wrote ${models.length} models to ${OUT.pathname}`);
