import { expect, it } from "vitest";
import { withoutAgentHeld } from "./derived-text";

const AGENT = "agent:test-model";
const local = {
  caption: "Local caption.",
  captionModel: "local-model",
  ocrText: "LOCAL",
  ocrModel: "local-model",
};

it("drops only the fields an agent holds", () => {
  expect(withoutAgentHeld(local, { ocrModel: AGENT })).toEqual({
    caption: "Local caption.",
    captionModel: "local-model",
  });
  expect(withoutAgentHeld(local, { captionModel: "older-model" })).toEqual(
    local,
  );
});

it("replaces the agent text a person asked for, unless the agent wrote again or the result is empty", () => {
  const held = { captionModel: AGENT, ocrModel: AGENT };
  const caption = { caption: "Local caption.", captionModel: "local-model" };
  expect(withoutAgentHeld(local, held, { captionModel: AGENT })).toEqual(
    caption,
  );
  expect(
    withoutAgentHeld(caption, held, { captionModel: "agent:earlier-model" }),
  ).toEqual({});
  expect(
    withoutAgentHeld({ ...caption, caption: null }, held, {
      captionModel: AGENT,
    }),
  ).toEqual({});
});
