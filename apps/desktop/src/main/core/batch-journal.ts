import { constants } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Transaction } from "@pond/schema/tx";
import { z } from "zod";
import { ENRICHMENT_FILE } from "../lib/library-format";
import { renameWithRetry } from "../lib/rename-retry";
import { saveDirIn, trashSaveDirIn } from "../paths";
import { patchTouchesEnrichment } from "./enrichment-fields";
import { isTagModel } from "./tags-bundle";

const SnapshotSchema = z.object({
  path: z.string(),
  kind: z.enum(["file", "directory"]),
  existed: z.boolean(),
});
const JournalSchema = z.object({
  batchId: z.string(),
  snapshots: z.array(SnapshotSchema),
});
type Journal = z.infer<typeof JournalSchema>;
interface SnapshotTarget {
  path: string;
  kind: "file" | "directory";
}

function inside(root: string, path: string): string {
  const rel = relative(resolve(root), resolve(path));
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new Error("A transaction path is outside the library.");
  }
  return rel;
}
async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

/** Enough to keep the disk busy. Node runs four file operations at once, so more only wait in line. */
const AT_ONCE = 8;

/**
 * Runs `work` on several items at once. After a failure it starts nothing new, and it rejects only when everything
 * already running has stopped, so restoring the files never races a write.
 */
async function together<T>(
  items: ReadonlyArray<T>,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const failures: Array<unknown> = [];
  let next = 0;
  async function take(): Promise<void> {
    while (next < items.length && failures.length === 0) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) continue;
      try {
        await work(item, index);
      } catch (error) {
        failures.push(error);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, take),
  );
  if (failures.length > 0) throw failures[0];
}

/** `checked` holds the folders this batch already looked at, since thousands of Saves share the ones above them. */
async function rejectSymlinks(
  root: string,
  path: string,
  checked = new Map<string, Promise<boolean>>(),
): Promise<void> {
  const rel = inside(root, path);
  let current = resolve(root);
  for (const part of rel.split(sep)) {
    current = join(current, part);
    const look = checked.get(current) ?? isPlain(current);
    checked.set(current, look);
    if (!(await look)) return;
  }
}

/** Whether something is there. A symbolic link throws. */
async function isPlain(path: string): Promise<boolean> {
  if (!(await exists(path))) return false;
  if ((await lstat(path)).isSymbolicLink()) {
    throw new Error("Transaction paths cannot contain symbolic links.");
  }
  return true;
}
function targetsFor(
  root: string,
  transactions: ReadonlyArray<Transaction>,
): Array<SnapshotTarget> {
  const targets = new Map<string, SnapshotTarget>();
  const add = (path: string, kind: SnapshotTarget["kind"]) => {
    inside(root, path);
    targets.set(path, { path, kind });
  };
  for (const tx of transactions) {
    if (tx.model === "folder" || tx.model === "saved_view") {
      add(join(root, "organization.json"), "file");
    }
    if (isTagModel(tx.model)) {
      add(join(root, "tags.json"), "file");
    }
    if (tx.model !== "save" && tx.model !== "save_folder") {
      continue;
    }
    if (
      !tx.id ||
      tx.id.includes("/") ||
      tx.id.includes("\\") ||
      tx.id === "." ||
      tx.id === ".."
    ) {
      throw new Error("Invalid Save ID.");
    }
    const directory = saveDirIn(root, tx.id);
    if (tx.kind === "delete" || tx.kind === "purge") {
      add(directory, "directory");
      add(trashSaveDirIn(root, tx.id), "directory");
    } else {
      add(join(directory, "info.json"), "file");
      add(join(directory, "source.json"), "file");
      if (
        tx.model === "save" &&
        tx.kind === "update" &&
        patchTouchesEnrichment(tx.patch)
      ) {
        add(join(directory, ENRICHMENT_FILE), "file");
      }
      if ("titleLock" in tx && tx.titleLock) {
        add(join(directory, "user-title.json"), "file");
      }
      if ("files" in tx) {
        for (const file of tx.files ?? []) {
          const path = join(directory, file.filename);
          inside(directory, path);
          add(path, "file");
        }
      }
      if ("fileMoves" in tx) {
        for (const file of tx.fileMoves ?? []) {
          const path = join(directory, file.filename);
          inside(directory, path);
          add(path, "file");
        }
      }
      if ("fileRenames" in tx) {
        for (const file of tx.fileRenames ?? []) {
          const source = join(directory, file.from);
          const destination = join(directory, file.to);
          inside(directory, source);
          inside(directory, destination);
          add(source, "file");
          add(destination, "file");
        }
      }
    }
  }
  const all = [...targets.values()];
  return outsideOf(
    all,
    new Set(
      all.flatMap(({ kind, path }) => (kind === "directory" ? [path] : [])),
    ),
  );
}

