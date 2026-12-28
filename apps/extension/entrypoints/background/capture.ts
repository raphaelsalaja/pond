import { CaptureSeedSchema } from "@pond/schema/capture";
import type {
  CaptureMetadata,
  CaptureSeed,
  CaptureWebDraft,
} from "@pond/schema/capture";
import type { ExtensionCookie } from "@pond/schema/session";
import { hostToSource, sourceLabel } from "@pond/schema/source-ids";
import { allowsSiteCapture } from "@/utils/hook-capture";
import type { DetailsDraft, DetailsPreview } from "@/utils/messaging";
import { nativeCall } from "@/utils/native";
import { isSettled, outcomeFromResponse } from "@/utils/outcome";
import type { CaptureOutcome } from "@/utils/outcome";
import type { OverlayToast } from "@/utils/overlay-messaging";
import { rememberTargets } from "@/utils/recent-targets";
import { getSettings } from "@/utils/settings";
import type { PondCapturePayload } from "@/utils/types";
import { flashBadge } from "./badge";
import { libraryTargets } from "./library";
import { announce, showOverlay } from "./overlay";
import { cookiesForUrl } from "./session";
import { syncSettings } from "./settings";

const POLL_INTERVAL_MS = 750;
const POLL_ATTEMPTS = 20;

type Metadata = Partial<CaptureMetadata>;

export interface CaptureRequest {
  items: CaptureWebDraft["items"];
  title: string;
  trigger?: string;
  originUrl?: string;
  metadata?: Metadata;
  cookies?: Array<ExtensionCookie>;
  fishId?: string;
  /** The tab to confirm the save on; omit when nothing should be shown. */
  announceTab?: number;
}

function toastFor(title: string, outcome: CaptureOutcome): OverlayToast {
  const toast: OverlayToast = { id: outcome.id, status: outcome.status, title };
  if (outcome.status === "failed") toast.message = outcome.message;
  if (outcome.status === "saved" || outcome.status === "duplicate") {
    toast.saveId = outcome.saveId;
    if (outcome.warning) toast.message = outcome.warning;
  }
  return toast;
}

async function pollUntilSettled(id: string): Promise<CaptureOutcome | null> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    await new Promise((resolve) => {
      setTimeout(resolve, POLL_INTERVAL_MS);
    });
    const response = await nativeCall({ type: "capture.status", id });
    /** Pond builds without `capture.status` answer `invalid`; the save still lands. */
    if (!response.ok) return null;
    const outcome = outcomeFromResponse(id, response);
    if (isSettled(outcome)) return outcome;
  }
  return null;
}

const savedListeners = new Set<(tabId: number) => void>();

/** Runs after a save from a tab lands, so the tab can show its page is now in the Library. */
export function onTabSaved(listener: (tabId: number) => void): void {
  savedListeners.add(listener);
}

function settle(tab: number | undefined, outcome: CaptureOutcome) {
  if (tab === undefined) return;
  if (outcome.status !== "saved" && outcome.status !== "duplicate") return;
  for (const listener of savedListeners) listener(tab);
}

export async function submitCapture(
  request: CaptureRequest,
): Promise<CaptureOutcome> {
  const id = crypto.randomUUID();
  const tags = request.metadata?.tags ?? [];
  const folderIds = request.metadata?.folderIds ?? [];
  const tab = request.announceTab;
  const title = request.metadata?.title || request.title;
  if (tab !== undefined) {
    void announce(tab, { id, status: "sending", title });
  }
  const draft: CaptureWebDraft = {
    id,
    trigger: request.trigger,
    originUrl: request.originUrl,
    metadata: { ...request.metadata, tags, folderIds },
    items: request.items,
  };
  let response = await nativeCall({
    type: "capture.accept",
    draft,
    cookies: request.cookies?.length ? request.cookies : undefined,
    fishId: request.fishId,
  });
  /** Pond is closed. Its native host keeps the save on disk until Pond opens, so the cookies stay behind. */
  if (!response.ok && response.error === "offline" && response.queue) {
    response = await nativeCall({ type: "capture.queue", draft });
  }
  const outcome = outcomeFromResponse(id, response);
  if (outcome.status !== "failed" && outcome.status !== "offline") {
    void rememberTargets(folderIds, tags);
  }
  if (tab !== undefined) void announce(tab, toastFor(title, outcome));
  if (isSettled(outcome)) {
    settle(tab, outcome);
  } else {
    void pollUntilSettled(id).then(async (polled) => {
      /** Pond accepted the save, so without a final state it is queued, not lost. */
      const settled: CaptureOutcome = polled ?? { status: "saved", id };
      if (tab !== undefined) await announce(tab, toastFor(title, settled));
      settle(tab, settled);
    });
  }
  return outcome;
}

export function isWebUrl(url: string | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url);
}

function pageUrl(tab: chrome.tabs.Tab | undefined): string | undefined {
  return isWebUrl(tab?.url) ? tab.url : undefined;
}

