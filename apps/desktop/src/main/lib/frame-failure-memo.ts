import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

/**
 * Videos ffmpeg could not sample, remembered across launches so enrichment
 * stops paying probe and extract cost for the same broken file every time.
 * A file is identified by its path, size, and modification time, so a
 * replaced or repaired file is sampled again.
 */
export interface FrameFailureMemo {
  isKnownFailure(path: string): Promise<boolean>;
  recordFailure(path: string): Promise<void>;
}

const StoredFailures = z.object({ files: z.array(z.string()) });

const DEFAULT_LIMIT = 2000;

async function fileIdentity(path: string): Promise<string | null> {
  try {
    const info = await stat(path);
    return `${path}\0${info.size}\0${Math.trunc(info.mtimeMs)}`;
  } catch {
    return null;
  }
}

export function createFrameFailureMemo(
  file: string,
  limit = DEFAULT_LIMIT,
): FrameFailureMemo {
  let loaded: Promise<Set<string>> | null = null;
  let writes: Promise<void> = Promise.resolve();

  const read = async () => {
    try {
      const parsed = StoredFailures.safeParse(
        JSON.parse(await readFile(file, "utf8")),
      );
      return new Set(parsed.success ? parsed.data.files : []);
    } catch {
      return new Set<string>();
    }
  };
  const load = () => {
    loaded ??= read();
    return loaded;
  };

  const persist = (files: Set<string>) => {
    const body = JSON.stringify({ files: [...files] });
    writes = writes
      .then(async () => {
        await mkdir(dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, body);
        await rename(temp, file);
      })
      .catch(() => {
        /* The memo only saves work; a failed write costs one more attempt. */
      });
    return writes;
  };

  return {
    async isKnownFailure(path) {
      const identity = await fileIdentity(path);
      if (!identity) return false;
      return (await load()).has(identity);
    },
    async recordFailure(path) {
      const identity = await fileIdentity(path);
      if (!identity) return;
      const files = await load();
      files.delete(identity);
      files.add(identity);
      for (const oldest of files) {
        if (files.size <= limit) break;
        files.delete(oldest);
      }
      await persist(files);
    },
  };
}
