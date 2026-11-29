import type { ComponentPropsWithoutRef, JSX } from "react";
import { PageShell } from "../page-shell";
import { Contents } from "./contents";
import styles from "./styles.module.css";

type PartProps<Tag extends keyof JSX.IntrinsicElements> = Omit<
  ComponentPropsWithoutRef<Tag>,
  "className"
>;

/**
 * A long-form page in the site's shell, laid out as AccessGrid sets its docs: the header across
 * the grid, then the text in a column on the left and the page's sections listed on the right.
 */
function Page({ children, ...props }: PartProps<"article">) {
  return (
    <PageShell>
      <article className={styles.article} {...props}>
        {children}
        <Contents />
      </article>
    </PageShell>
  );
}

function Header(props: PartProps<"header">) {
  return <header className={styles.header} {...props} />;
}

function Title(props: PartProps<"h1">) {
  return <h1 className={styles.title} {...props} />;
}

function Updated({ children, ...props }: PartProps<"p">) {
  return (
    <p className={styles.muted} {...props}>
      Updated {children}
    </p>
  );
}

function Section(props: PartProps<"section">) {
  return <section className={styles.section} {...props} />;
}

/** A heading's anchor, from its words. */
function slug(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
}

/** A section heading: plain words, so it can carry an anchor made from them. */
function Heading({
  children,
  ...props
}: Omit<PartProps<"h2">, "children"> & { children: string }) {
  return (
    <h2 className={styles.heading} id={slug(children)} {...props}>
      {children}
    </h2>
  );
}

function List(props: PartProps<"ul">) {
  return <ul className={styles.list} {...props} />;
}

function Link(props: PartProps<"a">) {
  return <a className={styles.link} {...props} />;
}

export const Policy = {
  Page,
  Header,
  Title,
  Updated,
  Section,
  Heading,
  List,
  Link,
};
