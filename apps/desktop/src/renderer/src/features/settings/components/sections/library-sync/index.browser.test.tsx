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
  service: null,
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

/** A choice card reads as its title followed by its description. */
async function choose(title: string) {
  const found = [...document.querySelectorAll("button")].find((entry) =>
    entry.textContent?.startsWith(title),
  );
  if (!found) throw new Error(`Missing ${title} choice`);
  await act(async () => found.click());
  await settle();
}

it("sets up sync in an empty bucket and shows the recovery code once", async () => {
  const calls: Array<string> = [];
  bridge.use({
    query: {
      "librarySync.status": () => OFF,
      "librarySync.checkBucket": (input) => {
        calls.push(
          input.kind === "pond"
            ? `check pond ${input.library}`
            : `check ${input.bucket} ${input.region}`,
        );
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
    await choose("Your Own Bucket");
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
    await choose("Your Own Bucket");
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

it("signs in to Pond Sync with an emailed code and syncs the open Library there", async () => {
  const calls: Array<string> = [];
  let signedIn = false;
  bridge.use({
    query: {
      "librarySync.status": () => OFF,
      "pondSync.account": () =>
        signedIn
          ? {
              signedIn: true,
              server: "https://sync.pond.so",
              email: "fish@example.com",
              account: {
                email: "fish@example.com",
                plan: {
                  status: "trial",
                  canWrite: true,
                  trialEndsAt: "2026-12-28T00:00:00.000Z",
                  renewsAt: null,
                  manageable: false,
                },
                usedBytes: 0,
                quotaBytes: 100 * 1024 ** 3,
              },
              error: null,
            }
          : { signedIn: false, server: "https://sync.pond.so" },
      "pondSync.requestCode": (input) => {
        calls.push(`code for ${input.email}`);
        return { ok: true };
      },
      "pondSync.signIn": (input) => {
        calls.push(`sign in ${input.code}`);
        if (input.code !== "123456") return { ok: false, reason: "code_wrong" };
        signedIn = true;
        return { ok: true };
      },
      "pondSync.libraries": () => ({
        ok: true,
        libraries: [],
        openLibrary: "library-1",
      }),
      "librarySync.checkBucket": (input) => {
        calls.push(
          input.kind === "pond"
            ? `check pond ${input.library}`
            : "check bucket",
        );
        return { ok: true, contents: "empty" };
      },
      "librarySync.create": (input) => {
        calls.push(`create ${input.bucket.kind ?? "bucket"}`);
        return { ok: true, recoveryCode: "ABCD-EFGH-JKMN-PQRS" };
      },
    },
  });
  const view = await render();
  try {
    await click("Set Up Sync");
    await choose("Pond Sync");
    await click("Send Code");
    expect(document.body.textContent).toContain("Enter your email address.");

    await userEvent.fill(field("Email"), "fish@example.com");
    await click("Send Code");
    expect(document.body.textContent).toContain(
      "Pond sent a 6-digit code to fish@example.com.",
    );

    await userEvent.fill(field("Code"), "000000");
    await click("Sign In");
    expect(document.body.textContent).toContain("That code doesn't match.");

    await userEvent.fill(field("Code"), "123 456");
    await click("Sign In");
    expect(document.body.textContent).toContain("Choose a Library");

    await choose("This Library");
    expect(document.body.textContent).toContain("Choose a Sync Password");
    await userEvent.fill(field("Sync Password"), "correct horse battery");
    await click("Turn On Sync");
    expect(calls).toEqual([
      "code for fish@example.com",
      "sign in 000000",
      "sign in 123456",
      "check pond library-1",
      "create pond",
    ]);
    await click("Done");
    expect(view.host.textContent).toContain("Signed in as fish@example.com.");
    expect(view.host.textContent).toContain("Free trial until");
  } finally {
    await view.unmount();
  }
});
