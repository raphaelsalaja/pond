import { afterEach, expect, it } from "vitest";
import { normalise } from "@/features/saves/lib/reconcile";
import { pool } from "@/features/saves/pool";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { autoTitleEnricher } from "./auto-title";

afterEach(() => pool.clear());

it("generates an automatic title from an agent caption", async () => {
  const caption = "A red bicycle.";
  const save = normalise(
    wireSave({
      id: "auto-title-save",
      title: null,
      caption,
      captionModel: "agent:test-model",
    }),
  );
  if (!save) throw new Error("Fixture must produce a Save.");
  pool.upsert(save);
  bridge.use({ tx: async () => undefined });

  expect(autoTitleEnricher.eligible(save)).toBe(true);
  await autoTitleEnricher.run(save);
  expect(pool.get(save.id)?.title).toBe(caption);
  expect(bridge.spy("tx")).toHaveBeenCalledWith(
    expect.objectContaining({
      id: save.id,
      patch: { title: caption },
    }),
  );
});
