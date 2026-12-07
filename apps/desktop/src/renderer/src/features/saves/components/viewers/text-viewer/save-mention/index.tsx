import { IconNote } from "@pond/icons";
import { Chip } from "@pond/ui";
import { $applyNodeReplacement, DecoratorNode } from "lexical";
import type {
  EditorConfig,
  LexicalNode,
  NodeKey,
  SerializedLexicalNode,
  Spread,
} from "lexical";
import type { JSX } from "react";
import { useSave } from "@/features/saves/hooks/use-saves";
import { openSave } from "@/features/saves/lib/save-nav";
import { displayTitleForSave } from "@/features/saves/lib/text";
import styles from "./styles.module.css";

const SAVE_LINK = /^pond:\/\/item\/([^/?#]+)/;

/** The Save a `pond://item/<id>` link points at, or null for any other link. */
export function saveIdFromLink(href: string): string | null {
  const match = SAVE_LINK.exec(href);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function saveLink(id: string): string {
  return `pond://item/${encodeURIComponent(id)}`;
}

export type SerializedSaveMentionNode = Spread<
  { saveId: string; title: string },
  SerializedLexicalNode
>;

/**
 * An @ mention of another Save. The file keeps it as a Markdown link to
 * `pond://item/<id>`, with the title at the time it was written as its text.
 */
export class SaveMentionNode extends DecoratorNode<JSX.Element> {
  __saveId: string;
  __title: string;

  constructor(saveId: string, title: string, key?: NodeKey) {
    super(key);
    this.__saveId = saveId;
    this.__title = title;
  }

  static getType(): string {
    return "save-mention";
  }

  static clone(node: SaveMentionNode): SaveMentionNode {
    return new SaveMentionNode(node.__saveId, node.__title, node.__key);
  }

  static importJSON(serialized: SerializedSaveMentionNode): SaveMentionNode {
    return $createSaveMentionNode(serialized.saveId, serialized.title);
  }

  exportJSON(): SerializedSaveMentionNode {
    return {
      ...super.exportJSON(),
      saveId: this.__saveId,
      title: this.__title,
    };
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const span = document.createElement("span");
    span.className = styles.mention ?? "";
    return span;
  }

  updateDOM(): boolean {
    return false;
  }

  isInline(): true {
    return true;
  }

  isKeyboardSelectable(): boolean {
    return true;
  }

  getSaveId(): string {
    return this.__saveId;
  }

  getTitle(): string {
    return this.__title;
  }

  getTextContent(): string {
    return this.__title;
  }

  decorate(): JSX.Element {
    return <SaveMention saveId={this.__saveId} title={this.__title} />;
  }
}

function SaveMention({ saveId, title }: { saveId: string; title: string }) {
  const save = useSave(saveId);
  const label = save ? displayTitleForSave(save) : title;
  return (
    <Chip.Link
      href={saveLink(saveId)}
      onClick={(event) => {
        event.preventDefault();
        openSave(saveId);
      }}
    >
      <Chip.Icon>
        <IconNote />
      </Chip.Icon>
      <Chip.Label>{label || "Untitled"}</Chip.Label>
    </Chip.Link>
  );
}

export function $createSaveMentionNode(
  saveId: string,
  title: string,
): SaveMentionNode {
  return $applyNodeReplacement(new SaveMentionNode(saveId, title));
}

export function $isSaveMentionNode(
  node: LexicalNode | null | undefined,
): node is SaveMentionNode {
  return node?.getType() === SaveMentionNode.getType();
}
