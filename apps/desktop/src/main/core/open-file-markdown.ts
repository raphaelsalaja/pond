import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { saves } from "@pond/schema/db";
import { and, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { createManualSave } from "./manual-import";
import {
  markdownDuplicateCandidates,
  pickNewestMarkdownDuplicate,
} from "./open-file-routing";

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolveHash, reject) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolveHash);
  });
  return hash.digest("hex");
}

async function findMarkdownDuplicate(hash: string) {
  const db = await getDb();
  const rows = db
    .select({
      id: saves.id,
      files: saves.files,
      createdAt: saves.createdAt,
      ingestCompletedAt: saves.ingestCompletedAt,
      savedAt: saves.savedAt,
    })
    .from(saves)
    .where(
      and(isNull(saves.deletedAt), sql`instr(${saves.files}, ${hash}) > 0`),
    )
    .all();
  /** Saves have no updatedAt column, so the closest persisted write time supplies the duplicate recency ordering. */
  const candidates = rows.map((row) => ({
    id: row.id,
    files: row.files,
    createdAt: row.createdAt.getTime(),
    updatedAt: (
      row.ingestCompletedAt ??
      row.savedAt ??
      row.createdAt
    ).getTime(),
  }));
  return pickNewestMarkdownDuplicate(
    markdownDuplicateCandidates(candidates, hash),
  );
}

export async function openMarkdownFile(path: string): Promise<{
  id: string;
  duplicate: boolean;
}> {
  const hash = await sha256File(path);
  const duplicate = await findMarkdownDuplicate(hash);
  if (duplicate) return { id: duplicate.id, duplicate: true };
  const imported = await createManualSave({
    filePaths: [path],
    importedFrom: "files",
  });
  if (!imported.ok) throw new Error(imported.error);
  return { id: imported.id, duplicate: false };
}
