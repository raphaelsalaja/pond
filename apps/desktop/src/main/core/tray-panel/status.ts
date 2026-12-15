import { OPS, saves, sourceGates, tasks } from "@pond/schema/db";
import type { Save, Task } from "@pond/schema/db";
import { and, count, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { app } from "electron";
import { pickCardFile } from "../../../shared/save-file-names";
import { toMs } from "../../../shared/to-ms";
import type { TrayPanelSnapshot } from "../../../shared/tray-panel-contracts";
import { getDb } from "../../db";
import { libraryRoot } from "../../paths";
import { readLibraryIdentity } from "../library-identity";
import { readQueueSummary } from "../pipeline/queue-summary";
import { pipelineSnapshot } from "../pipeline/reconciler-client";
import { projectTrayPanelActivity, projectTrayPanelAttention } from "./project";
import type { TrayPanelSaveInput } from "./project";

const ACTIVE_SAVE_LIMIT = 30;
const RECENT_SAVE_LIMIT = 4;

function millis(value: Date | number | null): number {
  return toMs(value) ?? 0;
}

function pondFileUrl(saveId: string, path: string): string {
  return `pond://${saveId}/${encodeURIComponent(path).replaceAll(/%2F/gi, "/")}`;
}

function taskOrder(task: Task): number {
  return OPS.indexOf(task.op);
}

function groupTasks(rows: Array<Task>): Map<string, Array<Task>> {
  const grouped = new Map<string, Array<Task>>();
  for (const task of rows) {
    const existing = grouped.get(task.saveId);
    if (existing) existing.push(task);
    else grouped.set(task.saveId, [task]);
  }
  for (const [saveId, list] of grouped) {
    grouped.set(
      saveId,
      list.toSorted((a, b) => taskOrder(a) - taskOrder(b)),
    );
  }
  return grouped;
}

function activityInput(
  row: Save,
  taskRows: Array<Task> | undefined,
): TrayPanelSaveInput {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    source: row.source,
    status: row.status,
    savedAt: millis(row.savedAt),
    tasks: (taskRows ?? []).map((task) => ({
      op: task.op,
      status: task.status,
      deferredReason: task.deferredReason,
      lastError: task.lastError,
      updatedAt: millis(task.updatedAt),
    })),
  };
}

export async function loadTrayPanelSnapshot(
  shell: TrayPanelSnapshot["shell"],
): Promise<TrayPanelSnapshot> {
  const db = await getDb();
  const queue = await readQueueSummary().catch(() => null);
  const pipeline = await pipelineSnapshot();
  const [activeRow] = await db
    .select({ n: count() })
    .from(saves)
    .where(and(isNull(saves.deletedAt), ne(saves.status, "skipped")));

  const activeRows = await db
    .select()
    .from(saves)
    .where(
      and(
        isNull(saves.deletedAt),
        ne(saves.source, "local"),
        inArray(saves.status, ["ingesting", "failed"]),
      ),
    )
    .orderBy(desc(saves.savedAt))
    .limit(ACTIVE_SAVE_LIMIT);
  const activeIds = activeRows.map((row) => row.id);
  const taskRows = activeIds.length
    ? await db.select().from(tasks).where(inArray(tasks.saveId, activeIds))
    : [];
  const tasksBySave = groupTasks(taskRows);
  const activityRows = activeRows.map((row) =>
    activityInput(row, tasksBySave.get(row.id)),
  );

  const gateRows = await db
    .select()
    .from(sourceGates)
    .where(ne(sourceGates.state, "closed"));

  const recentRows = await db
    .select()
    .from(saves)
    .where(and(isNull(saves.deletedAt), eq(saves.status, "complete")))
    .orderBy(desc(saves.savedAt))
    .limit(RECENT_SAVE_LIMIT);

  const identity = await readLibraryIdentity(libraryRoot()).catch(() => null);
  return {
    libraryName: identity?.name ?? "Pond",
    active: Number(activeRow?.n ?? 0),
    version: app.getVersion(),
    paused: pipeline.paused,
    ingesting: queue?.actionable ?? 0,
    inflight: queue?.running ?? pipeline.inflight,
    waiting: (queue?.waiting ?? 0) + (queue?.parked ?? 0),
    failed: (queue?.failed ?? 0) + (queue?.dead ?? 0),
    activity: projectTrayPanelActivity(activityRows),
    attention: projectTrayPanelAttention(
      activityRows,
      gateRows.map((gate) => ({
        source: gate.source,
        state: gate.state,
        reason: gate.reason,
        retryAt: gate.retryAt ? millis(gate.retryAt) : null,
      })),
    ),
    recents: recentRows.map((row) => {
      const thumbnail = pickCardFile(row.files ?? []);
      return {
        id: row.id,
        title: row.title?.trim() || row.url || "Untitled",
        url: row.url,
        source: row.source,
        mediaType: row.mediaType,
        savedAt: millis(row.savedAt),
        thumbnailUrl: thumbnail ? pondFileUrl(row.id, thumbnail.path) : null,
      };
    }),
    shell,
  };
}
