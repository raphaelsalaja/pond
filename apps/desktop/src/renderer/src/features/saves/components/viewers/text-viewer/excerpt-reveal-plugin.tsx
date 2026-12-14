import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useEffect } from "react";
import { onPendingReveal, takePendingReveal } from "@/features/excerpts";
import { clearPassage, paintPassage, passageRange } from "./excerpt-reveal";

/**
 * Shows an Excerpt's passage when its source opens from the Excerpt. The
 * highlight stays until the next click or key press in the Note, like Find.
 */
export function ExcerptRevealPlugin({ saveId }: { saveId: string }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    let frame = 0;
    let painted = false;
    const reveal = () => {
      cancelAnimationFrame(frame);
      /** One frame after the editor draws, so the Note's text is on the page. */
      frame = requestAnimationFrame(() => {
        const root = editor.getRootElement();
        if (!root || !root.textContent?.trim()) return;
        const pending = takePendingReveal(saveId);
        if (!pending?.quote) return;
        const range = passageRange(root, pending.quote, pending.hint);
        if (!range) return;
        paintPassage(
          range,
          document.documentElement.dataset.reduceMotion !== undefined,
        );
        painted = true;
      });
    };
    const dismiss = () => {
      if (!painted) return;
      painted = false;
      clearPassage();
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
      clearPassage();
    };
  }, [editor, saveId]);

  return null;
}
