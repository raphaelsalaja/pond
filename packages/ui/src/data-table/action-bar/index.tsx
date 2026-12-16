import { useSelector } from "@tanstack/react-store";
import type { RowData } from "@tanstack/react-table";
import { clsx as cn } from "clsx";
import type { ReactNode } from "react";
import { useDataTable } from "../context";
import styles from "./styles.module.css";

interface ActionBarSelection {
  count: number;
  ids: Array<string>;
  clear: () => void;
}

type ActionBarRender = (selection: ActionBarSelection) => ReactNode;

function isActionBarRender(
  children: ReactNode | ActionBarRender,
): children is ActionBarRender {
  return typeof children === "function";
}

export function DataTableActionBar<T extends RowData>({
  children,
  className,
}: {
  children: ReactNode | ActionBarRender;
  className?: string;
}) {
  const { selectionStore, actions } = useDataTable<T>();
  const selectedIds = useSelector(selectionStore, (s) => s.selectedIds);
  if (selectedIds.size === 0) return null;
  const selection: ActionBarSelection = {
    count: selectedIds.size,
    ids: Array.from(selectedIds),
    clear: actions.clearSelection,
  };
  const content = isActionBarRender(children) ? children(selection) : children;
  if (content === null) return null;
  return (
    <div
      className={cn(styles.bar, className)}
      role="toolbar"
      aria-label="Bulk Actions"
    >
      {content}
    </div>
  );
}

export function DataTableActionBarDivider() {
  return <span className={styles.divider} aria-hidden />;
}
