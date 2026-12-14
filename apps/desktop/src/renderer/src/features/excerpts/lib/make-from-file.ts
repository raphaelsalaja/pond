import type { ExcerptMediaInput } from "@shared/excerpt-contracts";
import { notify } from "@/shared/lib/toast";

/** Keeps part of a PDF, image, video or audio file. Says whether it was kept. */
export async function makeExcerptFromFile(
  input: ExcerptMediaInput,
): Promise<boolean> {
  const result = await window.pond
    .query("excerpts.createMedia", input)
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "file-excerpt",
      title: "Couldn't make an Excerpt",
      description: result?.error ?? "Try again.",
    });
    return false;
  }
  notify({
    id: "file-excerpt",
    title: "Made an Excerpt",
    description: "Find it under Excerpts in this Save's details.",
  });
  return true;
}
