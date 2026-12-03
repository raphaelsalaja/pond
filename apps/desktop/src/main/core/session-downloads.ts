import { createHash } from "node:crypto";
import { CANCEL_REASON, queueGenerations, saves, tasks } from "@pond/schema/db";
import type { ConnectedAccount } from "@pond/schema/db";
import { ROTATING_SESSIONS } from "@pond/schema/session";
import type { ExtensionCookie } from "@pond/schema/session";
import {
  and,
  eq,
  inArray,
  isNull,
  like,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { getDb } from "../db";
import { retryFailedSaves } from "./pipeline/enqueue-scheduling";
import { liftSourceAuthStop } from "./pipeline/source-admission";
import { currentLibraryId } from "./prefs-scope";
import { refreshSave } from "./refresh";
import { isAuthCookieName } from "./refresh/harvest-window";
import { listAccountsForSource } from "./sync/accounts";

const generationTasks = alias(tasks, "generation_tasks");
const resumedCredentials = new Map<
  string,
  { digest: string; saveIds: Set<string> }
>();
const seenCredentials = new Map<string, string>();

function credentialDigest(
  account: ConnectedAccount,
  cookies: ReadonlyArray<ExtensionCookie>,
): string {
  const rotating = ROTATING_SESSIONS.get(account.source);
  const values = cookies
    .flatMap((cookie) =>
      isAuthCookieName(account.source, cookie.name, cookie.value) ||
      rotating?.rotates.includes(cookie.name)
        ? [
            JSON.stringify([
              cookie.name,
              cookie.domain,
              cookie.path,
              cookie.value,
            ]),
          ]
        : [],
    )
    .sort();
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

/**
 * A refresh you asked for that hit the sign-in wall. Its Save went back to complete to keep the old files,
 * so the blocked harvest is the only record that the refresh never ran.
 */
const blockedUserRefresh = and(
  eq(saves.status, "complete"),
  eq(tasks.op, "harvest_metadata"),
  eq(queueGenerations.kind, "refresh"),
  eq(sql`json_extract(${tasks.payload}, '$.priority')`, "interactive"),
);

async function resumeRefreshes(ids: ReadonlyArray<string>): Promise<number> {
  let resumed = 0;
  for (const id of ids) {
    const outcome = await refreshSave(id);
    if (outcome.ok) resumed += 1;
  }
  return resumed;
}

export async function resumeSessionDownloads(
  account: ConnectedAccount,
  cookies?: ReadonlyArray<ExtensionCookie>,
): Promise<number> {
  const credentialKey = `${currentLibraryId()}:${account.id}`;
  const digest = cookies ? credentialDigest(account, cookies) : null;
  /** Replaying the credentials that hit the sign-in wall would only hit it again. */
  if (digest === null || seenCredentials.get(credentialKey) !== digest) {
    if (digest !== null) seenCredentials.set(credentialKey, digest);
    await liftSourceAuthStop(account.source);
  }
  const accounts = await listAccountsForSource(account.source);
  const accountFilter =
    accounts[0]?.id === account.id
      ? or(eq(saves.accountId, account.id), isNull(saves.accountId))
      : eq(saves.accountId, account.id);
  const db = await getDb();
  const rows = db
    .selectDistinct({ id: saves.id, status: saves.status })
    .from(saves)
    .innerJoin(tasks, eq(tasks.saveId, saves.id))
    .leftJoin(queueGenerations, eq(queueGenerations.id, tasks.generationId))
    .where(
      and(
        eq(saves.source, account.source),
        accountFilter,
        isNull(saves.deletedAt),
        or(inArray(saves.status, ["failed", "ingesting"]), blockedUserRefresh),
        eq(tasks.status, "blocked"),
        like(tasks.lastError, "AuthRequiredError:%"),
        notExists(
          db
            .select({ id: generationTasks.id })
            .from(generationTasks)
            .where(
              and(
                eq(generationTasks.saveId, saves.id),
                or(
                  eq(generationTasks.status, "cancelled"),
                  eq(generationTasks.lastError, CANCEL_REASON),
                ),
              ),
            ),
        ),
        notExists(
          db
            .select({ id: generationTasks.id })
            .from(generationTasks)
            .innerJoin(
              queueGenerations,
              eq(queueGenerations.id, generationTasks.generationId),
            )
            .where(
              and(
                eq(generationTasks.saveId, saves.id),
                inArray(generationTasks.status, [
                  "pending",
                  "deferred",
                  "running",
                  "blocked",
                ]),
                inArray(queueGenerations.status, [
                  "paused",
                  "cancelling",
                  "cancelled",
                ]),
              ),
            ),
        ),
      ),
    )
    .all();
  if (rows.length === 0) return 0;
  let credentials: { digest: string; saveIds: Set<string> } | undefined;
  if (digest !== null) {
    const previous = resumedCredentials.get(credentialKey);
    credentials =
      previous?.digest === digest ? previous : { digest, saveIds: new Set() };
  }
  const ids = rows
    .map((row) => row.id)
    .filter((id) => !credentials?.saveIds.has(id));
  if (ids.length === 0) return 0;
  if (credentials) {
    for (const id of ids) credentials.saveIds.add(id);
    resumedCredentials.set(credentialKey, credentials);
  }
  try {
    const refreshes = new Set(
      rows.flatMap((row) => (row.status === "complete" ? [row.id] : [])),
    );
    const retries = ids.filter((id) => !refreshes.has(id));
    /** An empty list would retry every failed Save. */
    const retried =
      retries.length > 0
        ? await retryFailedSaves(retries, { liftAuthStop: false })
        : 0;
    const queued =
      retried + (await resumeRefreshes(ids.filter((id) => refreshes.has(id))));
    if (queued === 0) {
      for (const id of ids) credentials?.saveIds.delete(id);
    }
    return queued;
  } catch (error) {
    for (const id of ids) credentials?.saveIds.delete(id);
    throw error;
  }
}
