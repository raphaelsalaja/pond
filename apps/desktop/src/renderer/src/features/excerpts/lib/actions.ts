import type { ExcerptView } from "@shared/excerpt-contracts";
import { libraryExcerptLink } from "@shared/library-links";
import { notify } from "@/shared/lib/toast";

function undoAction(token: string, failedTitle: string) {
  return {
    label: "Undo",
    onClick: () => {
      void window.pond.query("excerpts.undo", { token }).then(
        (restored) => {
          if (!restored.ok) {
            notify({
              id: "excerpt-undo",
              title: failedTitle,
              description: restored.error,
            });
          }
        },
        () => notify({ id: "excerpt-undo", title: failedTitle }),
      );
    },
  };
}

/** Takes the passage as its source has it now, and offers Undo. */
export async function updateExcerptFromSource(
  view: ExcerptView,
): Promise<void> {
  const result = await window.pond
    .query("excerpts.updateFromSource", { id: view.excerpt.id })
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "excerpt-update",
      title: "Couldn't update the Excerpt",
      description: result?.error ?? "Try again.",
    });
    return;
  }
  notify({
    id: "excerpt-update",
    title: "Updated Excerpt",
    action: undoAction(result.token, "Couldn't undo the update"),
  });
}

/** Deletes an Excerpt and offers Undo, which puts it back with its images. */
export async function deleteExcerptWithUndo(view: ExcerptView): Promise<void> {
  const result = await window.pond
    .query("excerpts.delete", { id: view.excerpt.id })
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "excerpt-delete",
      title: "Couldn't delete the Excerpt",
      description: result?.error ?? "Try again.",
    });
    return;
  }
  const { token } = result;
  notify({
    id: "excerpt-delete",
    title: "Deleted Excerpt",
    action: token
      ? undoAction(token, "Couldn't put the Excerpt back")
      : undefined,
  });
}

/** Copies the snapshot as Markdown, the way it was kept. */
export function copyExcerptMarkdown(view: ExcerptView): void {
  void navigator.clipboard.writeText(view.excerpt.body).then(
    () => notify({ id: "excerpt-copy", title: "Copied Markdown" }),
    () => notify({ id: "excerpt-copy", title: "Couldn't copy. Try again." }),
  );
}

/** Copies a `pond://excerpt/` link that opens the passage in its source. */
export function copyExcerptLink(view: ExcerptView): void {
  const link = libraryExcerptLink(window.pond.libraryId(), view.excerpt.id);
  void navigator.clipboard.writeText(link).then(
    () => notify({ id: "excerpt-copy", title: "Copied Link" }),
    () => notify({ id: "excerpt-copy", title: "Couldn't copy. Try again." }),
  );
}
