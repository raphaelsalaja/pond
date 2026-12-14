import { Popover } from "@pond/ui";
import type { ExcerptView } from "@shared/excerpt-contracts";
import { useState } from "react";
import {
  ExcerptPanel,
  ExcerptStateBadge,
  excerptPlace,
  excerptPreviewText,
  useSourceExcerpts,
} from "@/features/excerpts";
import { DetailSection } from "../detail-section";
import styles from "./styles.module.css";

function ExcerptRow({ view }: { view: ExcerptView }) {
  const [open, setOpen] = useState(false);
  const words = excerptPreviewText(view.excerpt.body);
  const place =
    view.excerpt.kind === "text" ? null : excerptPlace(view.excerpt);
  const text = [place, words].filter(Boolean).join(" · ") || "Excerpt";
  return (
    <li className={styles.item}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger className={styles.row}>
          <span className={styles.text}>{text}</span>
          <ExcerptStateBadge state={view.state} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="left" align="start" sideOffset={12}>
            <Popover.Popup className={styles.popup}>
              <ExcerptPanel view={view} onDone={() => setOpen(false)} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </li>
  );
}

/** The passages kept from this Save. Shown only once it has one. */
export function Excerpts({ saveId }: { saveId: string }) {
  const views = useSourceExcerpts(saveId);
  if (views.length === 0) return null;
  return (
    <DetailSection title="Excerpts">
      <ul className={styles.list} aria-label="Excerpts">
        {views.map((view) => (
          <ExcerptRow key={view.excerpt.id} view={view} />
        ))}
      </ul>
    </DetailSection>
  );
}
