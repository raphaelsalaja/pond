import type { ConnectedAccount } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import type {
  SavedPostsPage,
  SavedPostsPageResult,
} from "@pond/schema/saved-posts";
import log from "electron-log/main.js";
import { z } from "zod";
import { enqueue } from "../pipeline/enqueue";
import { mergeListKindsOntoExisting } from "../pipeline/list-kinds";
import {
  createQueueGeneration,
  releaseQueueGeneration,
} from "../pipeline/queue-generations";
import { captureFromPageDom } from "../refresh/harvest/from-page";
import { inPageLinkedInNormalize } from "../refresh/harvest/linkedin/normalize";
import type { VoyagerClusterReply } from "../refresh/harvest/linkedin/normalize";
import type { ListEntry } from "../refresh/harvest/list-types";
import { isSyncBlockedByStorageGuard } from "../storage-watcher";
import {
  findAccountByHandle,
  getAccountSync,
  listAccountsForSource,
  patchAccountSync,
} from "./accounts";
import { listQueueItem } from "./list-seed";
import { loadSyncBaseline } from "./sync-baseline";

const norm = inPageLinkedInNormalize();

function isClusterReply(
  reply: JsonValue,
): reply is JsonValue & VoyagerClusterReply {
  return typeof reply === "object" && reply !== null && !Array.isArray(reply);
}

/** Seeds the Save from the list, because Pond's own session may not be able to open the post. */
function withCapture(entry: ListEntry): ListEntry {
  const { sourceId, url, title, description, author, mediaUrls } = entry;
  const capture = captureFromPageDom(
    {
      title,
      description,
      author,
      mediaUrls,
      meta: { publishedAt: norm.publishedAtFromId(sourceId) },
    },
    { source: "linkedin", url, sourceId },
  );
  return capture ? { ...entry, capture } : entry;
}

const ViewerSchema = z.object({
  included: z
    .array(
      z.object({ publicIdentifier: z.string().optional().catch(undefined) }),
    )
    .catch([]),
});

function handleOf(viewer: JsonValue): string | null {
  const { data } = ViewerSchema.safeParse(viewer);
  return (
    data?.included.find((entity) => entity.publicIdentifier)
      ?.publicIdentifier ?? null
  );
}

/** The browser can be signed in as someone else, whose posts must not land in this Account. */
async function accountFor({
  source,
  viewer,
}: SavedPostsPage): Promise<
  | { account: ConnectedAccount }
  | { account: null; reason: "not_connected" | "other_account" }
> {
  const accounts = await listAccountsForSource(source);
  const handle = handleOf(viewer);
  if (accounts.length === 0) {
    return { account: null, reason: "not_connected" };
  }
  const matched = handle ? await findAccountByHandle(source, handle) : null;
  if (matched) return { account: matched };
  const [sole] = accounts;
  if (accounts.length === 1 && sole && !(handle && sole.handle)) {
    return { account: sole };
  }
  return { account: null, reason: "other_account" };
}

/** Queues one page of the saved list your browser read, for when a site turns Pond's own window away. */
export async function importSavedPostsPage(
  page: SavedPostsPage,
): Promise<SavedPostsPageResult> {
  if (isSyncBlockedByStorageGuard()) {
    return { ok: false, reason: "storage_full" };
  }
  const found = await accountFor(page);
  if (!found.account) return { ok: false, reason: found.reason };
  const { account } = found;

  const { source, start } = page;
  const { entries, count, total } = isClusterReply(page.reply)
    ? norm.clusterPage(page.reply)
    : { entries: [], count: 0 };
  const { knownIds, full } = await loadSyncBaseline(account, false);
  for (const id of await mergeListKindsOntoExisting(source, entries)) {
    knownIds.delete(id);
  }
  const fresh = entries
    .filter((entry) => !knownIds.has(entry.sourceId))
    .map(withCapture);

  let added = 0;
  if (fresh.length > 0) {
    const generationId = await createQueueGeneration({
      kind: "sync",
      source,
      scope: { accountId: account.id, total: fresh.length },
    });
    const queued = await enqueue(
      fresh.map((entry) => listQueueItem(source, entry)),
      { trigger: `sync:${source}`, accountId: account.id, generationId },
    ).finally(() => releaseQueueGeneration(generationId));
    added = queued.created;
  }

  const end = start + count;
  const next =
    count === 0 || (total !== undefined && end >= total) ? null : end;
  /** The browser reads from the top without gaps, so reaching the end means the whole list was read. */
  if (next === null && end > 0) {
    const { knownCount } = await getAccountSync(account.id);
    await patchAccountSync(account.id, {
      lastFullSyncAt: new Date().toISOString(),
      knownCount: Math.max(knownCount ?? 0, end),
    });
  }
  log.info(
    `[pond saved-posts] ${source} page at ${start}: ${count} read, ${added} new${next === null ? "; end of list" : ""}`,
  );
  return {
    ok: true,
    count,
    added,
    next,
    known: !full && entries.length > 0 && added === 0,
  };
}
