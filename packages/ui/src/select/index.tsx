import { Select as Base } from "@base-ui/react/select";
import { IconCheck as Check, IconChevronDown as Expand } from "@pond/icons";
import { clsx as cn } from "clsx";
import { createContext, use, useCallback, useRef } from "react";
import type { Ref } from "react";
import { renderSelectSpec } from "./items";
import type { SelectItemSpec } from "./items";
import styles from "./styles.module.css";

export type { SelectItemSpec } from "./items";

type TriggerRef = { current: HTMLElement | null };

/** The open list measures its room from the trigger. */
const TriggerContext = createContext<TriggerRef>({ current: null });

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if ("current" in ref) ref.current = value;
  else ref(value);
}

function Root<Value, Multiple extends boolean | undefined = false>(
  props: Base.Root.Props<Value, Multiple>,
) {
  const trigger = useRef<HTMLElement>(null);
  return (
    <TriggerContext value={trigger}>
      <Base.Root {...props} />
    </TriggerContext>
  );
}

function Label({ className, ...props }: Base.Label.Props) {
  return <Base.Label className={cn(styles.label, className)} {...props} />;
}

interface TriggerProps extends Base.Trigger.Props {
  /** `field` is a raised, borderless trigger for inspector rows. */
  variant?: "secondary" | "chip" | "field";
  size?: "sm" | "md";
  width?: "full" | "auto";
}

function Trigger({
  className,
  variant = "secondary",
  size = "sm",
  width,
  children,
  ref,
  ...props
}: TriggerProps) {
  const triggerRef = use(TriggerContext);
  const attach = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      assignRef(ref, node);
    },
    [triggerRef, ref],
  );
  return (
    <Base.Trigger
      ref={attach}
      data-variant={variant}
      data-size={size}
      data-width={width}
      className={cn(styles.trigger, className)}
      {...props}
    >
      {children}
      <Icon>
        <Expand size={12} />
      </Icon>
    </Base.Trigger>
  );
}

function Value({ className, ...props }: Base.Value.Props) {
  return <Base.Value className={cn(styles.value, className)} {...props} />;
}

function Icon({ className, ...props }: Base.Icon.Props) {
  return <Base.Icon className={cn(styles.icon, className)} {...props} />;
}

function Backdrop({ className, ...props }: Base.Backdrop.Props) {
  return (
    <Base.Backdrop className={cn(styles.backdrop, className)} {...props} />
  );
}

function Portal(props: Base.Portal.Props) {
  return <Base.Portal {...props} />;
}

/** The gap an open list keeps from the window's top and bottom edges. */
const WINDOW_EDGE = 8;

/**
 * Writes `--window-room` on the positioner: the height from its trigger to the window edge on the
 * side the list opened. The list caps itself to it as well as to `--available-height`, which can
 * stay at Base UI's `100vh` placeholder and let a list that opens upward run past the top of the
 * window (#1268). It measures the trigger, not the list, because an upward list's own edge moves as
 * the cap shrinks it.
 */
function trackWindowRoom(
  node: HTMLDivElement,
  trigger: TriggerRef,
  gap: number,
) {
  const view = node.ownerDocument.defaultView ?? window;
  const update = () => {
    const height = view.innerHeight;
    const anchor = trigger.current?.getBoundingClientRect();
    let room = height - WINDOW_EDGE * 2;
    if (anchor && node.dataset.side === "top") {
      room = anchor.top - gap - WINDOW_EDGE;
    } else if (anchor && node.dataset.side === "bottom") {
      room = height - anchor.bottom - gap - WINDOW_EDGE;
    }
    const value = `${Math.max(0, Math.floor(room))}px`;
    if (node.style.getPropertyValue("--window-room") !== value) {
      node.style.setProperty("--window-room", value);
    }
  };
  update();
  const observer = new MutationObserver(update);
  observer.observe(node, {
    attributes: true,
    attributeFilter: ["style", "data-side"],
  });
  view.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    view.removeEventListener("resize", update);
  };
}

