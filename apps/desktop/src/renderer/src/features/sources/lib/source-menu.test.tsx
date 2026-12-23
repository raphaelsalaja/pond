import { Dialog } from "@pond/ui";
import type { MenuItemSpec } from "@pond/ui";
import { Children, isValidElement } from "react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import type { WatchRow } from "@/features/sources/hooks/use-watches";
import { sourceDetail } from "@/features/sources/state/source-detail";
import { sourceFlow } from "@/features/sources/state/source-flow";
import { bridge } from "@/shared/test/pond-bridge";
import {
  accountMenuTarget,
  buildSourceActionMenu,
  buildSourceActionRows,
  watchMenuTarget,
} from "./source-menu";

const ready: CardModel = {
  tone: "ok",
  statusText: "Synced",
  connected: true,
  meta: "Manual",
  lastText: "3 minutes ago",
};

function labelText(label: ReactNode): string | null {
  const labels = Children.toArray(label);
  const value = labels.length === 1 ? labels[0] : null;
  return value !== null && value !== undefined && !isValidElement(value)
    ? String(value)
    : null;
}

function account(model = ready): ReturnType<typeof accountMenuTarget> {
  const row: AccountRow = {
    id: "acc-instagram",
    source: "instagram",
    handle: "oluwa.rafa",
    label: null,
    avatarUrl: null,
    addedAt: "",
    sync: { lastSyncedAt: null, lastError: null, knownCount: 4224 },
    connected: model.connected,
    syncing: model.tone === "run",
  };
  return accountMenuTarget(row, model);
}

function watch(model = ready): ReturnType<typeof watchMenuTarget> {
  const row: WatchRow = {
    id: "watch-twitter",
    source: "twitter",
    handle: "12345",
    kind: "list",
    label: null,
    avatarUrl: null,
    via: null,
    addedAt: "",
    sync: { lastSyncedAt: null, lastError: null, knownCount: 8 },
    syncing: model.tone === "run",
  };
  return watchMenuTarget(row, model);
}

function groupItems(items: Array<MenuItemSpec>): Array<Array<string>> {
  return items.flatMap((item) => {
    if (item.type !== "group") return [];
    return [
      item.items.flatMap((child) => {
        if (!("label" in child) || child.hidden) return [];
        const label = labelText(child.label);
        return label ? [label] : [];
      }),
    ];
  });
}

function expectUntitledGroups(items: Array<MenuItemSpec>): void {
  expect(
    items
      .filter((item) => item.type === "group")
      .every((item) => item.label === null || item.label === undefined),
  ).toBe(true);
}

function groups(items: Array<MenuItemSpec>): Array<Array<string>> {
  expectUntitledGroups(items);
  return groupItems(items);
}

function fetchGroup(items: Array<MenuItemSpec>): Array<string> {
  return (
    groupItems(items).find((labels) =>
      labels.some((label) => /Fetch$|Fetch /.test(label)),
    ) ?? []
  );
}

function findItem(
  items: Array<MenuItemSpec>,
  label: string,
): MenuItemSpec | null {
  for (const item of items) {
    if ("label" in item && item.label === label) return item;
    if (item.type === "group" || item.type === "submenu") {
      const child = findItem(item.items, label);
      if (child) return child;
    }
  }
  return null;
}

beforeEach(() => {
  bridge.use({
    clearPendingSession: async () => ({ ok: true }),
    connectSource: async () => ({ ok: true, mode: "external" }),
    openExternal: async () => ({ ok: true }),
    refreshBackfillStart: async () => ({ ok: true, total: 0 }),
    syncCancel: async () => ({ ok: true, running: false }),
    syncRunNow: async () => ({ ok: true }),
    query: { "clipboard.writeText": () => ({ ok: true }) },
  });
});

afterEach(() => {
  sourceFlow.close();
});

describe("the rest of a list", () => {
  const continuation = { at: new Date(Date.now() + 60_000).toISOString() };

  it("says when Pond reads on, and can be cancelled", () => {
    const [rest] = buildSourceActionRows({ ...account(), continuation }).fetch;
    expect(rest).toMatchObject({ title: "Rest of the List" });
    expect(rest?.description).toMatch(
      /^Pond continues on its own around .*\d.* to stay within Instagram's limits\.$/,
    );
    rest?.actions?.[0]?.onClick?.();
    expect(window.pond.syncCancel).toHaveBeenCalledWith("acc-instagram");
  });

  it("says when Pond tries again after the connection dropped", () => {
    const [rest] = buildSourceActionRows({
      ...account(),
      continuation: { ...continuation, tries: 1 },
    }).fetch;
    expect(rest?.description).toMatch(
      /^Pond couldn't reach Instagram\. It tries again on its own around .*\d.*\.$/,
    );
  });

  it("stays hidden while a fetch runs", () => {
    const target = { ...account({ ...ready, tone: "run" }), continuation };
    expect(
      buildSourceActionRows(target).fetch.map((row) => row.title),
    ).not.toContain("Rest of the List");
  });
});