export function pageDraft(tab: chrome.tabs.Tab): DetailsDraft | null {
  const url = pageUrl(tab);
  if (!url) return null;
  return {
    kind: "page",
    items: [{ kind: "url", url, title: tab.title || undefined }],
    title: tab.title || url,
    url,
    trigger: "action",
    preview: null,
  };
}

export function linkDraft(
  url: string | undefined,
  label: string | undefined,
  trigger: string,
): DetailsDraft | null {
  if (!isWebUrl(url)) return null;
  return {
    kind: "link",
    items: [{ kind: "url", url }],
    title: label?.trim() || url,
    url,
    trigger,
    preview: null,
  };
}

export function mediaDraft(
  url: string | undefined,
  tab: chrome.tabs.Tab | undefined,
  trigger: string,
  title?: string,
): DetailsDraft | null {
  if (!isWebUrl(url)) return null;
  return {
    kind: "media",
    items: [{ kind: "asset", url }],
    title: title?.trim() || tab?.title || url,
    url,
    originUrl: pageUrl(tab),
    trigger,
    preview: { src: url },
  };
}

export function screenshotDraft(
  tab: chrome.tabs.Tab,
  dataUrl: string,
  size: Required<Omit<DetailsPreview, "src">>,
): DetailsDraft {
  const title = tab.title || "Page screenshot";
  return {
    kind: "screenshot",
    items: [{ kind: "image", dataUrl, title }],
    title,
    url: tab.url ?? "",
    originUrl: pageUrl(tab),
    trigger: "screenshot",
    preview: { src: dataUrl, ...size },
  };
}

async function draftCookies(draft: DetailsDraft) {
  if (draft.kind === "screenshot") return undefined;
  const from = draft.kind === "media" ? draft.originUrl : draft.url;
  return from ? await cookiesForUrl(from) : undefined;
}

/** Saves a draft as is, or with what the person picked in the details window. */
export async function saveDraft(
  draft: DetailsDraft,
  tabId: number | undefined,
  metadata?: Metadata,
  fishId?: string,
): Promise<CaptureOutcome> {
  return submitCapture({
    items: draft.items,
    title: draft.title,
    trigger: draft.trigger,
    originUrl: draft.originUrl,
    metadata:
      draft.kind === "screenshot" && !metadata?.tags?.length
        ? { ...metadata, tags: ["screenshot"] }
        : metadata,
    cookies: await draftCookies(draft),
    fishId,
    announceTab: tabId,
  });
}

/** Opens the details window when the settings ask for it; pages that refuse the overlay save straight away. */
export async function offerDraft(
  draft: DetailsDraft | null,
  tabId: number | undefined,
): Promise<void> {
  if (!draft) {
    flashBadge(tabId, "failed");
    return;
  }
  const { askDetails } = await getSettings();
  if (askDetails && tabId !== undefined) {
    const request = libraryTargets().then((library) => ({
      view: "details" as const,
      draft,
      library,
    }));
    if (await showOverlay(tabId, request)) return;
  }
  await saveDraft(draft, tabId);
}

const SITE_ACTIONS = new Set(["like", "upvote", "bookmark", "star"]);

function siteTitle(url: string, trigger: string | undefined): string {
  const source = hostToSource(url);
  const label = source ? sourceLabel(source) : new URL(url).hostname;
  const action = trigger?.split(":")[1] ?? "";
  return `${label} ${SITE_ACTIONS.has(action) ? action : "save"}`;
}

/** The page wrote the Seed, so only one for this site's own Source rides along; any other makes a bare save. */
export function seedForSite(
  url: string,
  seed: PondCapturePayload["seed"],
): CaptureSeed | undefined {
  if (seed === undefined) return undefined;
  const parsed = CaptureSeedSchema.safeParse(seed);
  if (!parsed.success || parsed.data.source !== hostToSource(url)) {
    return undefined;
  }
  return parsed.data;
}

type UrlItem = Extract<CaptureWebDraft["items"][number], { kind: "url" }>;

/** Saves an item a site hook saw you save, like, or bookmark. */
export async function saveFromSite(
  { url, trigger, collectionIds, seed }: PondCapturePayload,
  tabId: number | undefined,
): Promise<CaptureOutcome> {
  await syncSettings(true);
  if (!allowsSiteCapture(url, trigger, await getSettings())) {
    /** The page hook ignores this result, so a like that is turned off stays quiet. */
    return { status: "sending", id: crypto.randomUUID() };
  }
  const item: UrlItem = { kind: "url", url };
  if (collectionIds?.length) item.collectionIds = collectionIds;
  const parsed = seedForSite(url, seed);
  if (parsed) item.seed = parsed;
  return submitCapture({
    items: [item],
    title: siteTitle(url, trigger),
    trigger,
    announceTab: tabId,
  });
}