interface PositionerProps extends Omit<Base.Positioner.Props, "sideOffset"> {
  sideOffset?: number;
}

function Positioner({
  className,
  sideOffset = 4,
  align = "start",
  alignItemWithTrigger = false,
  positionMethod = "fixed",
  collisionPadding = WINDOW_EDGE,
  ref,
  ...props
}: PositionerProps) {
  const triggerRef = use(TriggerContext);
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      assignRef(ref, node);
      if (!node) return;
      const stop = trackWindowRoom(node, triggerRef, sideOffset);
      return () => {
        stop();
        assignRef(ref, null);
      };
    },
    [ref, triggerRef, sideOffset],
  );
  return (
    <Base.Positioner
      ref={attach}
      sideOffset={sideOffset}
      align={align}
      alignItemWithTrigger={alignItemWithTrigger}
      /** Fixed keeps a long list from adding scroll area to the document, which shifted the whole app up (#839). */
      positionMethod={positionMethod}
      collisionPadding={collisionPadding}
      data-type="select"
      className={cn(styles.positioner, className)}
      {...props}
    />
  );
}

interface PopupProps extends Base.Popup.Props {
  /** Shrinks short lists to their longest row instead of the menu-like minimum. */
  width?: "fit";
}

function Popup({ className, width, ...props }: PopupProps) {
  return (
    <Base.Popup
      data-width={width}
      {...props}
      className={cn(styles.popup, className)}
    />
  );
}

function List({ className, ...props }: Base.List.Props) {
  return (
    <Base.List
      data-scroll-fade="vertical"
      {...props}
      className={cn(styles.list, className)}
    />
  );
}

function Arrow({ className, ...props }: Base.Arrow.Props) {
  return <Base.Arrow className={cn(styles.arrow, className)} {...props} />;
}

interface ItemProps extends Base.Item.Props {
  hideIndicator?: boolean;
}

function Item({ className, hideIndicator, ...props }: ItemProps) {
  return (
    <Base.Item
      data-hide-indicator={hideIndicator || undefined}
      className={cn(styles.item, className)}
      {...props}
    />
  );
}

function ItemText({ className, ...props }: Base.ItemText.Props) {
  return <Base.ItemText className={cn(styles.text, className)} {...props} />;
}

function ItemIndicator({ className, ...props }: Base.ItemIndicator.Props) {
  return (
    <Base.ItemIndicator className={cn(styles.indicator, className)} {...props}>
      <Check size={14} />
    </Base.ItemIndicator>
  );
}

function ItemShortcut({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"span">) {
  return (
    <span aria-hidden className={cn(styles.shortcut, className)} {...props} />
  );
}

function Group(props: Base.Group.Props) {
  return <Base.Group {...props} />;
}

function GroupLabel({ className, ...props }: Base.GroupLabel.Props) {
  return (
    <Base.GroupLabel className={cn(styles.heading, className)} {...props} />
  );
}

function Separator({ className, ...props }: Base.Separator.Props) {
  return (
    <Base.Separator className={cn(styles.separator, className)} {...props} />
  );
}

function Items<Value>({
  items,
}: {
  items: ReadonlyArray<SelectItemSpec<Value>>;
}) {
  return (
    <List>
      {renderSelectSpec(items, {
        Item,
        ItemText,
        ItemIndicator,
        ItemShortcut,
        Group,
        GroupLabel,
        Separator,
      })}
    </List>
  );
}

export const Select = {
  Root,
  Label,
  Trigger,
  Value,
  Icon,
  Backdrop,
  Portal,
  Positioner,
  Popup,
  List,
  Arrow,
  Item,
  ItemText,
  ItemIndicator,
  ItemShortcut,
  Group,
  GroupLabel,
  Separator,
  Items,
};
