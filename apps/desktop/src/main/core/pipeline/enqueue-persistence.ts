import { saves, syncActions, tasks } from "@pond/schema/db";
import type {
  NewSave,
  NewSyncAction,
  NewTask,
  Save,
  Source,
  SyncAction,
} from "@pond/schema/db";
import { domainFromUrl } from "@pond/schema/domain";
import { NOT_IN_INBOX } from "@pond/schema/inbox";
import type { InboxFields } from "@pond/schema/inbox";
import { listKindsEqual, mergeListKinds } from "@pond/schema/list-kinds";
import { and, eq, inArray, like } from "drizzle-orm";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { getDb } from "../../db";
import {
  canonicalSourceId,
  DUPLICATE_SOURCE_ID_PATTERN,
} from "../../lib/duplicate-source-id";
import { persistSave } from "../persist-save";
import { enqueueCandidateKey, legacyProfileIdentities } from "./enqueue-input";
import type { EnqueueCandidate, EnqueueOptions } from "./enqueue-input";
import { createPendingTasks } from "./enqueue-scheduling";
import { seedToInsertColumns } from "./seed";

export interface EnqueueBundle {
  save: NewSave;
  tasks: Array<NewTask>;
  action: NewSyncAction;
}

export interface EnqueuePersistence {
  loadExistingSave(
    source: Source,
    sourceId: string,
    url?: string,
  ): Promise<Save | undefined>;
  /** Indexes Saves another computer wrote to the Library on disk; returns how many it found. */
  indexUnseenLibraryItems(): Promise<number>;
  loadExistingCandidateKeys(
    candidates: ReadonlyArray<EnqueueCandidate>,
  ): Promise<Set<string>>;
  insertBundle(bundle: EnqueueBundle): SyncAction | undefined;
  insertBundles(
    bundles: Array<EnqueueBundle>,
    groupSize: number,
  ): Promise<Array<SyncAction>>;
}

/** A Save the index holds apart because another Save keeps its post's Source ID; see `duplicateSourceId`. */
const indexedAsDuplicate = like(saves.sourceId, DUPLICATE_SOURCE_ID_PATTERN);

function chunk<T>(rows: Array<T>, size: number): Array<Array<T>> {
  const groups: Array<Array<T>> = [];
  for (let index = 0; index < rows.length; index += size) {
    groups.push(rows.slice(index, index + size));
  }
  return groups;
}

