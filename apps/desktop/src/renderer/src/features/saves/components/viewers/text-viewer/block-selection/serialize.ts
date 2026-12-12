import { $isElementNode } from "lexical";
import type { LexicalNode, SerializedLexicalNode } from "lexical";

export function serializeNode(node: LexicalNode): SerializedLexicalNode {
  if ($isElementNode(node)) {
    const json = node.exportJSON();
    json.children = node.getChildren().map(serializeNode);
    return json;
  }
  return node.exportJSON();
}
