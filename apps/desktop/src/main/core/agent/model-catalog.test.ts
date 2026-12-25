import { describe, expect, it } from "vitest";
import { catalogModelsForProvider, createModelCatalog } from "./model-catalog";
import snapshot from "./model-catalog-snapshot.json";

const entries = [
  {
    id: "openai/test",
    name: "Official Name",
    type: "language",
    context_window: 200_000,
    max_tokens: 8192,
    tags: [" Vision ", "FAST"],
    reasoning_options: [
      { type: "effort", values: ["LOW", "high", "unsupported"] },
      { type: "budget_tokens" },
    ],
    pricing: { input: "0.000001", output: "0.000002" },
  },
  {
    id: "anthropic/claude-test.5",
    name: "Claude Test 5",
    type: "language",
    tags: [],
  },
  { id: "google/gemini-test", name: "Gemini Test", type: "language", tags: [] },
  { id: "xai/grok-test", name: "Grok Test", type: "language", tags: [] },
  { id: "openai/image-test", name: "Image Test", type: "image", tags: [] },
];

it("fetches a public catalog without credentials and deduplicates concurrent loads", async () => {
  let calls = 0;
  const load = createModelCatalog(async (url, options) => {
    calls++;
    expect(url).toBe("https://ai-gateway.vercel.sh/v1/models");
    expect(options?.headers).toBeUndefined();
    return Response.json({ data: entries });
  });
  const [first, second] = await Promise.all([load(), load()]);
  expect(first).toEqual(second);
  expect(first.models).toHaveLength(4);
  await load();
  expect(calls).toBe(1);
});

it("uses catalog names and metadata while preserving native inference IDs", () => {
  expect(
    catalogModelsForProvider("openai", entries, [
      {
        id: "test",
        name: "Generated Name",
        modelCapabilities: {
          text: true,
          vision: true,
          audio: false,
          tools: true,
        },
      },
    ]),
  ).toEqual([
    {
      id: "test",
      name: "Official Name",
      catalogId: "openai/test",
      contextWindow: 200_000,
      maxOutputTokens: 8192,
      capabilities: ["vision", "fast"],
      modelCapabilities: {
        text: true,
        vision: true,
        audio: false,
        tools: true,
      },
      reasoningOptions: ["low", "high"],
      pricing: {
        input: "0.000001",
        output: "0.000002",
        cachedInput: undefined,
        cacheCreation: undefined,
      },
    },
  ]);
  expect(
    catalogModelsForProvider("anthropic", entries, [
      { id: "claude-test-5-20260101", name: "Claude Test 5" },
    ])[0]?.id,
  ).toBe("claude-test-5-20260101");
});

it("maps Google to Pond providers and makes previews unselectable", () => {
  expect(catalogModelsForProvider("openai", entries)[0]).toMatchObject({
    id: "openai/test",
    modelCapabilities: {
      text: true,
      vision: true,
      audio: false,
      tools: false,
    },
  });
  expect(catalogModelsForProvider("gemini", entries)[0]).toMatchObject({
    id: "google/gemini-test",
    available: false,
    modelCapabilities: {
      text: true,
      vision: false,
      audio: false,
      tools: false,
    },
  });
  expect(catalogModelsForProvider("xai", entries)[0]?.name).toBe("Grok Test");
  expect(
    catalogModelsForProvider("mistral", [
      {
        id: "mistral/codestral",
        name: "Codestral",
        type: "language",
        tags: [],
      },
    ])[0]?.id,
  ).toBe("mistral/codestral");
  expect(catalogModelsForProvider("ollama", entries)).toEqual([]);
});

it("does not invent aliases or overwrite local inventories", () => {
  const native = [{ id: "custom-name", name: "My Model" }];
  expect(catalogModelsForProvider("deepseek", entries, native)).toEqual(native);
  expect(catalogModelsForProvider("azure", entries, native)).toEqual(native);
  expect(catalogModelsForProvider("ollama", entries, native)).toEqual(native);
});

it("retains the last good catalog after a failed refresh and retries", async () => {
  let time = 0;
  let fail = false;
  const load = createModelCatalog(
    async () =>
      fail
        ? new Response(null, { status: 503 })
        : Response.json({ data: entries }),
    () => time,
  );
  const first = await load();
  time = 300_001;
  fail = true;
  const stale = await load();
  expect(stale.models).toEqual(first.models);
  expect(stale.error).toContain("last loaded catalog");
  fail = false;
  expect((await load()).error).toBeUndefined();
});