/** The targets that aren't inside one of these directories, which are backed up whole. */
function outsideOf(
  targets: ReadonlyArray<SnapshotTarget>,
  directories: ReadonlySet<string>,
): Array<SnapshotTarget> {
  if (directories.size === 0) return [...targets];
  return targets.filter(({ path }) => {
    let parent = dirname(path);
    while (parent !== dirname(parent)) {
      if (directories.has(parent)) return false;
      parent = dirname(parent);
    }
    return true;
  });
}
async function restoreJournal(
  root: string,
  directory: string,
  journal: Journal,
): Promise<void> {
  for (const [index, snapshot] of journal.snapshots.entries()) {
    const destination = join(root, snapshot.path);
    inside(root, destination);
    await rejectSymlinks(root, destination);
    if (!snapshot.existed) {
      await rm(destination, { recursive: true, force: true });
      continue;
    }
    const backup = join(directory, "before", String(index));
    if (snapshot.kind === "directory") {
      await rm(destination, { recursive: true, force: true });
      await cp(backup, destination, {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
      });
    } else {
      await mkdir(dirname(destination), { recursive: true });
      const temporary = `${destination}.pond-restore`;
      await copyFile(backup, temporary);
      await renameWithRetry(temporary, destination);
    }
  }
}

export async function prepareBatchJournal(
  root: string,
  batchId: string,
  transactions: ReadonlyArray<Transaction>,
) {
  const directory = join(root, ".transactions", batchId);
  inside(join(root, ".transactions"), directory);
  const itemDirectories = new Set(
    transactions.flatMap((tx) =>
      tx.model === "save" || tx.model === "save_folder"
        ? [saveDirIn(root, tx.id)]
        : [],
    ),
  );
  const missing = new Set<string>();
  await together([...itemDirectories], async (path) => {
    if (!(await exists(path))) missing.add(path);
  });
  const targets = [
    ...outsideOf(targetsFor(root, transactions), missing).filter(
      ({ path }) => !missing.has(path),
    ),
    ...[...missing].map((path): SnapshotTarget => ({
      path,
      kind: "directory",
    })),
  ];
  await rejectSymlinks(root, directory);
  const checked = new Map<string, Promise<boolean>>();
  await mkdir(join(directory, "before"), { recursive: true });
  try {
    /** By position, since each backup is named after its place in the journal. */
    const existed = targets.map(() => false);
    await together(targets, async (target, index) => {
      await rejectSymlinks(root, target.path, checked);
      if (!(await exists(target.path))) return;
      existed[index] = true;
      const backup = join(directory, "before", String(index));
      if (target.kind === "directory") {
        await cp(target.path, backup, {
          recursive: true,
          mode: constants.COPYFILE_FICLONE,
        });
      } else {
        await copyFile(target.path, backup, constants.COPYFILE_FICLONE);
      }
    });
    const snapshots = targets.map((target, index) => ({
      path: inside(root, target.path),
      kind: target.kind,
      existed: existed[index] ?? false,
    }));
    const journal: Journal = { batchId, snapshots };
    const manifest = join(directory, "journal.json");
    await writeFile(`${manifest}.tmp`, JSON.stringify(journal), {
      flush: true,
    });
    await renameWithRetry(`${manifest}.tmp`, manifest);
    return {
      async discard(): Promise<void> {
        await together(targets, (_, index) =>
          rm(join(directory, "before", String(index)), {
            recursive: true,
            force: true,
          }),
        );
        await rm(directory, { recursive: true, force: true });
      },
      async rollback(): Promise<void> {
        await restoreJournal(root, directory, journal);
        await rm(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function recoverBatchJournal(
  root: string,
  committed: (batchId: string) => boolean,
): Promise<void> {
  const parent = join(root, ".transactions");
  if (!(await exists(parent))) return;
  await rejectSymlinks(root, parent);
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      throw new Error("Invalid transaction journal entry.");
    }
    const directory = join(parent, entry.name);
    const manifest = join(directory, "journal.json");
    if (await exists(manifest)) {
      const journal = JournalSchema.parse(
        JSON.parse(await readFile(manifest, "utf8")),
      );
      if (journal.batchId !== entry.name) {
        throw new Error("Transaction journal ID does not match its directory.");
      }
      if (!committed(journal.batchId)) {
        await restoreJournal(root, directory, journal);
      }
    }
    await rm(directory, { recursive: true, force: true });
  }
}

export class BatchRecoveryError extends AggregateError {
  constructor(errors: ReadonlyArray<Error>) {
    super(
      errors,
      "The operation failed and recovery could not finish. The recovery journal was retained; reopen the library to retry recovery.",
    );
  }
}

/** Moving files can depend on an earlier step for another Save, so only changes that stay inside one Save run together. */
function staysInside(tx: Transaction): boolean {
  if (tx.model !== "save") return true;
  if (tx.kind === "create") return false;
  return !("fileMoves" in tx && tx.fileMoves?.length);
}

/** Writes each change to disk. Changes to one Save keep their order. */
async function applyInOrder(
  transactions: ReadonlyArray<Transaction>,
  applyDisk: (transaction: Transaction) => Promise<void>,
): Promise<void> {
  let bySave = new Map<string, Array<Transaction>>();
  const flush = async () => {
    const groups = [...bySave.values()];
    bySave = new Map();
    await together(groups, async (group) => {
      for (const tx of group) await applyDisk(tx);
    });
  };
  for (const tx of transactions) {
    if (staysInside(tx)) {
      bySave.set(tx.id, [...(bySave.get(tx.id) ?? []), tx]);
      continue;
    }
    await flush();
    await applyDisk(tx);
  }
  await flush();
}

export async function runRecoverableBatch<T>(input: {
  root: string;
  batchId: string;
  transactions: ReadonlyArray<Transaction>;
  applyDisk(transaction: Transaction): Promise<void>;
  commitIndex(): T;
  onCleanupError(error: Error): void;
  afterCleanup?(): void;
}): Promise<T> {
  const journal = await prepareBatchJournal(
    input.root,
    input.batchId,
    input.transactions,
  );
  let result: T;
  try {
    await applyInOrder(input.transactions, (transaction) =>
      input.applyDisk(transaction),
    );
    result = input.commitIndex();
  } catch (error) {
    try {
      await journal.rollback();
    } catch (rollbackError) {
      throw new BatchRecoveryError([
        error instanceof Error ? error : new Error("Transaction failed."),
        rollbackError instanceof Error
          ? rollbackError
          : new Error("Recovery failed."),
      ]);
    }
    throw error;
  }
  try {
    await journal.discard();
    input.afterCleanup?.();
  } catch (error) {
    input.onCleanupError(
      error instanceof Error
        ? error
        : new Error("Could not clean up the committed transaction journal."),
    );
  }
  return result;
}
