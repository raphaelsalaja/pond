import { IconChevronRight } from "@pond/icons";
import { clsx as cn } from "clsx";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardTitle,
  List,
} from "./list";
import styles from "./styles.module.css";

interface PageProps extends React.ComponentPropsWithoutRef<"div"> {
  inset?: number;
  density?: "default" | "compact";
}

interface PageStyle extends React.CSSProperties {
  "--settings-padding-inline-inset"?: string;
}

function Page({
  className,
  inset,
  density = "default",
  style,
  ...props
}: PageProps) {
  const pageStyle: PageStyle = { ...style };
  if (inset) pageStyle["--settings-padding-inline-inset"] = `${inset}px`;
  return (
    <div
      className={cn(styles.page, className)}
      data-inset={inset}
      data-density={density}
      style={pageStyle}
      {...props}
    />
  );
}

type HeaderProps = React.ComponentPropsWithoutRef<"header">;

function Header({ className, ...props }: HeaderProps) {
  return <header className={cn(styles.header, className)} {...props} />;
}

type HeaderTextProps = React.ComponentPropsWithoutRef<"div">;

function HeaderText({ className, ...props }: HeaderTextProps) {
  return <div className={cn(styles["header-text"], className)} {...props} />;
}

type TitleProps = React.ComponentPropsWithoutRef<"h1">;

function Title({ className, ...props }: TitleProps) {
  return <h1 className={cn(styles.title, className)} {...props} />;
}

type DescriptionProps = React.ComponentPropsWithoutRef<"p">;

function Description({ className, ...props }: DescriptionProps) {
  return <p className={cn(styles.description, className)} {...props} />;
}

type ColumnsProps = React.ComponentPropsWithoutRef<"div">;

function Columns({ className, ...props }: ColumnsProps) {
  return <div className={cn(styles.columns, className)} {...props} />;
}

interface SectionProps extends React.ComponentPropsWithoutRef<"div"> {
  span?: "full";
}

function Section({ className, span, ...props }: SectionProps) {
  return (
    <div
      className={cn(styles.section, className)}
      data-span={span}
      {...props}
    />
  );
}

type SectionDetailsProps = React.ComponentPropsWithoutRef<"div">;

function SectionDetails({ className, ...props }: SectionDetailsProps) {
  return (
    <div className={cn(styles["section-details"], className)} {...props} />
  );
}

type SectionTitleProps = React.ComponentPropsWithoutRef<"h2">;

function SectionTitle({ className, ...props }: SectionTitleProps) {
  return <h2 className={cn(styles["section-title"], className)} {...props} />;
}

type SectionActionProps = React.ComponentPropsWithoutRef<"div">;

function SectionAction({ className, ...props }: SectionActionProps) {
  return <div className={cn(styles["section-action"], className)} {...props} />;
}

type SectionDescriptionProps = React.ComponentPropsWithoutRef<"p">;

function SectionDescription({ className, ...props }: SectionDescriptionProps) {
  return (
    <p className={cn(styles["section-description"], className)} {...props} />
  );
}

interface ItemProps extends React.ComponentPropsWithoutRef<"div"> {
  /** Dims the row; disable its control too, since the row can't do that for you. */
  disabled?: boolean;
}

function Item({ className, disabled, ...props }: ItemProps) {
  return (
    <div
      className={cn(styles.item, className)}
      data-disabled={disabled || undefined}
      aria-disabled={disabled || undefined}
      {...props}
    />
  );
}

type ItemDetailsProps = React.ComponentPropsWithoutRef<"div">;

function ItemDetails({ className, ...props }: ItemDetailsProps) {
  return <div className={cn(styles.details, className)} {...props} />;
}

type ItemTitleProps = React.ComponentPropsWithoutRef<"h3">;

function ItemTitle({ className, ...props }: ItemTitleProps) {
  return <h3 className={cn(styles["item-title"], className)} {...props} />;
}

interface ItemDescriptionProps extends React.ComponentPropsWithoutRef<"p"> {
  /** Puts a status dot before the text: on, off, or an error. */
  status?: "on" | "off" | "error";
}

function ItemDescription({
  className,
  status,
  ...props
}: ItemDescriptionProps) {
  return (
    <p
      className={cn(styles["item-description"], className)}
      data-status={status}
      {...props}
    />
  );
}

type ItemButtonProps = React.ComponentPropsWithoutRef<"button">;

/** A whole row that opens more detail, with a chevron at its end. */
function ItemButton({ className, children, ...props }: ItemButtonProps) {
  return (
    <button
      type="button"
      className={cn(styles.item, styles["item-button"], className)}
      {...props}
    >
      {children}
      <IconChevronRight className={styles.chevron} aria-hidden />
    </button>
  );
}

type ItemIconProps = React.ComponentPropsWithoutRef<"span">;

/** A small tile before a row's title, for an icon or logo. */
function ItemIcon({ className, ...props }: ItemIconProps) {
  return (
    <span
      className={cn(styles["item-icon"], className)}
      aria-hidden
      {...props}
    />
  );
}

type ListHeaderProps = React.ComponentPropsWithoutRef<"div">;

/** The first row of a list that counts what follows, like "4 Providers". */
function ListHeader({ className, ...props }: ListHeaderProps) {
  return <div className={cn(styles["list-header"], className)} {...props} />;
}

type ItemControlProps = React.ComponentPropsWithoutRef<"div">;

function ItemControl({ className, ...props }: ItemControlProps) {
  return <div className={cn(styles.control, className)} {...props} />;
}

export const Settings = {
  Page,
  Header,
  HeaderText,
  Title,
  Description,
  Columns,
  Section,
  SectionDetails,
  SectionTitle,
  SectionDescription,
  SectionAction,
  List,
  ListHeader,
  Item,
  ItemButton,
  ItemIcon,
  ItemDetails,
  ItemTitle,
  ItemDescription,
  ItemControl,
  Card,
  CardTitle,
  CardDescription,
  CardAction,
  CardContent,
  CardFooter,
};
