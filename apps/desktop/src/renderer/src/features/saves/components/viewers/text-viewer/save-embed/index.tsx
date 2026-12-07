import log from "electron-log/renderer";
import { $applyNodeReplacement, DecoratorNode } from "lexical";
import type {
  EditorConfig,
  LexicalNode,
  NodeKey,
  SerializedLexicalNode,
  Spread,
} from "lexical";
import { useEffect } from "react";
import type { CSSProperties, JSX } from "react";
import { CardThumb } from "@/features/saves/components/card/media";
import { Card } from "@/features/saves/components/card/parts";
import { useSave } from "@/features/saves/hooks/use-saves";
import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { openSave } from "@/features/saves/lib/save-nav";
import { displayTitleForSave } from "@/features/saves/lib/text";
import { layoutAspectFor } from "@/features/saves/state/aspect";
import { SaveMention } from "../save-mention";
import styles from "./styles.module.css";

export type SerializedSaveEmbedNode = Spread<
  { saveId: string; title: string },
  SerializedLexicalNode
>;

interface FrameStyle extends CSSProperties {
  "--frame-aspect": string;
}

/**
 * Another Save shown whole inside the Note: its image, video or card. The
 * file keeps it as a `pond://item/<id>` link on its own line, titled
 * `"embed"`, so other Markdown readers still show a link.
 */
export class SaveEmbedNode extends DecoratorNode<JSX.Element> {
  __saveId: string;
  __title: string;

  constructor(saveId: string, title: string, key?: NodeKey) {
    super(key);
    this.__saveId = saveId;
    this.__title = title;
  }

  static getType(): string {
    return "save-embed";
  }

  static clone(node: SaveEmbedNode): SaveEmbedNode {
    return new SaveEmbedNode(node.__saveId, node.__title, node.__key);
  }

  static importJSON(serialized: SerializedSaveEmbedNode): SaveEmbedNode {
    return $createSaveEmbedNode(serialized.saveId, serialized.title);
  }

  exportJSON(): SerializedSaveEmbedNode {
    return {
      ...super.exportJSON(),
      saveId: this.__saveId,
      title: this.__title,
    };
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const figure = document.createElement("figure");
    figure.className = styles.block ?? "";
    return figure;
  }

  updateDOM(): boolean {
    return false;
  }

  isInline(): false {
    return false;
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
    return <SaveEmbed saveId={this.__saveId} title={this.__title} />;
  }
}

function SaveEmbed({ saveId, title }: { saveId: string; title: string }) {
  const save = useSave(saveId);

  useEffect(() => {
    void ensureSaves([saveId]).catch((cause: unknown) => {
      log.warn("[pond note] couldn't load an embedded Save", cause);
    });
  }, [saveId]);

  if (!save) return <SaveMention saveId={saveId} title={title} />;
  const label = displayTitleForSave(save) || "Untitled";
  const frameStyle: FrameStyle = {
    "--frame-aspect": String(layoutAspectFor(save)),
  };
  return (
    <Card.Select
      className={styles.embed}
      style={frameStyle}
      aria-label={`Open ${label}`}
      onClick={() => openSave(saveId)}
    >
      <Card.Media className={styles.media}>
        <Card.Frame className={styles.frame}>
          <CardThumb save={save} view="grid" width={480} />
        </Card.Frame>
      </Card.Media>
      <Card.Meta className={styles.meta} title={label} />
    </Card.Select>
  );
}

export function $createSaveEmbedNode(
  saveId: string,
  title: string,
): SaveEmbedNode {
  return $applyNodeReplacement(new SaveEmbedNode(saveId, title));
}

export function $isSaveEmbedNode(
  node: LexicalNode | null | undefined,
): node is SaveEmbedNode {
  return node?.getType() === SaveEmbedNode.getType();
}
