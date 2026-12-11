import { asSchema } from "ai";
import { expect, it, vi } from "vitest";
import { routineTools } from "../fish/routine-tools";
import { contextDependencies, libraryContext } from "./context";

/** Gemini rejects a `$ref` loop through required fields, which a recursive schema such as `z.json()` sends. */
it("sends every tool's input schema without references", async () => {
  const signal = new AbortController().signal;
  const specs = [
    ...libraryContext(
      { scope: {}, signal, onActivity: vi.fn(), onSources: vi.fn() },
      contextDependencies,
    ).tools,
    ...routineTools({ fishId: "fish", signal, onEvent: vi.fn() }),
  ];
  expect(specs.map((spec) => spec.name)).toContain("runPondOperation");
  for (const spec of specs) {
    /** The AI SDK's own conversion, so the test sees what the provider is sent. */
    const schema = JSON.stringify(await asSchema(spec.schema).jsonSchema);
    expect(schema, spec.name).not.toMatch(/"\$ref"|"\$defs"|"definitions"/);
  }
});
