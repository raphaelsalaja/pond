import { Logo } from "@pond/ui/logo";
import { LINKS } from "../../content/home";
import styles from "./styles.module.css";

const COLUMNS = [
  {
    title: "Developers",
    links: [
      { label: "MCP", href: LINKS.mcp },
      { label: "Local API", href: LINKS.api },
      { label: "CLI", href: LINKS.cli },
      { label: "Raycast", href: LINKS.raycast },
    ],
  },
  {
    title: "Community",
    links: [
      { label: "GitHub", href: LINKS.repo },
      { label: "Twitter", href: LINKS.twitter },
      { label: "Buy Me a Coffee", href: LINKS.coffee },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: "/privacy" },
      { label: "Responsible Use", href: "/responsible-use" },
    ],
  },
];

/**
 * As MindCloud ends theirs: Pond's mark on the left, every link in titled columns beside it.
 */
export function Footer() {
  return (
    <footer className={`${styles.footer} ruled`}>
      <div className={styles.inner}>
        <div className={styles.brand}>
          <Logo className={styles.mark} size={28} />
        </div>
        <nav className={styles.columns} aria-label="Pond links">
          {COLUMNS.map((column) => (
            <div key={column.title} className={styles.column}>
              <h2 className={styles.heading}>{column.title}</h2>
              <ul className={styles.links}>
                {column.links.map((link) => (
                  <li key={link.label}>
                    <a className={styles.link} href={link.href}>
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
