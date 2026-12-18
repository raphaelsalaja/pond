interface ModuleLinks {
  importedIds: ReadonlyArray<string>;
  dynamicallyImportedIds: ReadonlyArray<string>;
}

interface ChunkingContext {
  getModuleInfo(id: string): ModuleLinks | null;
}

interface StartChunkOptions {
  /** The module the window or process starts from. */
  start: string;
  /** Dynamic imports that every launch makes anyway, such as the routes it opens on. */
  alsoAtStart?: RegExp;
  /** The other entries. */
  others: ReadonlyArray<string>;
}

function reach(
  entry: string,
  context: ChunkingContext,
  follows: (id: string) => boolean,
): Set<string> {
  const reached = new Set([entry]);
  for (const id of reached) {
    const links = context.getModuleInfo(id);
    for (const next of links?.importedIds ?? []) reached.add(next);
    for (const next of links?.dynamicallyImportedIds ?? []) {
      if (follows(next)) reached.add(next);
    }
  }
  return reached;
}

/** Everything that can start loading on its own: these entries, and each dynamic import reachable from them. */
function loadingPoints(
  entries: ReadonlyArray<string>,
  context: ChunkingContext,
): Set<string> {
  const points = new Set(entries);
  for (const point of points) {
    for (const id of reach(point, context, () => false)) {
      const links = context.getModuleInfo(id);
      for (const next of links?.dynamicallyImportedIds ?? []) points.add(next);
    }
  }
  return points;
}

/**
 * Names the chunks that hold the modules Pond always loads at launch. Split up, they are a few hundred small files, and
 * opening each one costs more than running it.
 *
 * Another entry that needs one module of a chunk loads the whole chunk. So modules share one only when exactly the same
 * entries and dynamic imports elsewhere load them. Grouped more loosely, the MCP server, which runs without Electron,
 * loads modules that need it and fails to start.
 */
export function startChunks(
  name: string,
  { start, alsoAtStart, others }: StartChunkOptions,
) {
  let chunks: ReadonlyMap<string, string> | null = null;

  function nameChunks(context: ChunkingContext): Map<string, string> {
    const loadedBy = new Map<string, Array<string>>();
    for (const point of loadingPoints(others, context)) {
      for (const id of reach(point, context, () => false)) {
        loadedBy.set(id, [...(loadedBy.get(id) ?? []), point]);
      }
    }
    const launched = reach(
      start,
      context,
      (id) => alsoAtStart?.test(id) ?? false,
    );
    const groups = new Map<string, number>();
    const named = new Map<string, string>();
    for (const id of launched) {
      const elsewhere = loadedBy.get(id);
      if (!elsewhere) {
        named.set(id, name);
        continue;
      }
      const key = elsewhere.join("\n");
      const group = groups.get(key) ?? groups.size;
      groups.set(key, group);
      named.set(id, `${name}-shared-${group}`);
    }
    return named;
  }

  return (id: string, context: ChunkingContext): string | null => {
    chunks ??= nameChunks(context);
    return chunks.get(id) ?? null;
  };
}