describe("buildSourceActionMenu", () => {
  it("uses the export import for older mymind Saves", async () => {
    const target = { ...account(), source: "mymind" as const, handle: null };
    const items = buildSourceActionMenu(target);
    expect(findItem(items, "Choose What to Import")).toBeNull();
    expect(findItem(items, "Fetch Older Saves")).toBeNull();
    expect(findItem(items, "Fetch Save Details")).toBeNull();
    expect(findItem(items, "Fetch Original Media")).toBeNull();
    const older = findItem(items, "Import Older Saves");
    if (!older || !("onClick" in older)) {
      throw new Error("Missing export action");
    }
    const imported = Promise.withResolvers<void>();
    bridge.use({
      query: {
        "saves.importMymind": () => {
          imported.resolve();
          return { ok: true, imported: 0, skipped: 0 };
        },
      },
    });
    older.onClick?.();
    await imported.promise;
    expect(window.pond.query).toHaveBeenCalledWith("saves.importMymind", {});
    expect(window.pond.syncRunNow).not.toHaveBeenCalled();
    expect(buildSourceActionRows(target).fetch.map((row) => row.title)).toEqual(
      ["Fetch New Saves", "Import Older Saves"],
    );
  });

  it("opens key setup when reconnecting mymind", () => {
    const items = buildSourceActionMenu({ ...account(), source: "mymind" });
    const reconnect = findItem(items, "Reconnect");
    if (!reconnect || !("onClick" in reconnect)) {
      throw new Error("Missing reconnect action");
    }
    reconnect.onClick?.();
    expect(sourceFlow.current()).toBe("connect-mymind");
    expect(window.pond.connectSource).not.toHaveBeenCalled();
  });

  it("separates a connected account menu without group titles", () => {
    expect(groups(buildSourceActionMenu(account()))).toEqual([
      ["Open Instagram Profile", "Show Saved Items"],
      ["Copy Profile Link", "Copy Username", "Copy Connection ID"],
      [
        "Fetch New Saves",
        "Choose What to Import",
        "Fetch Older Saves",
        "Fetch Save Details",
        "Fetch Original Media",
      ],
      ["Sign In Again", "Disconnect Instagram"],
    ]);
  });

  it("marks connection removal as destructive", () => {
    expect(
      findItem(buildSourceActionMenu(account()), "Disconnect Instagram"),
    ).toMatchObject({ variant: "destructive" });
    expect(
      findItem(buildSourceActionMenu(watch()), "Stop Watching"),
    ).toMatchObject({ variant: "destructive" });
  });

  it("opens profiles and copies profile details through Pond bridges", async () => {
    const items = buildSourceActionMenu(account());
    const open = findItem(items, "Open Instagram Profile");
    const copyLink = findItem(items, "Copy Profile Link");
    const copyUsername = findItem(items, "Copy Username");
    const copyId = findItem(items, "Copy Connection ID");
    if (
      !open ||
      !copyLink ||
      !copyUsername ||
      !copyId ||
      !("onClick" in open) ||
      !("onClick" in copyLink) ||
      !("onClick" in copyUsername) ||
      !("onClick" in copyId)
    ) {
      throw new Error("Missing profile actions");
    }

    open.onClick?.();
    copyLink.onClick?.();
    copyUsername.onClick?.();
    copyId.onClick?.();
    await vi.waitFor(() => {
      expect(window.pond.openExternal).toHaveBeenCalledWith(
        "https://www.instagram.com/oluwa.rafa/",
      );
      expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
        text: "https://www.instagram.com/oluwa.rafa/",
      });
      expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
        text: "oluwa.rafa",
      });
      expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
        text: "acc-instagram",
      });
    });
  });

  it("asks before replacing every save's media", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const media = findItem(
      buildSourceActionMenu(account()),
      "Fetch Original Media",
    );
    if (!media || !("onClick" in media)) throw new Error("Missing media item");
    media.onClick?.();
    expect(window.pond.refreshBackfillStart).not.toHaveBeenCalled();
    const options = confirm.mock.calls[0]?.[0];
    expect(options?.title).toBe("Fetch Original Media");
    await options?.onConfirm({ checked: false });
    expect(window.pond.refreshBackfillStart).toHaveBeenCalledWith({
      source: "instagram",
      overwrite: true,
    });
    confirm.mockRestore();
  });

  it("adapts fetch actions to running and failed states", () => {
    const running = account({ ...ready, tone: "run" });
    expect(fetchGroup(buildSourceActionMenu(running))[0]).toBe("Cancel Fetch");

    const failed = account({ ...ready, tone: "err" });
    failed.lastError = "Session expired";
    expect(fetchGroup(buildSourceActionMenu(failed))).toEqual([
      "Retry Fetch",
      "Choose What to Import",
      "Fetch Older Saves",
      "Fetch Save Details",
      "Fetch Original Media",
      "Copy Last Fetch Error",
    ]);
  });

  it("offers the import choice instead of fetching while an Account waits for one", () => {
    const target = account();
    target.importPending = true;
    const items = buildSourceActionMenu(target);
    expect(fetchGroup(items).slice(0, 2)).toEqual([
      "Choose What to Import",
      "Fetch Older Saves",
    ]);
    expect(findItem(items, "Fetch Older Saves")).toMatchObject({
      disabled: true,
    });
    const start = findItem(items, "Choose What to Import");
    if (!start || !("onClick" in start)) {
      throw new Error("Missing Choose What to Import");
    }
    const open = vi.spyOn(sourceDetail, "openAccount");
    start.onClick?.();
    expect(open).toHaveBeenCalledWith("acc-instagram", "filters");
    open.mockRestore();
  });

  it("uses collection labels and hides account-only actions for watches", () => {
    expect(groups(buildSourceActionMenu(watch()))).toEqual([
      ["Open Twitter List", "Show Saved Items"],
      ["Copy List Link", "Copy List ID", "Copy Connection ID"],
      ["Fetch New Saves", "Fetch Older Saves"],
      ["Stop Watching"],
    ]);
  });

  it("asks a watch for its older posts", () => {
    const older = findItem(buildSourceActionMenu(watch()), "Fetch Older Saves");
    if (!older || !("onClick" in older)) {
      throw new Error("Missing Fetch Older Saves");
    }
    older.onClick?.();
    expect(window.pond.syncRunNow).toHaveBeenCalledWith("watch-twitter", {
      forceFull: true,
    });
    expect(
      buildSourceActionRows(watch()).fetch.map((row) => row.title),
    ).toEqual(["Fetch New Saves", "Fetch Older Saves"]);
  });

  it("holds a watch's older fetch while a fetch runs", () => {
    const running = { ...ready, tone: "run" as const };
    expect(
      findItem(buildSourceActionMenu(watch(running)), "Fetch Older Saves"),
    ).toMatchObject({ disabled: true });
  });

  it("hides profile actions without a usable handle", () => {
    const target = account();
    target.handle = null;
    expect(groups(buildSourceActionMenu(target))).toEqual([
      ["Show Saved Items"],
      ["Copy Connection ID"],
      [
        "Fetch New Saves",
        "Choose What to Import",
        "Fetch Older Saves",
        "Fetch Save Details",
        "Fetch Original Media",
      ],
      ["Sign In Again", "Disconnect Instagram"],
    ]);
  });

  it("disables fetch actions while an account is disconnected", () => {
    const items = buildSourceActionMenu(
      account({ ...ready, tone: "idle", connected: false }),
    );
    for (const label of [
      "Fetch New Saves",
      "Fetch Older Saves",
      "Fetch Save Details",
      "Fetch Original Media",
    ]) {
      const item = findItem(items, label);
      expect(item && "disabled" in item ? item.disabled : undefined).toBe(true);
    }
  });

  it("keeps multi-source menus limited to safe batch actions", () => {
    expect(groups(buildSourceActionMenu([account(), watch()]))).toEqual([
      ["Show Saved Items"],
      ["Fetch New Saves"],
    ]);
  });

  it("leaves sources waiting for an import choice out of a batch fetch", () => {
    const fetched: Array<string> = [];
    bridge.use({
      syncRunNow: async (id) => {
        fetched.push(id);
        return { ok: true };
      },
    });
    const pending = { ...account(), importPending: true };
    const batch = buildSourceActionMenu([pending, watch()]);
    const fetch = findItem(batch, "Fetch New Saves");
    if (!fetch || !("onClick" in fetch)) {
      throw new Error("Missing Fetch New Saves");
    }
    fetch.onClick?.();
    expect(fetched).toEqual(["watch-twitter"]);

    const onlyPending = findItem(
      buildSourceActionMenu([pending, { ...pending, id: "acc-other" }]),
      "Fetch New Saves",
    );
    expect(
      onlyPending && "disabled" in onlyPending ? onlyPending.disabled : null,
    ).toBe(true);
  });

  it("offers the import choice for X instead of a Likes toggle", () => {
    const row: AccountRow = {
      id: "acc-twitter",
      source: "twitter",
      handle: "raphael",
      label: null,
      avatarUrl: null,
      addedAt: "",
      sync: { lastSyncedAt: null, lastError: null, knownCount: 12 },
      connected: true,
      syncing: false,
    };
    const items = buildSourceActionMenu(accountMenuTarget(row, ready));
    expect(findItem(items, "Sync Likes")).toBeNull();
    expect(findItem(items, "Choose What to Import")).not.toBeNull();
  });

  it("starts the source sign-in flow from the connection group", async () => {
    const items = buildSourceActionMenu(account(), { accounts: [] });
    const signIn = findItem(items, "Sign In Again");
    if (!signIn || !("onClick" in signIn)) {
      throw new Error("Missing Sign In Again");
    }
    const requested = Promise.withResolvers<string>();
    bridge.use({
      connectSource: async (source) => {
        requested.resolve(source);
        return { ok: true, mode: "external" };
      },
    });
    signIn.onClick?.();
    expect(sourceFlow.current()).toBe("connect-wait");
    await expect(requested.promise).resolves.toBe("instagram");
    expect(window.pond.connectSource).toHaveBeenCalledWith("instagram");
  });
});
