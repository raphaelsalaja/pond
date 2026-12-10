import { readFile, rm, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { UpdateOutcome } from "../shared/update-notice";

const StagedUpdateSchema = z.object({
  version: z.string().min(1),
  previous: z.string().min(1),
  /** Set when the person chose Restart to Update, so coming back on the old build is a failure. */
  restart: z.boolean(),
});

type StagedUpdate = z.infer<typeof StagedUpdateSchema>;

/** Updates also install when Pond quits, so only an explicit restart that came back unchanged counts as failed. */
export function settleStagedUpdate(
  staged: StagedUpdate | null,
  currentVersion: string,
): UpdateOutcome | null {
  if (!staged) return null;
  if (currentVersion === staged.version) {
    return {
      result: "installed",
      version: staged.version,
      previous: staged.previous,
    };
  }
  if (currentVersion === staged.previous && staged.restart) {
    return {
      result: "failed",
      version: staged.version,
      previous: staged.previous,
    };
  }
  return null;
}

async function readStaged(file: string): Promise<StagedUpdate | null> {
  try {
    const parsed = StagedUpdateSchema.safeParse(
      JSON.parse(await readFile(file, "utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function createUpdateOutcomeStore(file: string) {
  return {
    async recordDownloaded(version: string, previous: string): Promise<void> {
      const staged: StagedUpdate = { version, previous, restart: false };
      await writeFile(file, JSON.stringify(staged), "utf8");
    },
    async recordRestart(): Promise<void> {
      const staged = await readStaged(file);
      if (!staged) return;
      await writeFile(
        file,
        JSON.stringify({ ...staged, restart: true } satisfies StagedUpdate),
        "utf8",
      );
    },
    /** Reads and forgets the record, so each update is announced once. */
    async take(currentVersion: string): Promise<UpdateOutcome | null> {
      const staged = await readStaged(file);
      await rm(file, { force: true });
      return settleStagedUpdate(staged, currentVersion);
    },
  };
}