export async function openEnqueuePersistence(): Promise<EnqueuePersistence> {
  const db = await getDb();
  const loadIdentity = async (
    source: Source,
    sourceId: string,
  ): Promise<Save | undefined> => {
    const existing = await db
      .select()
      .from(saves)
      .where(and(eq(saves.source, source), eq(saves.sourceId, sourceId)));
    const held = existing[0];
    if (held && held.deletedAt === null) return held;
    /** Merge Duplicates may have kept the copy and trashed the Save that holds the Source ID. */
    const copies = db
      .select()
      .from(saves)
      .where(and(eq(saves.source, source), indexedAsDuplicate))
      .all()
      .filter((row) => canonicalSourceId(row.sourceId) === sourceId);
    return copies.find((row) => row.deletedAt === null) ?? held ?? copies[0];
  };
  return {
    async loadExistingSave(source, sourceId, url) {
      const exact = await loadIdentity(source, sourceId);
      if (exact || !url) return exact;
      for (const legacy of legacyProfileIdentities({ url, source, sourceId })) {
        const held = await loadIdentity(legacy.source, legacy.sourceId);
        if (held) return held;
      }
      return undefined;
    },
    async indexUnseenLibraryItems() {
      try {
        const { indexUnseenItemsInLibrary } = await import("../scan");
        return await indexUnseenItemsInLibrary();
      } catch (error) {
        /** A Library that is changing can't be read now; the next scan still finds a second copy. */
        log.warn("[pond pipeline:enqueue] could not index unseen items", error);
        return 0;
      }
    },
    async loadExistingCandidateKeys(candidates) {
      const bySource = new Map<Source, Array<EnqueueCandidate>>();
      for (const candidate of candidates) {
        const group = bySource.get(candidate.source) ?? [];
        group.push(candidate);
        bySource.set(candidate.source, group);
      }

      const existingKeys = new Set<string>();
      for (const [source, group] of bySource) {
        const ids = group.map((candidate) => candidate.sourceId);
        for (const idChunk of chunk(ids, 400)) {
          const rows = db
            .select({ sourceId: saves.sourceId })
            .from(saves)
            .where(
              and(eq(saves.source, source), inArray(saves.sourceId, idChunk)),
            )
            .all();
          for (const row of rows) {
            existingKeys.add(
              enqueueCandidateKey({ source, sourceId: row.sourceId }),
            );
          }
        }
        const duplicates = db
          .select({ sourceId: saves.sourceId })
          .from(saves)
          .where(and(eq(saves.source, source), indexedAsDuplicate))
          .all();
        for (const row of duplicates) {
          existingKeys.add(
            enqueueCandidateKey({
              source,
              sourceId: canonicalSourceId(row.sourceId),
            }),
          );
        }
      }
      const profileCandidates = candidates.filter((candidate) =>
        candidate.sourceId.startsWith("profile:"),
      );
      for (const urlChunk of chunk(
        profileCandidates.map((candidate) => candidate.url),
        400,
      )) {
        if (urlChunk.length === 0) continue;
        const legacyWebRows = db
          .select({ sourceId: saves.sourceId })
          .from(saves)
          .where(
            and(eq(saves.source, "web"), inArray(saves.sourceId, urlChunk)),
          )
          .all();
        const legacyUrls = new Set(legacyWebRows.map((row) => row.sourceId));
        for (const candidate of profileCandidates) {
          if (legacyUrls.has(candidate.url)) {
            existingKeys.add(enqueueCandidateKey(candidate));
          }
        }
      }
      const cosmosHandles = profileCandidates.flatMap((candidate) =>
        candidate.source === "cosmos"
          ? [candidate.sourceId.slice("profile:".length)]
          : [],
      );
      for (const idChunk of chunk(cosmosHandles, 400)) {
        if (idChunk.length === 0) continue;
        const rows = db
          .select({ sourceId: saves.sourceId })
          .from(saves)
          .where(
            and(eq(saves.source, "cosmos"), inArray(saves.sourceId, idChunk)),
          )
          .all();
        const legacyIds = new Set(rows.map((row) => row.sourceId));
        for (const candidate of profileCandidates) {
          if (
            candidate.source === "cosmos" &&
            legacyIds.has(candidate.sourceId.slice("profile:".length))
          ) {
            existingKeys.add(enqueueCandidateKey(candidate));
          }
        }
      }
      return existingKeys;
    },
    insertBundle(bundle) {
      /** Atomic insertion prevents a crash from leaving a half-ingested Save. */
      return db.transaction((tx) => {
        tx.insert(saves).values(bundle.save).run();
        tx.insert(tasks).values(bundle.tasks).run();
        return tx
          .insert(syncActions)
          .values(bundle.action)
          .returning()
          .all()[0];
      });
    },
    async insertBundles(bundles, groupSize) {
      const insertedActions: Array<SyncAction> = [];
      for (const group of chunk(bundles, groupSize)) {
        const groupActions = db.transaction((tx) => {
          tx.insert(saves)
            .values(group.map((bundle) => bundle.save))
            .run();
          tx.insert(tasks)
            .values(group.flatMap((bundle) => bundle.tasks))
            .run();
          return tx
            .insert(syncActions)
            .values(group.map((bundle) => bundle.action))
            .returning()
            .all();
        });
        insertedActions.push(...groupActions);
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      }
      return insertedActions;
    },
  };
}

export async function persistMergedListKinds(
  saveId: string,
  current: Save["listKinds"],
  incoming: NonNullable<Save["listKinds"]>,
  reason: string,
): Promise<void> {
  if (incoming.length === 0) return;
  const merged = mergeListKinds(current, incoming);
  if (listKindsEqual(current, merged)) return;
  await persistSave(saveId, { listKinds: merged }, { actorReason: reason });
}

export function createEnqueueBundle(
  candidate: EnqueueCandidate,
  opts: Pick<EnqueueOptions, "accountId" | "generationId" | "trigger">,
  now: Date,
  actorReason: string,
  inbox: InboxFields = NOT_IN_INBOX,
): EnqueueBundle {
  const id = ulid();
  const save: NewSave = {
    id,
    source: candidate.source,
    sourceId: candidate.sourceId,
    accountId: opts.accountId ?? null,
    url: candidate.url,
    siteName: domainFromUrl(candidate.url),
    status: "ingesting",
    ingestStartedAt: now,
    tags: [],
    listKinds: candidate.listKinds,
    files: [],
    coverIndex: 0,
    savedAt: now,
    createdAt: now,
    ...inbox,
  };
  if (candidate.seed) {
    Object.assign(save, seedToInsertColumns(candidate.seed));
  }
  return {
    save,
    tasks: createPendingTasks(
      id,
      candidate.source,
      now,
      opts.trigger,
      ulid,
      opts.generationId,
      candidate.url,
    ),
    action: {
      modelName: "save",
      modelId: id,
      action: "I",
      data: save,
      actor: opts.trigger?.startsWith("user:") ? "user" : "system",
      actorReason,
      batchId: ulid(),
    },
  };
}
