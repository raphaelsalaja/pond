import type { ExcerptMediaInput, ExcerptView } from "@shared/excerpt-contracts";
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

/** Adds a comment, pinned to `phrase` when there is one. Says whether it was kept. */
export async function addExcerptComment(
  view: ExcerptView,
  text: string,
  phrase: string | null,
): Promise<boolean> {
  const result = await window.pond
    .query("excerpts.comment", {
      id: view.excerpt.id,
      text,
      quote: phrase ? { exact: phrase, prefix: "", suffix: "" } : null,
    })
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "excerpt-comment",
      title: "Couldn't add the comment",
      description: result?.error ?? "Try again.",
    });
    return false;
  }
  return true;
}

/** Rewrites a comment. Says whether it was kept. */
export async function editExcerptComment(
  view: ExcerptView,
  commentId: string,
  text: string,
): Promise<boolean> {
  const result = await window.pond
    .query("excerpts.editComment", { id: view.excerpt.id, commentId, text })
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "excerpt-comment",
      title: "Couldn't change the comment",
      description: result?.error ?? "Try again.",
    });
    return false;
  }
  return true;
}

/** Deletes a comment and offers Undo. */
export async function deleteExcerptComment(
  view: ExcerptView,
  commentId: string,
): Promise<void> {
  const result = await window.pond
    .query("excerpts.deleteComment", { id: view.excerpt.id, commentId })
    .catch(() => null);
  if (!result?.ok) {
    notify({
      id: "excerpt-comment",
      title: "Couldn't delete the comment",
      description: result?.error ?? "Try again.",
    });
    return;
  }
  notify({
    id: "excerpt-comment",
    title: "Deleted Comment",
    action: undoAction(result.token, "Couldn't put the comment back"),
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
