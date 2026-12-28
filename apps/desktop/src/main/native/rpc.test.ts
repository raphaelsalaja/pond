import { ExtensionSettingsSchema } from "@pond/schema/browser-extension";
import type { CaptureReceipt } from "@pond/schema/capture";
import { nativeRequestSchema } from "@pond/schema/native";
import { describe, expect, it, vi } from "vitest";
import type { AppNavigation } from "../../shared/app-navigation";
import { UnsupportedError } from "../core/pipeline/extractors/errors";
import { PondError } from "../lib/pond-error";
import type { LibraryInfo } from "../ops/library";
import { dispatchNative, lastNativeContactAt } from "./rpc";
import type { EnqueueResult, NativePorts, OperationPorts } from "./rpc";

const receipt: CaptureReceipt = {
  id: "draft-1",
  library: "/library",
  state: "complete",
  completed: 1,
  total: 1,
  saveIds: ["save-1"],
  duplicateCount: 0,
};

async function enqueueUnsupported(): Promise<EnqueueResult> {
  throw new UnsupportedError("no extractor matches url");
}

function ports(overrides: Partial<NativePorts> = {}): NativePorts {
  return {
    enqueue: vi.fn(),
    libraryInfo: vi.fn(),
    sessionPending: () => null,
    sessionImport: vi.fn(),
    appVersion: () => "0.0.1",
    ...overrides,
  };
}

describe("nativeRequestSchema", () => {
  it("accepts hello", () => {
    expect(nativeRequestSchema.parse({ type: "hello" })).toEqual({
      type: "hello",
    });
  });

  it("accepts an enqueue from a site intercept", () => {
    const row = nativeRequestSchema.parse({
      type: "enqueue",
      url: "https://x.com/i/web/status/1",
      trigger: "twitter:bookmark",
    });
    expect(row).toMatchObject({ type: "enqueue", trigger: "twitter:bookmark" });
  });

  it("accepts files.import with inbox paths", () => {
    const row = nativeRequestSchema.parse({
      type: "files.import",
      paths: ["/tmp/a.png"],
    });
    expect(row).toEqual({ type: "files.import", paths: ["/tmp/a.png"] });
  });

  it("rejects files.import with no paths", () => {
    expect(
      nativeRequestSchema.safeParse({ type: "files.import", paths: [] })
        .success,
    ).toBe(false);
  });
});

