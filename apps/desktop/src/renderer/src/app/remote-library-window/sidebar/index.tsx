import { IconDots } from "@pond/icons";
import { Button, Menu } from "@pond/ui";
import type { RemoteScope } from "@shared/remote-library-contracts";
import type { CSSProperties, ReactNode } from "react";
import styles from "./styles.module.css";

export interface SidebarAction {
  label: string;
  destructive?: boolean;
  /** Draws a line above this action. */
  separated?: boolean;
  run?: () => void;
  /** Rows of a submenu, when the action needs one of a fixed set picked. */
  choices?: ReadonlyArray<{ label: string; run: () => void }>;
}

interface RowStyle extends CSSProperties {
  "--depth": number;
}

function indent(depth: number): RowStyle {
  return { "--depth": depth };
}

export function sameScope(a: RemoteScope | null, b: RemoteScope | null) {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface SidebarSectionProps {
  label: string;
  /** The button beside the heading, such as New Folder. */
  action?: { label: string; run: () => void };
  /** Shown in place of the rows when there are none. */
  empty: string;
  rows: ReadonlyArray<ReactNode>;
  children?: ReactNode;
}

export function SidebarSection({
  label,
  action,
  empty,
  rows,
  children,
}: SidebarSectionProps) {
  return (
    <nav className={styles.root} aria-label={label}>
      <div className={styles.head}>
        <h2 className={styles.title}>{label}</h2>
        {action ? (
          <Button size="sm" variant="ghost" onClick={action.run}>
            {action.label}
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className={styles.empty}>{empty}</p>
      ) : (
        <ul className={styles.list}>{rows}</ul>
      )}
      {children}
    </nav>
  );
}

export function SidebarNote({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

export function SidebarError({ children }: { children: ReactNode }) {
  return (
    <p className={styles.error} role="alert">
      {children}
    </p>
  );
}

interface SidebarRowProps {
  name: string;
  count?: number;
  depth?: number;
  /** What the row's menu is for, read after "Actions for". */
  subject: string;
  actions: ReadonlyArray<SidebarAction>;
  /** Whether the list of Saves shows this row's Saves. */
  open?: boolean;
  /** Shows this row's Saves. A row without it is only a label. */
  onOpen?: () => void;
}

export function SidebarRow({
  name,
  count,
  depth = 0,
  subject,
  actions,
  open,
  onOpen,
}: SidebarRowProps) {
  return (
    <li className={styles.row} style={indent(depth)}>
      {onOpen ? (
        <Button
          variant="bare"
          className={`${styles.name} ${styles.open}`}
          aria-pressed={open ?? false}
          onClick={onOpen}
        >
          {name}
        </Button>
      ) : (
        <span className={styles.name}>{name}</span>
      )}
      {count === undefined ? null : (
        <span className={styles.count}>{count}</span>
      )}
      <Menu.Root>
        <Menu.Trigger
          icon
          size="sm"
          variant="ghost"
          aria-label={`Actions for ${subject}`}
        >
          <IconDots />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner>
            <Menu.Popup>
              {actions.flatMap((action) => [
                action.separated ? (
                  <Menu.Separator key={`${action.label}-line`} />
                ) : null,
                action.choices ? (
                  <Menu.SubmenuRoot key={action.label}>
                    <Menu.SubmenuTrigger>
                      <Menu.ItemLabel>{action.label}</Menu.ItemLabel>
                    </Menu.SubmenuTrigger>
                    <Menu.Portal>
                      <Menu.Positioner side="inline-end" align="start">
                        <Menu.Popup>
                          {action.choices.map((choice) => (
                            <Menu.Item key={choice.label} onClick={choice.run}>
                              <Menu.ItemLabel>{choice.label}</Menu.ItemLabel>
                            </Menu.Item>
                          ))}
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.SubmenuRoot>
                ) : (
                  <Menu.Item
                    key={action.label}
                    variant={action.destructive ? "destructive" : undefined}
                    onClick={action.run}
                  >
                    <Menu.ItemLabel>{action.label}</Menu.ItemLabel>
                  </Menu.Item>
                ),
              ])}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </li>
  );
}
