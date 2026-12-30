import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  API_THUMBNAIL_SIZES,
  ApiEditFoldersRequestSchema,
  ApiEditTagsRequestSchema,
  ApiFavoriteRequestSchema,
  ApiNoteRequestSchema,
  ApiRatingRequestSchema,
  ApiSaveIdsRequestSchema,
  ApiSavesGetParamsSchema,
  ApiTitleRequestSchema,
} from "@pond/schema/api";
import type { ApiSaveState, ApiSaveText } from "@pond/schema/api";
import { folders, SOURCES, saves, tasks } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import mime from "mime-types";
import { z } from "zod";
import type { BulkEdit } from "../../shared/bulk-contracts";
import { savePreviewFile } from "../core/save-preview-file";
import { readLibraryMedia } from "../core/storage/library-media-storage";
import { PondError } from "../lib/pond-error";
import { fileChunks, webByteStream } from "../lib/web-stream";
import { saveFile } from "../paths";
import { apiRuntime, inLibrary, openLibraryOnly } from "./api-runtime";
import type { ApiRuntime } from "./api-runtime";
import {
  apiSavesByIds,
  livePageFilter,
  requireSaves,
  selectApiSaves,
} from "./api-saves";
import { apiError, handleApiError, invalidRequest } from "./errors";

const IdQuerySchema = z.object({
  id: z.string().min(1),
  libraryId: z.string().optional(),
});

function queryParams(c: Context) {
  return Object.fromEntries(new URL(c.req.url).searchParams.entries());
}

async function readParams(c: Context): Promise<JsonValue> {
  if (c.req.method !== "POST") return queryParams(c);
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}

/** The Save a request names, and the Library it names it in. */
function idQuery(c: Context) {
  const parsed = IdQuerySchema.safeParse(queryParams(c));
  if (!parsed.success) {
    throw new PondError("invalid_request", "Pass a Save id as ?id=.");
  }
  return parsed.data;
}

async function saveRow(runtime: ApiRuntime, id: string) {
  const [row] = await (
    await runtime.getDb()
  )
    .select({
      files: saves.files,
      title: saves.title,
      description: saves.description,
      notes: saves.notes,
      caption: saves.caption,
      ocrText: saves.ocrText,
      transcript: saves.transcript,
    })
    .from(saves)
    .where(eq(saves.id, id))
    .limit(1);
  if (!row) throw new PondError("save_not_found", `No Save has the id ${id}.`);
  return row;
}

async function editedCount<Value>(
  ids: ReadonlyArray<string>,
  read: (ids: ReadonlyArray<string>) => Promise<Map<string, Value>>,
  edit: () => Promise<void>,
): Promise<{ changed: number }> {
  const before = await read(ids);
  await edit();
  const after = await read(ids);
  const changed = [...new Set(ids)].filter(
    (id) => JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id)),
  ).length;
  return { changed };
}

async function tagsOf(runtime: ApiRuntime, ids: ReadonlyArray<string>) {
  const rows = await (
    await runtime.getDb()
  )
    .select({ id: saves.id, tags: saves.tags })
    .from(saves)
    .where(inArray(saves.id, [...ids]));
  return new Map(rows.map((row) => [row.id, [...row.tags].sort()]));
}

async function foldersOf(runtime: ApiRuntime, ids: ReadonlyArray<string>) {
  const saved = await apiSavesByIds(runtime, ids, { includeDeleted: true });
  return new Map(saved.map((save) => [save.id, [...save.folderIds].sort()]));
}

