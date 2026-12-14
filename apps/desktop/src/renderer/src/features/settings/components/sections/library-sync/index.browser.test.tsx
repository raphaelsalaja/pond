import { Dialog } from "@pond/ui";
import type { LibrarySyncStatus } from "@shared/library-sync-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { bridge } from "@/shared/test/pond-bridge";
import { LibrarySyncSection } from "./index";

const OFF: LibrarySyncStatus = {
  state: "off",
  bucket: null,
  endpoint: null,
  lastSyncedAt: null,
  progress: null,
  error: null,
  blockedBy: null,
  join: null,
};

async function settle() {
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
}

async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <LibrarySyncSection />
        <Dialog.Host />
      </QueryClientProvider>,
    ),
  );
  await settle();
  return {
    host,
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (entry) => entry.textContent === label,
  );
  if (!found) throw new Error(`Missing ${label} button`);
  return found;
}

function field(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll("label")].find(
    (entry) => entry.textContent === label,
  );
  const input = found?.htmlFor
    ? document.querySelector<HTMLInputElement>(`#${CSS.escape(found.htmlFor)}`)
    : null;
  if (!input) throw new Error(`Missing ${label} field`);
  return input;
}

async function click(label: string) {
  await act(async () => button(label).click());
  await settle();
}

it("sets up sync in an empty bucket and shows the recovery code once", async () => {
  const calls: Array<string> = [];
  bridge.use({
    query: {
      "librarySync.status": () => OFF,
      "librarySync.checkBucket": (input) => {
        calls.push(`check ${input.bucket} ${input.region}`);
        return { ok: true, contents: "empty" };
      },
      "librarySync.create": (input) => {
        calls.push(`create ${input.password}`);
        return { ok: true, recoveryCode: "ABCD-EFGH-JKMN-PQRS" };
      },
    },
  });
  const view = await render();
  try {
    expect(view.host.textContent).toContain("Sync Is Off");
    await click("Set Up Sync");
    await click("Connect");
    expect(document.body.textContent).toContain("Enter the bucket's name.");
    expect(calls).toEqual([]);

    await userEvent.fill(field("Bucket"), "pond-library");
    await userEvent.fill(field("Access Key ID"), "key");
    await userEvent.fill(field("Secret Access Key"), "secret");
    await click("Connect");
    expect(calls).toEqual(["check pond-library auto"]);
    expect(document.body.textContent).toContain("Choose a Sync Password");

    await userEvent.fill(field("Sync Password"), "short");
    await click("Turn On Sync");
    expect(document.body.textContent).toContain(
      "Sync password must be at least 8 characters.",
    );
    await userEvent.fill(field("Sync Password"), "correct horse battery");
    await click("Turn On Sync");
    expect(calls.at(-1)).toBe("create correct horse battery");
    expect(
      document.querySelector<HTMLInputElement>('[aria-label="Recovery Code"]')
        ?.value,
    ).toBe("ABCD-EFGH-JKMN-PQRS");
    await click("Done");
    expect(document.body.textContent).not.toContain("Save Your Recovery Code");
  } finally {
    await view.unmount();
  }
});

it("says why a bucket can't be used", async () => {
  bridge.use({
    query: {
      "librarySync.status": () => OFF,
      "librarySync.checkBucket": () => ({ ok: false, reason: "keys_rejected" }),
    },
  });
  const view = await render();
  try {
    await click("Set Up Sync");
    await userEvent.fill(field("Bucket"), "pond");
    await userEvent.fill(field("Access Key ID"), "key");
    await userEvent.fill(field("Secret Access Key"), "wrong");
    await click("Connect");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "The bucket turned down these keys. Check the access key and secret.",
    );
  } finally {
    await view.unmount();
  }
});

it("shows the bucket and offers to open a downloaded Library", async () => {
  bridge.use({
    query: {
      "librarySync.status": () => ({
        ...OFF,
        state: "idle",
        bucket: "pond",
        endpoint: "https://abc123.r2.cloudflarestorage.com",
        lastSyncedAt: Date.now() - 120_000,
        join: {
          path: "/Users/ada/Pond/Synced.pond",
          state: "ready",
          progress: null,
          error: null,
        },
      }),
    },
  });
  const view = await render();
  try {
    expect(view.host.textContent).toContain("Synced 2 minutes ago.");
    expect(view.host.textContent).toContain(
      "pond at abc123.r2.cloudflarestorage.com",
    );
    expect(view.host.textContent).toContain("Synced Library Downloaded");
    button("Open Library");
    button("Stop Syncing");
    button("Pause");
  } finally {
    await view.unmount();
  }
});

it("shows a code for the iPhone only when asked, and drops it on close", async () => {
  let asked = 0;
  bridge.use({
    query: {
      "librarySync.status": () => ({ ...OFF, state: "idle", bucket: "pond" }),
      "librarySync.pairing": () => {
        asked += 1;
        return { ok: true as const, link: "pond://pair?c=eyJ2IjoxfQ" };
      },
    },
  });
  const view = await render();
  try {
    expect(asked).toBe(0);
    await click("Show Code");
    expect(asked).toBe(1);
    const code = document.querySelector('[aria-label="Pairing Code"]');
    expect(code?.querySelector("path")?.getAttribute("d")).toMatch(/^M\d/u);
    await click("Done");
    expect(document.querySelector('[aria-label="Pairing Code"]')).toBeNull();
  } finally {
    await view.unmount();
  }
});

it("offers to keep a Library in iCloud Drive while sync is off", async () => {
  const moved: Array<string> = [];
  bridge.use({
    query: {
      "librarySync.status": () => OFF,
      "librarySync.iCloud": () => ({
        name: "Archive.pond",
        inICloud: false,
        movePath:
          "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Pond/Archive.pond",
      }),
      "library.move": (params) => {
        const path = params?.path ?? "";
        moved.push(path);
        return { ok: true as const, path };
      },
    },
  });
  const view = await render();
  try {
    await click("Move to iCloud Drive");
    const confirm = [...document.querySelectorAll("button")].filter(
      (entry) => entry.textContent === "Move to iCloud Drive",
    );
    await act(async () => confirm.at(-1)?.click());
    await settle();
    expect(moved).toEqual([
      "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Pond/Archive.pond",
    ]);
  } finally {
    await view.unmount();
  }
});

it("tells you how to open a Library in iCloud Drive on iPhone", async () => {
  bridge.use({
    query: {
      "librarySync.status": () => ({
        ...OFF,
        state: "blocked",
        blockedBy: "iCloud Drive",
      }),
      "librarySync.iCloud": () => ({
        name: "Archive.pond",
        inICloud: true,
        movePath: null,
      }),
    },
  });
  const view = await render();
  try {
    expect(view.host.textContent).toContain("Open on iPhone");
    expect(view.host.textContent).toContain(
      "choose Open From iCloud Drive, then pick Archive.pond",
    );
    expect(view.host.textContent).not.toContain("Move to iCloud Drive");
  } finally {
    await view.unmount();
  }
});
