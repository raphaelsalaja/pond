/**
 * Refreshes the model data Pond ships with. Vercel AI Gateway's catalog gives
 * names, context sizes and prices for first run and offline; models.dev says
 * which models a provider no longer serves. Keeps only the fields Pond reads.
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
const MODELS_DEV_URL = "https://models.dev/api.json";
const DEPRECATED_OUT = new URL(
  "../src/main/core/agent/deprecated-models.json",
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

const directory = await fetch(MODELS_DEV_URL, {
  signal: AbortSignal.timeout(30_000),
});
if (!directory.ok) {
  throw new Error(`models.dev request failed: ${directory.status}`);
}
/** Keyed by models.dev provider, each with the model IDs it marks deprecated. */
const deprecated = Object.fromEntries(
  Object.entries(await directory.json())
    .map(([provider, entry]) => [
      provider,
      Object.entries(entry.models ?? {})
        .flatMap(([id, model]) => (model.status === "deprecated" ? [id] : []))
        .sort(),
    ])
    .filter(([, ids]) => ids.length)
    .sort(([a], [b]) => a.localeCompare(b)),
);

await writeFile(OUT, `${JSON.stringify({ data: models })}\n`);
await writeFile(DEPRECATED_OUT, `${JSON.stringify(deprecated)}\n`);
execFileSync(
  fileURLToPath(new URL("../../../node_modules/.bin/oxfmt", import.meta.url)),
  [fileURLToPath(OUT), fileURLToPath(DEPRECATED_OUT)],
);
console.log(`Wrote ${models.length} models to ${OUT.pathname}`);
console.log(
  `Wrote ${Object.values(deprecated).flat().length} deprecated models to ${DEPRECATED_OUT.pathname}`,
);