export function savesRoutes(runtime: ApiRuntime = apiRuntime): Hono {
  const routes = new Hono();
  const bulkEdit = (input: BulkEdit) =>
    runtime.bulkEdit({
      ...input,
      actorReason: `api:${input.operation.kind}`,
    });

  routes.on(["GET", "POST"], "/get", async (c) => {
    const params = ApiSavesGetParamsSchema.parse(await readParams(c));
    return inLibrary(runtime, params.libraryId, "read", async () => {
      const limit = Math.min(Number(params.limit ?? 200), 1000);
      const offset = Math.max(Number(params.offset ?? 0), 0);
      const includeDeleted =
        params.includeDeleted === "true" || params.includeDeleted === true;
      const ids = Array.isArray(params.ids)
        ? params.ids
        : (params.ids?.split(",").filter(Boolean) ?? []);
      const source = params.source
        ? SOURCES.find((entry) => entry === params.source)
        : undefined;
      const wholeLibrary =
        !ids.length && !params.source && !params.folderId && !params.tag;
      const data = await selectApiSaves(runtime, {
        where: and(
          includeDeleted
            ? undefined
            : wholeLibrary
              ? await livePageFilter(runtime)
              : isNull(saves.deletedAt),
          ids.length ? inArray(saves.id, ids) : undefined,
          params.source
            ? source
              ? eq(saves.source, source)
              : sql`0`
            : undefined,
          /** The same Saves the folder and tag counts of `/library/folders` and `/library/tags` cover, whatever their status. */
          params.folderId
            ? sql`${saves.id} in (select sf.save_id from save_folders sf where sf.folder_id = ${params.folderId})`
            : undefined,
          params.tag
            ? sql`exists (select 1 from json_each(${saves.tags}) where value = ${params.tag})`
            : undefined,
        ),
        limit,
        offset,
      });
      return c.json({
        status: "success",
        data,
        meta: {
          limit,
          offset,
          count: data.length,
          hasMore: data.length === limit,
          /** Names the folder or tag the list was narrowed to, so a client can tell this server took the filter. */
          folderId: params.folderId || undefined,
          tag: params.tag || undefined,
        },
      });
    });
  });

  routes.get("/info", async (c) => {
    const { id, libraryId } = idQuery(c);
    return inLibrary(runtime, libraryId, "read", async () => {
      const [save] = await apiSavesByIds(runtime, [id], {
        includeDeleted: true,
      });
      if (!save) {
        throw new PondError("save_not_found", `No Save has the id ${id}.`);
      }
      return c.json({ status: "success", data: save });
    });
  });

  routes.get("/text", async (c) => {
    const { id, libraryId } = idQuery(c);
    return inLibrary(runtime, libraryId, "read", async () => {
      const row = await saveRow(runtime, id);
      const data: ApiSaveText = {
        id,
        title: row.title,
        description: row.description ?? "",
        note: row.notes ?? "",
        caption: row.caption ?? "",
        ocr: row.ocrText ?? "",
        transcript: row.transcript ?? "",
      };
      return c.json({ status: "success", data });
    });
  });

  routes.get("/thumb", async (c) => {
    const { id, libraryId } = idQuery(c);
    return inLibrary(runtime, libraryId, "read", async () => {
      const requested = c.req.query("size") ?? "original";
      const size = API_THUMBNAIL_SIZES.find((entry) => entry === requested);
      if (!size) {
        return apiError(
          c,
          "invalid_request",
          `Pass size as one of ${API_THUMBNAIL_SIZES.join(", ")}.`,
        );
      }
      const { files } = await saveRow(runtime, id);
      const { path, type } = await savePreviewFile(id, files, size);
      const info = await stat(path);
      const etag = `"${info.size.toString(36)}-${info.mtimeMs.toString(36)}-${size}"`;
      const headers = {
        "content-type": type,
        "cache-control": "private, max-age=300",
        etag,
      };
      if (c.req.header("if-none-match") === etag) {
        return c.body(null, 304, headers);
      }
      const bytes = await readLibraryMedia(path);
      return c.body(Uint8Array.from(bytes), 200, headers);
    });
  });

  routes.get("/file", async (c) => {
    const { id, libraryId } = idQuery(c);
    return inLibrary(runtime, libraryId, "read", async () => {
      const index = Number(c.req.query("index") ?? 0);
      const { files } = await saveRow(runtime, id);
      const file = Number.isInteger(index) ? files[index] : undefined;
      if (!file) {
        throw new PondError(
          "invalid_request",
          `This Save has ${files.length} files. Pass an index below that.`,
        );
      }
      const path = saveFile(id, basename(file.path));
      if (!existsSync(path)) {
        throw new PondError(
          "not_found",
          "This file is missing from the Library.",
        );
      }
      const info = await stat(path);
      const type =
        file.mimeType ||
        mime.contentType(extname(path)) ||
        "application/octet-stream";
      return new Response(webByteStream(fileChunks(path)), {
        headers: {
          "content-type": type,
          "content-length": String(info.size),
          "content-disposition": `inline; filename="${encodeURIComponent(basename(path))}"`,
        },
      });
    });
  });

  routes.get("/related", async (c) => {
    /** Related Saves come from the vectors of the open Library. */
    const { id, libraryId } = idQuery(c);
    openLibraryOnly(runtime, libraryId);
    await requireSaves(runtime, [id]);
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 12), 1), 50);
    const { relatedSaves } = await import("../core/semantic-recommendations");
    const { items } = await relatedSaves(await runtime.getDb(), { id, limit });
    return c.json({
      status: "success",
      data: await apiSavesByIds(
        runtime,
        items.map((item) => item.id),
      ),
    });
  });

  routes.get("/status", async (c) => {
    const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean);
    if (!ids.length || ids.length > 1000) {
      return apiError(
        c,
        "invalid_request",
        "Pass up to 1000 comma-separated Save ids as ?ids=.",
      );
    }
    return inLibrary(runtime, c.req.query("libraryId"), "read", async () => {
      const db = await runtime.getDb();
      const counts = await db
        .select({
          saveId: tasks.saveId,
          pending: sql<number>`sum(${tasks.status} in ('pending', 'deferred', 'running'))`,
          failed: sql<number>`sum(${tasks.status} in ('dead', 'blocked'))`,
        })
        .from(tasks)
        .where(inArray(tasks.saveId, ids))
        .groupBy(tasks.saveId);
      const byId = new Map(counts.map((row) => [row.saveId, row]));
      const data: Array<ApiSaveState> = (
        await apiSavesByIds(runtime, ids, { includeDeleted: true })
      ).map((save) => ({
        id: save.id,
        status: save.status,
        deleted: save.deletedAt !== null,
        pendingTasks: Number(byId.get(save.id)?.pending ?? 0),
        failedTasks: Number(byId.get(save.id)?.failed ?? 0),
        thumbnail: save.thumbnail,
        text: save.text,
      }));
      return c.json({ status: "success", data });
    });
  });

  routes.post("/tags", async (c) => {
    const parsed = ApiEditTagsRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    const { ids, add, remove, libraryId } = parsed.data;
    return inLibrary(runtime, libraryId, "edit", async () => {
      await requireSaves(runtime, ids);
      const data = await editedCount(
        ids,
        (read) => tagsOf(runtime, read),
        async () => {
          if (add.length) {
            await bulkEdit({
              ids,
              operation: { kind: "tags", tags: add, mode: "add" },
            });
          }
          if (remove.length) {
            await bulkEdit({
              ids,
              operation: { kind: "tags", tags: remove, mode: "remove" },
            });
          }
        },
      );
      return c.json({ status: "success", data });
    });
  });

  routes.post("/folders", async (c) => {
    const parsed = ApiEditFoldersRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    const { ids, add, remove, libraryId } = parsed.data;
    return inLibrary(runtime, libraryId, "edit", async () => {
      await requireSaves(runtime, ids);
      const named = [...new Set([...add, ...remove])];
      const known = new Set(
        named.length
          ? (
              await (
                await runtime.getDb()
              )
                .select({ id: folders.id })
                .from(folders)
                .where(inArray(folders.id, named))
            ).map((folder) => folder.id)
          : [],
      );
      const unknown = named.filter((id) => !known.has(id));
      if (unknown.length) {
        throw new PondError(
          "folder_not_found",
          `No folder has the id ${unknown.join(", ")}.`,
        );
      }
      const data = await editedCount(
        ids,
        (read) => foldersOf(runtime, read),
        () =>
          runtime.assignFolders({
            saveIds: ids,
            addIds: add,
            removeIds: remove,
          }),
      );
      return c.json({ status: "success", data });
    });
  });

  for (const [path, kind] of [
    ["/trash", "trash"],
    ["/restore", "untrash"],
  ] as const) {
    routes.post(path, async (c) => {
      const parsed = ApiSaveIdsRequestSchema.safeParse(await c.req.json());
      if (!parsed.success) return invalidRequest(c, parsed.error);
      return inLibrary(runtime, parsed.data.libraryId, "edit", async () => {
        await requireSaves(runtime, parsed.data.ids);
        const data = await bulkEdit({
          ids: parsed.data.ids,
          operation: { kind },
        });
        return c.json({ status: "success", data });
      });
    });
  }

  routes.post("/note", async (c) => {
    const parsed = ApiNoteRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return inLibrary(runtime, parsed.data.libraryId, "edit", async () => {
      await requireSaves(runtime, [parsed.data.id]);
      const data = await bulkEdit({
        ids: [parsed.data.id],
        operation: { kind: "notes", notes: parsed.data.note },
      });
      return c.json({ status: "success", data });
    });
  });

  routes.post("/title", async (c) => {
    const parsed = ApiTitleRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    /** A rename runs in the open Library. */
    openLibraryOnly(runtime, parsed.data.libraryId);
    await requireSaves(runtime, [parsed.data.id]);
    const data = await runtime.renameSave({
      id: parsed.data.id,
      title: parsed.data.title,
    });
    return c.json({ status: "success", data });
  });

  routes.post("/rating", async (c) => {
    const parsed = ApiRatingRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return inLibrary(runtime, parsed.data.libraryId, "edit", async () => {
      await requireSaves(runtime, parsed.data.ids);
      const data = await bulkEdit({
        ids: parsed.data.ids,
        operation: { kind: "rating", rating: parsed.data.rating },
      });
      return c.json({ status: "success", data });
    });
  });

  routes.post("/favorite", async (c) => {
    const parsed = ApiFavoriteRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) return invalidRequest(c, parsed.error);
    return inLibrary(runtime, parsed.data.libraryId, "edit", async () => {
      await requireSaves(runtime, parsed.data.ids);
      const data = await bulkEdit({
        ids: parsed.data.ids,
        operation: { kind: "favorite", favorite: parsed.data.favorite },
      });
      return c.json({ status: "success", data });
    });
  });

  routes.onError(handleApiError);
  return routes;
}
