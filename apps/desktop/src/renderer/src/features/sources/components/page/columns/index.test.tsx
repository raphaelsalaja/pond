import { DEFAULT_SOURCE_SYNC_PREFS } from "@pond/schema/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import { toSourceTableRow } from "../lib/helpers";
import { sourcesColumns } from "./";

const row: AccountRow = {
  id: "acc-instagram",
  source: "instagram",
  handle: "oluwa.rafa",
  label: null,
  avatarUrl: null,
  addedAt: "",
  sync: { ...DEFAULT_SOURCE_SYNC_PREFS, knownCount: 4 },
  connected: true,
  syncing: true,
};

function statusCell(): HTMLElement {
  const column = sourcesColumns.find((item) => item.id === "status");
  const tableRow = toSourceTableRow(
    { kind: "account", row },
    cardModel({
      source: "instagram",
      state: "running",
      lastSyncedAt: null,
      lastError: null,
      connected: true,
    }),
  );
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <>
      {column?.cell(tableRow, { depth: 0, expanded: false, canExpand: false })}
    </>,
  );
  return host;
}

describe("status column", () => {
  it("names the status in the same words on the label and the mark", () => {
    const cell = statusCell();
    expect(cell.textContent).toContain("Fetching");
    expect(cell.querySelector("svg title")?.textContent).toBe("Fetching");
  });
});
