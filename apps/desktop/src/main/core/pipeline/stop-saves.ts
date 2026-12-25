import { saves, syncActions, tasks } from "@pond/schema/db";
import type { Save, SaveStatus } from "@pond/schema/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { ulid } from "ulid";
import { getDb } from "../../db";
import { broadcastSyncAction, withMutationScope } from "../executor";
import { abortRunningIngest } from "./running-ingest";

/** Saves stopped per commit, well under SQLite's variable limit. */
const SAVES_PER_COMMIT = 200;

/** Another Pond process may write between this transaction's read and its write. */
const IMMEDIATE = { behavior: "immediate" } as const;

interface Stop {
  /** Whether this applies to a Save; the rest are left alone. */
  applies: (save: Pick<Save, "status" | "deletedAt">) => boolean;
  status: SaveStatus;
  taskError: string;
  actorReason: string;
}

/** Ends the unfinished steps of these Saves and gives them `status`. Returns how many it stopped. */
export async function stopSaves(
  ids: ReadonlyArray<string>,
  stop: Stop,
): Promise<number> {
  const unique = [...new Set(ids)];
  let stopped = 0;
  for (let at = 0; at < unique.length; at += SAVES_PER_COMMIT) {
    const chunk = await endTasks(unique.slice(at, at + SAVES_PER_COMMIT), stop);
    if (chunk.length === 0) continue;
    await setStatus(chunk, stop);
    stopped += chunk.length;
  }
  return stopped;
}

/** Runs outside the mutation scope, so a long write elsewhere can't keep a stopped download going. */
async function endTasks(
  ids: ReadonlyArray<string>,
  { applies, taskError }: Stop,
): Promise<Array<string>> {
  const db = await getDb();
  /** Only by id: with a condition on status or Trash, SQLite walks every Save that meets it. */
  const found = new Map(
    db
      .select({
        id: saves.id,
        status: saves.status,
        deletedAt: saves.deletedAt,
      })
      .from(saves)
      .where(inArray(saves.id, [...ids]))
      .all()
      .map((row) => [row.id, row]),
  );
  const stopping = ids.filter((id) => {
    const save = found.get(id);
    return save !== undefined && applies(save);
  });
  if (stopping.length === 0) return stopping;

  const running = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(inArray(tasks.saveId, stopping), eq(tasks.status, "running")))
    .all();
  for (const { id } of running) abortRunningIngest(id);

  const now = new Date();
  db.update(tasks)
    .set({
      status: "cancelled",
      lastError: taskError,
      cancellationFence: sql`${tasks.cancellationFence} + 1`,
      leaseOwner: null,
      leaseToken: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        inArray(tasks.saveId, stopping),
        inArray(tasks.status, ["pending", "deferred", "running", "blocked"]),
      ),
    )
    .run();
  return stopping;
}

function setStatus(
  ids: ReadonlyArray<string>,
  { status, actorReason }: Stop,
): Promise<void> {
  return withMutationScope(async () => {
    const db = await getDb();
    const these = inArray(saves.id, [...ids]);
    const actions = db.transaction((tx) => {
      const before = new Map(
        tx
          .select({ id: saves.id, status: saves.status })
          .from(saves)
          .where(these)
          .all()
          .map((row) => [row.id, row.status]),
      );
      if (before.size === 0) return [];
      tx.update(saves).set({ status }).where(these).run();
      return tx
        .insert(syncActions)
        .values(
          ids.flatMap((id) => {
            const previous = before.get(id);
            if (previous === undefined) return [];
            return {
              modelName: "save" as const,
              modelId: id,
              action: "U" as const,
              data: { status },
              prevData: { status: previous },
              actor: "system" as const,
              actorReason,
              batchId: ulid(),
            };
          }),
        )
        .returning()
        .all();
    }, IMMEDIATE);
    /** SQLite doesn't promise the order of returned rows. */
    for (const action of actions.sort((left, right) => left.id - right.id)) {
      broadcastSyncAction(action);
    }
  });
}
