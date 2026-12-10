import { DEFAULT_SOURCE_SYNC_PREFS } from "@pond/schema/db";
import type { QueryResult } from "@shared/query-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  refetchAccounts,
  useAccounts,
} from "@/features/sources/hooks/use-accounts";
import {
  refetchWatches,
  useWatches,
} from "@/features/sources/hooks/use-watches";
import { bridge } from "@/shared/test/pond-bridge";
import { SyncStatusBridge } from "./sync-status-bridge";

type AccountRow = QueryResult<"accounts.list">["accounts"][number];
type WatchRow = QueryResult<"watches.list">["watches"][number];

let root: Root;
let host: HTMLDivElement;
let accounts: Array<AccountRow>;
let watches: Array<WatchRow>;

function account(knownCount: number, lastSyncedAt: string | null): AccountRow {
  return {
    id: "acc-instagram",
    source: "instagram",
    handle: "oluwa.rafa",
    identityKey: null,
    label: null,
    avatarUrl: null,
    addedAt: "2026-01-01T00:00:00.000Z",
    sync: { ...DEFAULT_SOURCE_SYNC_PREFS, knownCount, lastSyncedAt },
    connected: true,
    syncing: false,
  };
}

function watch(knownCount: number): WatchRow {
  return {
    id: "watch-twitter",
    source: "twitter",
    handle: "12345",
    kind: "list",
    label: null,
    avatarUrl: null,
    via: null,
    addedAt: "2026-01-01T00:00:00.000Z",
    sync: { ...DEFAULT_SOURCE_SYNC_PREFS, knownCount },
    syncing: false,
  };
}

function Counts() {
  const { accounts: accountRows } = useAccounts();
  const { watches: watchRows } = useWatches();
  return (
    <output>
      {[...accountRows, ...watchRows]
        .map((row) => `${row.id}:${row.sync.knownCount}`)
        .join(",")}
    </output>
  );
}

function counts(): string {
  return host.querySelector("output")?.textContent ?? "";
}

beforeEach(async () => {
  accounts = [account(4, null)];
  watches = [watch(8)];
  bridge.use({
    query: {
      "accounts.list": () => ({ accounts }),
      "watches.list": () => ({ watches }),
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <>
        <SyncStatusBridge />
        <Counts />
      </>,
    );
  });
  await vi.waitFor(() => {
    expect(counts()).toBe("acc-instagram:4,watch-twitter:8");
  });
});

afterEach(async () => {
  accounts = [];
  watches = [];
  await refetchAccounts();
  await refetchWatches();
  await act(async () => root.unmount());
  host.remove();
});

it("reloads Save counts once a fetch finishes", async () => {
  await act(async () => {
    bridge.emit("onSyncStatus", {
      accountId: "acc-instagram",
      source: "instagram",
      state: "running",
    });
  });
  accounts = [account(9, "2026-12-10T12:00:00.000Z")];
  await act(async () => {
    bridge.emit("onSyncStatus", {
      accountId: "acc-instagram",
      source: "instagram",
      state: "done",
      lastSyncedAt: "2026-12-10T12:00:00.000Z",
    });
  });
  await vi.waitFor(() => {
    expect(counts()).toBe("acc-instagram:9,watch-twitter:8");
  });
});

it("reloads watches when a watch run stops", async () => {
  await act(async () => {
    bridge.emit("onSyncStatus", {
      accountId: "watch-twitter",
      source: "twitter",
      state: "running",
    });
  });
  watches = [watch(12)];
  await act(async () => {
    bridge.emit("onSyncStatus", {
      accountId: "watch-twitter",
      source: "twitter",
      state: "error",
      lastError: "rate_limited",
    });
  });
  await vi.waitFor(() => {
    expect(counts()).toBe("acc-instagram:4,watch-twitter:12");
  });
});
