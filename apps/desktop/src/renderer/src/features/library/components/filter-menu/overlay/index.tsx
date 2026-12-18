import {
  IconImagePlus,
  IconImageSparkle,
  IconMagnifier,
  IconNut,
  IconTextToImage,
} from "@pond/icons";
import { Menu } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useEffect, useRef, useState } from "react";
import {
  loadImage,
  mediaImageEmbedding,
  mediaModelVersion,
} from "@/features/enrichment";
import {
  setSemanticQuery,
  setVisualProbe,
  useSemanticQuery,
  useVisualProbe,
} from "@/features/library/state/view-store";
import type { VisualProbe } from "@/features/library/state/view-store";
import { draggingSaveIds } from "@/features/saves";
import { pool } from "@/features/saves/pool";
import { useMenuFilterQuery } from "@/shared/hooks/use-menu-filter-query";
import { openSettings } from "@/shared/lib/open-settings";
import { usePrefs } from "@/shared/state/prefs";
import { FilterChip, FilterPopup } from "../chip";
import styles from "./styles.module.css";

const t = messages("libraryMenus");

export function SemanticPanel({ search }: { search: string }) {
  const [ai] = usePrefs("ai");
  return ai.semanticSearch === true ? (
    <SemanticEditor search={search} />
  ) : (
    <IndexOff
      title={t("filterSemanticOffMessage")}
      hash="setting-processing-semanticSearch"
    />
  );
}

export function VisualPanel() {
  const [ai] = usePrefs("ai");
  const probe = useVisualProbe();
  return ai.enableClip === true ? (
    <VisualEditor probe={probe} />
  ) : (
    <IndexOff
      title={t("filterVisualOffMessage")}
      hash="setting-processing-enableClip"
    />
  );
}

export function SemanticChip() {
  const query = useSemanticQuery();
  const { query: search, onValueChange, reset } = useMenuFilterQuery();
  const active = Boolean(query);
  const name = t("filterSemanticLabel");
  return (
    <FilterChip
      icon={<IconTextToImage />}
      label={query ?? name}
      active={active}
      ariaLabel={
        active
          ? t("filterChipSummary", { field: name, summary: query ?? "" })
          : name
      }
      onClear={active ? () => setSemanticQuery(null) : undefined}
      clearLabel={t("filterClearFieldLabel", { field: name })}
      search={{
        filter: null,
        value: search,
        onValueChange,
        autoHighlight: true,
      }}
      onOpen={reset}
    >
      <FilterPopup
        layout="content"
        aria-label={t("filterFieldPopupLabel", { field: name })}
      >
        <SemanticPanel search={search} />
      </FilterPopup>
    </FilterChip>
  );
}

function SemanticEditor({ search }: { search: string }) {
  const current = useSemanticQuery();
  const draft = search.trim();
  return (
    <>
      <Menu.Input
        aria-label={t("filterSemanticQueryLabel")}
        placeholder={t("filterSemanticPlaceholder")}
      />
      <Menu.FilterList>
        {draft && draft !== current ? (
          <Menu.Item onClick={() => setSemanticQuery(draft)}>
            <Menu.ItemIcon>
              <IconMagnifier />
            </Menu.ItemIcon>
            <Menu.ItemLabel title={draft}>
              {t("filterFind", { text: draft })}
            </Menu.ItemLabel>
          </Menu.Item>
        ) : null}
        {current ? (
          <Menu.CheckboxItem
            closeOnClick={false}
            checked
            onCheckedChange={() => setSemanticQuery(null)}
          >
            <Menu.CheckboxItemIndicator reveal="active" />
            <Menu.ItemIcon>
              <IconTextToImage />
            </Menu.ItemIcon>
            <Menu.ItemLabel title={current}>{current}</Menu.ItemLabel>
          </Menu.CheckboxItem>
        ) : null}
        {!draft && !current ? (
          <Menu.Item disabled>
            <Menu.ItemLabel>{t("filterSemanticExampleHint")}</Menu.ItemLabel>
          </Menu.Item>
        ) : null}
      </Menu.FilterList>
    </>
  );
}

