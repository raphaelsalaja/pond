import { expect, it } from "vitest";
import { defaultVisibleIds } from "../../../shared/provider-models";
import { markDeprecated } from "./deprecated-models";
import deprecatedIds from "./deprecated-models.json";

it("marks the models models.dev lists as deprecated for that provider", () => {
  const retired = deprecatedIds.openai[0];
  if (!retired) throw new Error("The shipped list has no OpenAI models");
  const models = markDeprecated("openai", [
    { id: retired, name: "Retired" },
    { id: "not-a-retired-model", name: "Current" },
  ]);
  expect(models.map((model) => model.deprecated)).toEqual([true, undefined]);
  expect(markDeprecated("ollama", [{ id: retired, name: "Local" }])).toEqual([
    { id: retired, name: "Local" },
  ]);
});

it("leaves deprecated models out of pickers unless nothing else is left", () => {
  expect(
    defaultVisibleIds([
      { id: "old", name: "Old", deprecated: true },
      { id: "new", name: "New" },
      { id: "gone", name: "Gone", available: false },
    ]),
  ).toEqual(["new"]);
  expect(
    defaultVisibleIds([{ id: "old", name: "Old", deprecated: true }]),
  ).toEqual(["old"]);
});