describe("dispatchNative", () => {
  it("rejects an invalid payload", async () => {
    await expect(dispatchNative({ type: "nope" }, ports())).resolves.toEqual({
      ok: false,
      error: "invalid",
    });
  });

  it("answers hello with the app version", async () => {
    await expect(dispatchNative({ type: "hello" }, ports())).resolves.toEqual({
      ok: true,
      data: { app: "pond", version: "0.0.1" },
    });
  });

  it("enqueues through the injected port", async () => {
    const p = ports({ enqueue: async () => ({ id: "01", created: true }) });
    const enqueue = vi.spyOn(p, "enqueue");
    const result = await dispatchNative(
      {
        type: "enqueue",
        url: "https://x.com/i/web/status/1",
        trigger: "toolbar",
      },
      p,
    );
    expect(result).toEqual({ ok: true, data: { id: "01", created: true } });
    expect(enqueue).toHaveBeenCalledWith("https://x.com/i/web/status/1", {
      trigger: "toolbar",
    });
  });

  it("maps UnsupportedError to unsupported_url", async () => {
    await expect(
      dispatchNative(
        { type: "enqueue", url: "https://example.invalid/x" },
        ports({ enqueue: enqueueUnsupported }),
      ),
    ).resolves.toEqual({ ok: false, error: "unsupported_url" });
  });

  it("returns library.info from the injected port", async () => {
    const info: LibraryInfo = {
      libraryId: "lib-1",
      path: "/library",
      name: "Library",
      counts: { active: 0, trashed: 0, ingesting: 0, failed: 0 },
      queue: { pending: 0, running: 0 },
      theme: null,
    };
    await expect(
      dispatchNative(
        { type: "library.info" },
        ports({ libraryInfo: async () => info }),
      ),
    ).resolves.toEqual({ ok: true, data: info });
  });

  it("returns folders.list from the injected port", async () => {
    const folder = { id: "refs", name: "Refs", parentId: null, color: null };
    await expect(
      dispatchNative(
        { type: "folders.list" },
        ports({ foldersList: async () => [folder] }),
      ),
    ).resolves.toEqual({ ok: true, data: [folder] });
  });

  it("returns tags.list from the injected port", async () => {
    const tag = { name: "pond", starred: true, usageCount: 3, lastUsedAt: 1 };
    await expect(
      dispatchNative(
        { type: "tags.list" },
        ports({ tagsList: async () => [tag] }),
      ),
    ).resolves.toEqual({ ok: true, data: [tag] });
  });

  it("reports tags.list as unavailable without a port", async () => {
    await expect(
      dispatchNative({ type: "tags.list" }, ports()),
    ).resolves.toEqual({ ok: false, error: "tags_unavailable" });
  });

  it("returns fish.list from the injected port", async () => {
    await expect(
      dispatchNative(
        { type: "fish.list" },
        ports({ fishList: async () => [{ id: "koi", name: "Koi" }] }),
      ),
    ).resolves.toEqual({ ok: true, data: [{ id: "koi", name: "Koi" }] });
  });

  it("reports fish.list as unavailable without a port", async () => {
    await expect(
      dispatchNative({ type: "fish.list" }, ports()),
    ).resolves.toEqual({ ok: false, error: "fish_unavailable" });
  });

  it("answers saves.lookup from the injected port", async () => {
    const asked: Array<string> = [];
    await expect(
      dispatchNative(
        { type: "saves.lookup", url: "https://example.com/a" },
        ports({
          saveLookup: async (url) => {
            asked.push(url);
            return { id: "save-1" };
          },
        }),
      ),
    ).resolves.toEqual({ ok: true, data: { id: "save-1" } });
    expect(asked).toEqual(["https://example.com/a"]);
  });

  it("reports saves.lookup as unavailable without a port", async () => {
    await expect(
      dispatchNative(
        { type: "saves.lookup", url: "https://example.com/a" },
        ports(),
      ),
    ).resolves.toEqual({ ok: false, error: "lookup_unavailable" });
  });

  it("rejects saves.lookup without a url", async () => {
    await expect(
      dispatchNative({ type: "saves.lookup", url: "" }, ports()),
    ).resolves.toEqual({ ok: false, error: "invalid" });
  });

  it("passes the chosen fish along with a capture", async () => {
    const p = ports({ capture: async () => receipt });
    const capture = vi.spyOn(p, "capture");
    const draft = {
      id: "draft-1",
      items: [{ kind: "url", url: "https://example.com" }],
    };
    await dispatchNative({ type: "capture.accept", draft, fishId: "koi" }, p);
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ id: "draft-1" }),
      undefined,
      "koi",
    );
  });

  it("rejects a capture for a fish id outside the fish id format", async () => {
    const capture = vi.fn();
    await expect(
      dispatchNative(
        {
          type: "capture.accept",
          draft: {
            id: "draft-1",
            items: [{ kind: "url", url: "https://example.com" }],
          },
          fishId: "../Koi",
        },
        ports({ capture }),
      ),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(capture).not.toHaveBeenCalled();
  });

  it("returns the browser extension settings from the injected port", async () => {
    const settings = ExtensionSettingsSchema.parse({ altClick: false });
    await expect(
      dispatchNative(
        { type: "extension.settings" },
        ports({ extensionSettings: async () => settings }),
      ),
    ).resolves.toEqual({ ok: true, data: settings });
  });

  it("reports extension.settings as unavailable without a port", async () => {
    await expect(
      dispatchNative({ type: "extension.settings" }, ports()),
    ).resolves.toEqual({ ok: false, error: "settings_unavailable" });
  });

  it("reads a capture receipt by draft id", async () => {
    const p = ports({ captureStatus: async () => receipt });
    const captureStatus = vi.spyOn(p, "captureStatus");
    await expect(
      dispatchNative({ type: "capture.status", id: "draft-1" }, p),
    ).resolves.toEqual({ ok: true, data: receipt });
    expect(captureStatus).toHaveBeenCalledWith("draft-1");
  });

  it("saves a queued capture right away when Pond is open, without cookies", async () => {
    const p = ports({ capture: async () => receipt });
    const capture = vi.spyOn(p, "capture");
    const draft = {
      id: "draft-1",
      items: [{ kind: "url", url: "https://example.com/a" }],
    };

    await expect(
      dispatchNative({ type: "capture.queue", draft }, p),
    ).resolves.toEqual({ ok: true, data: receipt });
    expect(capture).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "draft-1" }),
    );
  });

  it("drops cookies a queued capture tries to carry", () => {
    const parsed = nativeRequestSchema.parse({
      type: "capture.queue",
      draft: {
        id: "draft-1",
        items: [{ kind: "url", url: "https://example.com/a" }],
      },
      cookies: [{ name: "sid", value: "secret", domain: "example.com" }],
    });
    expect(parsed).not.toHaveProperty("cookies");
  });

  it("rejects a capture status id outside the draft id format", async () => {
    await expect(
      dispatchNative({ type: "capture.status", id: "../x" }, ports()),
    ).resolves.toEqual({ ok: false, error: "invalid" });
  });

  it("forwards a session import with no cookies so Pond can report it signed out", async () => {
    const rejected = {
      ok: false,
      imported: 0,
      connected: false,
      reason: "no_cookies_for_source_domain",
    };
    const p = ports({ sessionImport: async () => rejected });
    const sessionImport = vi.spyOn(p, "sessionImport");
    await expect(
      dispatchNative(
        { type: "session.import", source: "arena", cookies: [] },
        p,
      ),
    ).resolves.toEqual({ ok: true, data: rejected });
    expect(sessionImport).toHaveBeenCalledWith("arena", [], undefined);
  });

  it("forwards a rotated session to the refresh port", async () => {
    const p = ports({
      sessionRefresh: async () => ({ tracked: true, refreshed: true }),
    });
    const sessionRefresh = vi.spyOn(p, "sessionRefresh");
    await expect(
      dispatchNative(
        { type: "session.refresh", source: "youtube", cookies: [] },
        p,
      ),
    ).resolves.toEqual({ ok: true, data: { tracked: true, refreshed: true } });
    expect(sessionRefresh).toHaveBeenCalledWith("youtube", [], undefined);
  });

  it("forwards the browser agent a session came from", async () => {
    const p = ports({
      sessionImport: async () => ({ ok: true, imported: 1, connected: true }),
    });
    const sessionImport = vi.spyOn(p, "sessionImport");
    const browser = {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      brands: [
        { brand: "Chromium", version: "142" },
        { brand: "Google Chrome", version: "142" },
        { brand: "Not_A Brand", version: "99" },
      ],
      platform: "macOS",
      mobile: false,
    };
    await dispatchNative(
      { type: "session.import", source: "linkedin", cookies: [], browser },
      p,
    );
    expect(sessionImport).toHaveBeenCalledWith("linkedin", [], browser);
  });

  it("imports the session without an agent it can't read", async () => {
    const p = ports({
      sessionImport: async () => ({ ok: true, imported: 1, connected: true }),
    });
    const sessionImport = vi.spyOn(p, "sessionImport");
    await dispatchNative(
      {
        type: "session.import",
        source: "linkedin",
        cookies: [],
        browser: { userAgent: "x", brands: [{ brand: 'a"b', version: "1" }] },
      },
      p,
    );
    expect(sessionImport).toHaveBeenCalledWith("linkedin", [], undefined);
  });
});

