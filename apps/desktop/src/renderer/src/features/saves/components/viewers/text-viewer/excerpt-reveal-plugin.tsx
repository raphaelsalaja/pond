import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useEffect } from "react";
import {
  onPendingReveal,
  takePendingNoteReveal,
} from "@/features/excerpts/state/reveal";

/**
 * Shows an Excerpt's passage when its source opens from the Excerpt. The
 * highlight stays until the next click or key press in the Note, like Find.
 */
export function ExcerptRevealPlugin({ saveId }: { saveId: string }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    let frame = 0;
    let closed = false;
    /** Clears the painted passage, once there is one. */
    let clear: (() => void) | null = null;
    const reveal = () => {
      cancelAnimationFrame(frame);
      /** One frame after the editor draws, so the Note's text is on the page. */
      frame = requestAnimationFrame(() => {
        const root = editor.getRootElement();
        if (!root || !root.textContent?.trim()) return;
        const pending = takePendingNoteReveal(saveId);
        const quote = pending?.quote;
        if (!pending || !quote) return;
        /** Loads the passage finder only when there's a passage to find. */
        void import("./excerpt-reveal").then((passage) => {
          if (closed || editor.getRootElement() !== root) return;
          const range = passage.passageRange(root, quote, pending.hint);
          if (!range) return;
          passage.paintPassage(
            range,
            document.documentElement.dataset.reduceMotion !== undefined,
          );
          clear = passage.clearPassage;
        });
      });
    };
    const dismiss = () => {
      if (!clear) return;
      clear();
      clear = null;
    };
    reveal();
    const offPending = onPendingReveal(reveal);
    const offUpdate = editor.registerUpdateListener(reveal);
    let listening: HTMLElement | null = null;
    const listen = (root: HTMLElement | null) => {
      listening?.removeEventListener("pointerdown", dismiss);
      listening?.removeEventListener("keydown", dismiss);
      listening = root;
      root?.addEventListener("pointerdown", dismiss);
      root?.addEventListener("keydown", dismiss);
    };
    const offRoot = editor.registerRootListener((root) => {
      listen(root);
      if (root) reveal();
    });
    return () => {
      cancelAnimationFrame(frame);
      offPending();
      offUpdate();
      offRoot();
      listen(null);
      closed = true;
      clear?.();
    };
  }, [editor, saveId]);

  return null;
}
