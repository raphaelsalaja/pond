import { saves } from "@pond/schema/db";
import { enqueueRequestSchema } from "@pond/schema/ingest";
import { eq } from "drizzle-orm";
import log from "electron-log/main.js";
import type { Context } from "hono";
import type { z } from "zod";
import { addSavesToFolder } from "../core/folders";
import { inShownLibrary } from "../core/open-library";
import { UnsupportedError } from "../core/pipeline/extractors/errors";
import { setSaveTags } from "../core/tags";
import { getDb } from "../db";
import type { Db } from "../db";
import { enqueue } from "../ops";
import type { EnqueueOptions } from "../ops";
import { apiError, invalidRequest } from "./errors";

export interface EnqueueDependencies {
  getDb(): Promise<Db>;
  enqueue(
    url: string,
    options: EnqueueOptions,
  ): Promise<{ id: string; created: boolean }>;
  setSaveTags(id: string, tags: Array<string>): Promise<void>;
  addSavesToFolder(folderId: string, ids: Array<string>): Promise<void>;
}

const defaultDependencies: EnqueueDependencies = {
  getDb,
  enqueue: (url, options) => enqueue(url, options),
  setSaveTags: async (id, tags) => {
    await setSaveTags(id, tags);
  },
  addSavesToFolder: async (folderId, ids) => {
    await addSavesToFolder(folderId, ids);
  },
};

export function createEnqueueHandler(
  deps: EnqueueDependencies = defaultDependencies,
) {
  return async (c: Context) => {
    const parsed = enqueueRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      log.warn("[pond http] enqueue validation failed", parsed.error.flatten());
      return invalidRequest(c, parsed.error);
    }

    /** This route saves into the Library this process shows. */
    return inShownLibrary(() => saveInto(c, parsed.data, deps));
  };
}

async function saveInto(
  c: Context,
  request: z.infer<typeof enqueueRequestSchema>,
  deps: EnqueueDependencies,
): Promise<Response> {
  try {
    const cookies = request.cookies;
    const options: EnqueueOptions = {};
    if (request.trigger) options.trigger = request.trigger;
    if (cookies && cookies.length > 0) options.cookies = cookies;
    const result = await deps.enqueue(request.url, options);
    if (request.tags?.length) {
      const [row] = await (
        await deps.getDb()
      )
        .select({ tags: saves.tags })
        .from(saves)
        .where(eq(saves.id, result.id))
        .limit(1);
      await deps.setSaveTags(result.id, [
        ...(row?.tags ?? []),
        ...request.tags,
      ]);
    }
    if (request.folderId) {
      await deps.addSavesToFolder(request.folderId, [result.id]);
    }
    const [row] = await (
      await deps.getDb()
    )
      .select({ status: saves.status })
      .from(saves)
      .where(eq(saves.id, result.id))
      .limit(1);
    return c.json({
      status: "success",
      data: { ...result, status: row?.status ?? "ingesting" },
    });
  } catch (error) {
    if (error instanceof UnsupportedError) {
      return apiError(
        c,
        "unsupported_url",
        "Pond can't save from this link yet.",
      );
    }
    throw error;
  }
}
