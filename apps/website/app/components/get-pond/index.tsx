"use client";

import { Dialog } from "@pond/ui/dialog";
import { useBrowser, usePlatform } from "@/lib/platform";
import { extensionUrl, otherDownloads, primaryDownload } from "@/lib/release";
import type { Release } from "@/lib/release";
import { LINKS } from "../../content/home";
import { AppIcon } from "../app-icon";
import { Cta, CtaButton } from "../cta";
import styles from "./styles.module.css";

/** The fake app's sidebar rows, by the width of each label. */
const SIDEBAR = ["58%", "72%", "50%", "64%", "44%"];

/** The fake app's grid, as shades of grey, the second one selected. */
const THUMBS = [2, 3, 1, 1, 3, 2, 1, 2, 3, 1, 2, 1];

/**
 * Download in the nav, as Family's Get Started works: a dialog with one card for the desktop app
 * and one for the browser extension, each a link to the build for this visitor, and every other
 * build on one line under them.
 */
function GetPond({
  release,
  shortcut,
}: {
  release: Release | null;
  shortcut?: string;
}) {
  const platform = usePlatform();
  const browser = useBrowser();
  const app = primaryDownload(platform, release);
  const others = otherDownloads(platform, release);
  return (
    <Dialog.Root>
      <Dialog.Trigger render={<CtaButton size="sm" shortcut={shortcut} />}>
        Download
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <Dialog.Header className={styles.header}>
            <Dialog.Title className={styles.title}>Get Pond</Dialog.Title>
            <Dialog.Close />
          </Dialog.Header>
          <div className={styles.body}>
            <div className={styles.cards}>
              <a className={styles.card} href={app.href}>
                <span className={styles.art} data-fade="right" aria-hidden>
                  <span className={styles.desktop}>
                    <span className={styles.bar}>
                      <span className={styles.lights}>
                        <span />
                        <span />
                        <span />
                      </span>
                      <span className={styles.search} />
                    </span>
                    <span className={styles.app}>
                      <span className={styles.sidebar}>
                        {SIDEBAR.map((width, index) => (
                          <span
                            key={width}
                            className={styles.item}
                            data-on={index === 0 || undefined}
                          >
                            <span />
                            <span style={{ width }} />
                          </span>
                        ))}
                      </span>
                      <span className={styles.grid}>
                        {THUMBS.map((tone, index) => (
                          <span
                            // oxlint-disable-next-line react/no-array-index-key -- a fixed picture.
                            key={index}
                            className={styles.thumb}
                            data-tone={tone}
                            data-on={index === 1 || undefined}
                          />
                        ))}
                      </span>
                    </span>
                  </span>
                </span>
                <span className={styles.words}>
                  <span className={styles.name}>Desktop</span>
                </span>
              </a>
              <a className={styles.card} href={extensionUrl(browser)}>
                <span className={styles.art} data-fade="left" aria-hidden>
                  <span className={styles.browser}>
                    <span className={styles.bar}>
                      <span className={styles.lights}>
                        <span />
                        <span />
                        <span />
                      </span>
                      <span className={styles.address} />
                      <span className={styles.pond}>
                        <AppIcon size={20} />
                      </span>
                    </span>
                    <span className={styles.toast}>
                      <AppIcon size={16} />
                      Saved to Pond
                    </span>
                  </span>
                </span>
                <span className={styles.words}>
                  <span className={styles.name}>Browser Extension</span>
                </span>
              </a>
            </div>
            {others.length > 0 && (
              <p className={styles.others}>
                Also for{" "}
                {others.map((download, index) => (
                  <span key={download.label}>
                    <a className={styles.link} href={download.href}>
                      {download.label}
                    </a>
                    {index < others.length - 1 ? ", " : ""}
                  </span>
                ))}
              </p>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * The site's two actions, the same everywhere: GitHub and Download, which opens the
 * chooser, each with its key. The keys press the first pair on the page, the nav's. Where the page
 * closes, and in the hero, Download comes first. The hero drops GitHub and offers Buy Me a Coffee
 * after Download instead.
 */
export function GetActions({
  release,
  downloadFirst = false,
  source = true,
  coffee = false,
}: {
  release: Release | null;
  downloadFirst?: boolean;
  source?: boolean;
  coffee?: boolean;
}) {
  const github = source && (
    <Cta
      key="source"
      href={LINKS.repo}
      variant="outline"
      size="sm"
      shortcut="g"
    >
      GitHub
    </Cta>
  );
  const download = <GetPond key="download" release={release} shortcut="d" />;
  return (
    <div className={styles.actions}>
      {downloadFirst ? [download, github] : [github, download]}
      {coffee && (
        <Cta href={LINKS.coffee} variant="outline" size="sm" shortcut="c">
          Buy Me a Coffee
        </Cta>
      )}
    </div>
  );
}
