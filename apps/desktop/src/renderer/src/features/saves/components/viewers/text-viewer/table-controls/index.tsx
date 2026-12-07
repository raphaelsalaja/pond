import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $insertTableColumnAtNode,
  $insertTableRowAtNode,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import type { TableNode } from "@lexical/table";
import { IconPlus } from "@pond/icons";
import { Button } from "@pond/ui";
import { isElement } from "@pond/ui/dom";
import { $getNearestNodeFromDOMNode, $getNodeByKey } from "lexical";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./styles.module.css";

interface HoveredTable {
  key: string;
  rect: DOMRect;
}

/** The last cell of the table's last row, or of its first row for a new column. */
function lastCell(table: TableNode, row: "first" | "last") {
  const rows = table.getChildren().filter($isTableRowNode);
  const target = row === "first" ? rows[0] : rows.at(-1);
  const cell = target?.getLastChild();
  return $isTableCellNode(cell) ? cell : null;
}

/** "Add row" under a table and "Add column" beside it, shown while the pointer is over the table. */
export function TableControls() {
  const [editor] = useLexicalComposerContext();
  const [hovered, setHovered] = useState<HoveredTable | null>(null);

  useEffect(() => {
    const root = editor.getRootElement();
    const host = root?.parentElement;
    if (!root || !host) return;
    const onMove = (event: PointerEvent) => {
      const target = isElement(event.target) ? event.target : null;
      if (target?.closest(`.${styles.control}`)) return;
      const table = target?.closest("table");
      if (!table || !root.contains(table)) {
        setHovered(null);
        return;
      }
      const key = editor.read(() => {
        const node = $getNearestNodeFromDOMNode(table);
        return $isTableNode(node) ? node.getKey() : null;
      });
      setHovered(key ? { key, rect: table.getBoundingClientRect() } : null);
    };
    const onLeave = (event: PointerEvent) => {
      const next = isElement(event.relatedTarget) ? event.relatedTarget : null;
      if (next?.closest(`.${styles.control}`)) return;
      setHovered(null);
    };
    const onScroll = () => setHovered(null);
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerleave", onLeave);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [editor]);

  if (!hovered) return null;

  const add = (kind: "row" | "column") => {
    editor.update(() => {
      const table = $getNodeByKey(hovered.key);
      if (!$isTableNode(table)) return;
      const cell = lastCell(table, kind === "row" ? "last" : "first");
      if (!cell) return;
      if (kind === "row") $insertTableRowAtNode(cell, true);
      else $insertTableColumnAtNode(cell, true, false);
    });
    setHovered(null);
  };

  const { rect } = hovered;
  return createPortal(
    <>
      <Button
        variant="bare"
        className={styles.control}
        data-edge="bottom"
        aria-label="Add Row"
        style={{ left: rect.left, top: rect.bottom + 2, width: rect.width }}
        onClick={() => add("row")}
      >
        <IconPlus />
      </Button>
      <Button
        variant="bare"
        className={styles.control}
        data-edge="right"
        aria-label="Add Column"
        style={{ left: rect.right + 2, top: rect.top, height: rect.height }}
        onClick={() => add("column")}
      >
        <IconPlus />
      </Button>
    </>,
    document.body,
  );
}