export function VisualChip() {
  const probe = useVisualProbe();
  const active = Boolean(probe);
  const name = t("filterVisualMatchLabel");
  return (
    <FilterChip
      icon={<IconImageSparkle />}
      label={probe?.label ?? name}
      active={active}
      ariaLabel={
        active
          ? t("filterChipSummary", {
              field: name,
              summary: String(probe?.label),
            })
          : name
      }
      onClear={active ? () => setVisualProbe(null) : undefined}
      clearLabel={t("filterClearFieldLabel", { field: name })}
    >
      <FilterPopup
        layout="content"
        aria-label={t("filterFieldPopupLabel", { field: name })}
      >
        <VisualPanel />
      </FilterPopup>
    </FilterChip>
  );
}

function imageFile(data: DataTransfer | null): File | undefined {
  return (
    [...(data?.items ?? [])]
      .map((item) => item.getAsFile())
      .find((file) => file?.type.startsWith("image/")) ?? undefined
  );
}

function VisualEditor({ probe }: { probe: VisualProbe | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The popup, not an input, holds focus, so paste is read from the window. */
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const file = imageFile(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      void encodeFile(file, setBusy, setError);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  return (
    <fieldset
      aria-label={t("filterImageToMatchLabel")}
      className={styles.drop}
      data-over={over || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const dragged = draggingSaveIds()[0];
        if (dragged) {
          const save = pool.get(dragged);
          setVisualProbe({
            kind: "saveId",
            id: dragged,
            label: save?.title?.trim() || t("filterSelectedSaveLabel"),
          });
          return;
        }
        const file = event.dataTransfer.files[0];
        if (file) void encodeFile(file, setBusy, setError);
      }}
    >
      {probe ? (
        <Menu.CheckboxItem
          closeOnClick={false}
          checked
          onCheckedChange={() => setVisualProbe(null)}
        >
          <Menu.CheckboxItemIndicator reveal="active" />
          <Menu.ItemIcon>
            <IconImageSparkle />
          </Menu.ItemIcon>
          <Menu.ItemLabel title={probe.label}>{probe.label}</Menu.ItemLabel>
        </Menu.CheckboxItem>
      ) : null}
      <Menu.Item
        closeOnClick={false}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        <Menu.ItemIcon>
          <IconImagePlus />
        </Menu.ItemIcon>
        <Menu.ItemLabel>
          {busy
            ? t("filterMatchingLabel")
            : probe
              ? t("filterChooseAnotherImageLabel")
              : t("filterChooseImageLabel")}
        </Menu.ItemLabel>
      </Menu.Item>
      <Menu.Separator />
      <p className={styles.hint} data-error={error ? "" : undefined}>
        {error ?? t("filterVisualDropHint")}
      </p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void encodeFile(file, setBusy, setError);
          event.target.value = "";
        }}
      />
    </fieldset>
  );
}

function IndexOff({ title, hash }: { title: string; hash: string }) {
  return (
    <>
      <Menu.Item disabled>
        <Menu.ItemLabel>{title}</Menu.ItemLabel>
      </Menu.Item>
      <Menu.Item onClick={() => openSettings("processing", hash)}>
        <Menu.ItemIcon>
          <IconNut />
        </Menu.ItemIcon>
        <Menu.ItemLabel>
          {t("filterOpenProcessingSettingsLabel")}
        </Menu.ItemLabel>
      </Menu.Item>
    </>
  );
}

async function encodeFile(
  file: File,
  setBusy: (busy: boolean) => void,
  setError: (error: string | null) => void,
): Promise<void> {
  setBusy(true);
  setError(null);
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const vec = await mediaImageEmbedding(image);
    setVisualProbe({
      kind: "vector",
      model: mediaModelVersion(),
      values: Array.from(vec),
      label: file.name || t("filterDroppedImageName"),
    });
  } catch {
    setError(t("filterVisualMatchFailedMessage"));
  } finally {
    URL.revokeObjectURL(url);
    setBusy(false);
  }
}
