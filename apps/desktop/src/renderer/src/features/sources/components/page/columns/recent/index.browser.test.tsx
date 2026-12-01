import { DEFAULT_SOURCE_SYNC_PREFS } from "@pond/schema/db";
import { isHTMLTag } from "@pond/ui/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "@/features/saves/pool";
import type { Save, SaveFile } from "@/features/saves/types";
import { toSourceTableRow } from "@/features/sources/components/page/lib/helpers";
import type { SourceTableRow } from "@/features/sources/components/page/lib/helpers";
import { cardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import { bridge } from "@/shared/test/pond-bridge";
import { RecentCell } from "./";

function file(path: string): SaveFile {
  return {
    kind: "image",
    path,
    sha256: "abcdef1234567890",
    size: 10,
    mimeType: "image/jpeg",
    width: 1200,
    height: 800,
  };
}

function save(id: string, files: Array<SaveFile> = []): Save {
  return {
    id,
    source: "instagram",
    sourceId: id,
    url: `https://example.com/${id}`,
    title: id,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: files.length > 0 ? "image" : null,
    files,
    tags: [],
    savedAt: 1,
    createdAt: 1,
    deletedAt: null,
  };
}

function row(): SourceTableRow {
  const account: AccountRow = {
    id: "account",
    source: "instagram",
    handle: "pond",
    label: null,
    avatarUrl: null,
    addedAt: "2026-01-01T00:00:00.000Z",
    sync: { ...DEFAULT_SOURCE_SYNC_PREFS, knownCount: 0 },
    connected: true,
    syncing: false,
  };
  return toSourceTableRow(
    { kind: "account", row: account },
    cardModel(undefined),
  );
}

describe("RecentCell", () => {
  let host: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    pool.clear();
    host.remove();
  });

  async function render() {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <RecentCell row={row()} />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  function strip(): HTMLElement {
    const element = host.firstElementChild;
    if (!isHTMLTag(element, "span")) {
      throw new Error("Missing recent saves strip");
    }
    return element;
  }

  it("skips loaded saves with no card-ready file and backfills from later candidates", async () => {
    const emptyIds = Array.from({ length: 8 }, (_, index) => `empty-${index}`);
    const ids = [...emptyIds, "ready"];
    pool.bulkUpsert([
      ...emptyIds.map((id) => save(id)),
      save("ready", [file("ready.jpg")]),
    ]);
    bridge.use({
      query: {
        "sources.overview": () => ({
          saves: ids.length,
          bytes: 0,
          recent: ids,
        }),
      },
    });

    await render();
    await vi.waitFor(() => {
      expect(strip().childElementCount).toBeGreaterThan(0);
    });

    const thumbs = [...strip().children];
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0]?.querySelector("img")).not.toBeNull();
  });

  it("keeps a placeholder while the save record is loading", async () => {
    bridge.use({
      query: {
        "sources.overview": () => ({
          saves: 1,
          bytes: 0,
          recent: ["missing"],
        }),
        "saves.getMany": () => [],
      },
    });

    await render();
    await vi.waitFor(() => {
      expect(strip().childElementCount).toBe(1);
    });

    expect(strip().children[0]?.querySelector("img")).toBeNull();
  });
});