it("rejects malformed catalogs without caching the failure", async () => {
  let calls = 0;
  const load = createModelCatalog(async () => {
    calls++;
    return Response.json(
      calls === 1 ? { data: [{ id: "bad" }] } : { data: entries },
    );
  });
  expect(await load()).toMatchObject({
    models: [],
    error: expect.stringContaining("Could not load"),
  });
  expect((await load()).models).toHaveLength(4);
});

it("falls back to the shipped catalog until a download lands", async () => {
  let fail = true;
  const shipped = [
    { id: "openai/shipped", name: "Shipped Name", type: "language", tags: [] },
  ];
  const load = createModelCatalog(
    async () =>
      fail
        ? new Response(null, { status: 503 })
        : Response.json({ data: entries }),
    () => 0,
    () => shipped,
  );
  expect(await load()).toEqual({ models: shipped });
  fail = false;
  expect((await load()).models).toHaveLength(4);
});

it("ships a catalog that still parses", async () => {
  const load = createModelCatalog(async () => Response.json(snapshot));
  const loaded = await load();
  expect(loaded.error).toBeUndefined();
  expect(loaded.models.length).toBeGreaterThan(100);
});

const has =
  (id: string): Parameters<ReturnType<typeof createModelCatalog>>[0] =>
  (models) =>
    models.some((model) => model.id === id);

describe("for a chat reply", () => {
  const shipped = [
    { id: "openai/shipped", name: "Shipped Name", type: "language", tags: [] },
  ];

  /** Each download stays open until the test answers it. */
  function catalog() {
    const downloads: Array<PromiseWithResolvers<Response>> = [];
    const clock = { time: 0 };
    const load = createModelCatalog(
      () => {
        const download = Promise.withResolvers<Response>();
        downloads.push(download);
        return download.promise;
      },
      () => clock.time,
      () => shipped,
    );
    const answer = (data: Array<object>) =>
      downloads.at(-1)?.resolve(Response.json({ data }));
    const fail = () => downloads.at(-1)?.reject(new Error("timed out"));
    return { load, downloads, clock, answer, fail };
  }

  async function withOldCopy() {
    const held = catalog();
    const first = held.load();
    held.answer(entries);
    await first;
    held.clock.time = 300_001;
    return held;
  }

  it("waits for the first download", async () => {
    const { load, downloads, answer } = catalog();
    const reply = load(has("openai/shipped"));
    expect(downloads).toHaveLength(1);
    answer(entries);
    expect((await reply).models).toHaveLength(4);
  });

  it("uses an old copy at once and refreshes it once for several replies", async () => {
    const { load, downloads, answer } = await withOldCopy();
    const replies = await Promise.all([
      load(has("openai/test")),
      load(has("openai/test")),
      load(has("xai/grok-test")),
    ]);
    expect(replies.map((reply) => reply.models.length)).toEqual([4, 4, 4]);
    expect(downloads).toHaveLength(2);

    const settings = load();
    answer(entries.slice(0, 1));
    expect((await settings).models).toHaveLength(1);
    expect((await load(has("openai/test"))).models).toHaveLength(1);
    expect(downloads).toHaveLength(2);
  });

  it("waits for a refresh when the old copy lacks the model", async () => {
    const { load, downloads, answer } = await withOldCopy();
    const reply = load(has("openai/new"));
    answer([...entries, { ...entries[0], id: "openai/new" }]);
    expect((await reply).models.map((model) => model.id)).toContain(
      "openai/new",
    );
    expect(downloads).toHaveLength(2);
  });

  it("waits a minute after a failed refresh before asking again", async () => {
    const { load, downloads, clock, fail } = await withOldCopy();
    await load(has("openai/test"));
    const settings = load();
    fail();
    expect((await settings).error).toContain("last loaded catalog");
    clock.time += 59_999;
    expect((await load(has("openai/test"))).models).toHaveLength(4);
    expect(downloads).toHaveLength(2);
    clock.time += 1;
    expect((await load(has("openai/test"))).models).toHaveLength(4);
    expect(downloads).toHaveLength(3);
  });

  it("uses the shipped catalog after a failed first download, without asking again", async () => {
    const { load, downloads, fail } = catalog();
    const first = load(has("openai/shipped"));
    fail();
    expect(await first).toEqual({ models: shipped });
    expect(await load(has("openai/shipped"))).toEqual({ models: shipped });
    expect(downloads).toHaveLength(1);
  });

  it("asks at once after a failure for Settings or a model it doesn't hold", async () => {
    const { load, downloads, answer, fail } = catalog();
    const first = load(has("openai/shipped"));
    fail();
    await first;
    const unknown = load(has("openai/new"));
    expect(downloads).toHaveLength(2);
    fail();
    await unknown;
    const settings = load();
    expect(downloads).toHaveLength(3);
    answer(entries);
    expect((await settings).models).toHaveLength(4);
  });
});