describe("files.import", () => {
  it("hands paths to the share inbox port", async () => {
    const p = ports({ importSharedFiles: async () => ({ ids: ["s1"] }) });
    const importSharedFiles = vi.spyOn(p, "importSharedFiles");
    const response = await dispatchNative(
      { type: "files.import", paths: ["/inbox/a/b.png"] },
      p,
    );
    expect(importSharedFiles).toHaveBeenCalledWith(["/inbox/a/b.png"]);
    expect(response).toEqual({ ok: true, data: { ids: ["s1"] } });
  });

  it("reports files_unavailable when the port is missing", async () => {
    const response = await dispatchNative(
      { type: "files.import", paths: ["/inbox/a/b.png"] },
      ports(),
    );
    expect(response).toEqual({ ok: false, error: "files_unavailable" });
  });

  it("reports no_files when nothing was importable", async () => {
    const response = await dispatchNative(
      { type: "files.import", paths: ["/etc/hosts"] },
      ports({
        importSharedFiles: async () => {
          throw new Error("no_files");
        },
      }),
    );
    expect(response).toEqual({ ok: false, error: "no_files" });
  });
});

describe("app.navigate", () => {
  it("moves the Library window to a Save", async () => {
    const targets: Array<AppNavigation> = [];
    const navigate = async (target: AppNavigation) => {
      targets.push(target);
    };
    await expect(
      dispatchNative(
        { type: "app.navigate", target: { kind: "save", id: "s1" } },
        ports({ navigate }),
      ),
    ).resolves.toEqual({ ok: true, data: null });
    expect(targets).toEqual([{ kind: "save", id: "s1" }]);
  });

  it("rejects a target outside the navigation contract", async () => {
    const targets: Array<AppNavigation> = [];
    const navigate = async (target: AppNavigation) => {
      targets.push(target);
    };
    await expect(
      dispatchNative(
        { type: "app.navigate", target: { kind: "save", id: "" } },
        ports({ navigate }),
      ),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(targets).toEqual([]);
  });

  it("doesn't count as a browser extension reaching Pond", async () => {
    const before = lastNativeContactAt();
    await dispatchNative(
      { type: "app.navigate", target: { kind: "save", id: "s1" } },
      ports({ navigate: async () => {} }),
    );
    expect(lastNativeContactAt()).toBe(before);
  });
});

describe("extension contact", () => {
  it("records when a browser extension last reached Pond", async () => {
    vi.useFakeTimers({ now: 1000 });
    try {
      await dispatchNative({ type: "hello" }, ports());
      expect(lastNativeContactAt()).toBe(1000);
      vi.setSystemTime(5000);
      await dispatchNative({ type: "extension.settings" }, ports());
      expect(lastNativeContactAt()).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't count the share extension importing files", async () => {
    const before = lastNativeContactAt();
    await dispatchNative(
      { type: "files.import", paths: ["/inbox/a/b.png"] },
      ports({ importSharedFiles: async () => ({ ids: ["s1"] }) }),
    );
    expect(lastNativeContactAt()).toBe(before);
  });
});

function operations(overrides: Partial<OperationPorts> = {}): OperationPorts {
  return {
    saveFile: vi.fn(),
    list: async () => [{ name: "tags.rename" }],
    preview: async () => ({ token: "t1" }),
    run: async () => ({ changed: 1 }),
    ...overrides,
  };
}

async function stalePreview(): Promise<never> {
  throw new PondError("stale_preview", "The preview expired.");
}

describe("operations over the native socket", () => {
  it("answers a run with the operation's result", async () => {
    await expect(
      dispatchNative(
        { type: "operations.run", request: { operation: "tags.rename" } },
        ports({ operations: operations() }),
      ),
    ).resolves.toEqual({ ok: true, data: { ok: true, data: { changed: 1 } } });
  });

  it("reports a stale preview as the operation's own failure", async () => {
    await expect(
      dispatchNative(
        { type: "operations.run", request: { operation: "tags.rename" } },
        ports({ operations: operations({ run: stalePreview }) }),
      ),
    ).resolves.toEqual({
      ok: true,
      data: {
        ok: false,
        reason: "stale_preview",
        error: "The preview expired.",
      },
    });
  });

  it("rejects a request without an operation name", async () => {
    const preview = vi.fn();
    await expect(
      dispatchNative(
        { type: "operations.preview", request: { operation: "" } },
        ports({ operations: operations({ preview }) }),
      ),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(preview).not.toHaveBeenCalled();
  });

  it("says when this Pond can't run operations", async () => {
    await expect(
      dispatchNative({ type: "operations.list" }, ports()),
    ).resolves.toEqual({ ok: false, error: "operations_unavailable" });
  });

  it("doesn't count as a browser extension reaching Pond", async () => {
    const before = lastNativeContactAt();
    await dispatchNative(
      { type: "operations.list" },
      ports({ operations: operations() }),
    );
    expect(lastNativeContactAt()).toBe(before);
  });
});
