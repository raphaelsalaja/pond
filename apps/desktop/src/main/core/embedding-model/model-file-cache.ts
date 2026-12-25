import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { EMBEDDING_MODEL_FILES } from "./files";

/**
 * Hands transformers.js the model files Pond already downloaded. Its own file cache starts reading
 * a file as soon as it finds it, which holds all of the weights in memory although ONNX Runtime
 * only needs their path.
 */
export function modelFileCache(modelDir: string) {
  return {
    async match(request: string): Promise<Response | string | undefined> {
      const known = EMBEDDING_MODEL_FILES.find(({ file }) =>
        request.endsWith(`/${file}`),
      );
      if (!known) return undefined;
      const path = join(modelDir, known.file);
      return known.file.endsWith(".json")
        ? new Response(await readFile(path))
        : path;
    },
    /** Pond downloads the files itself, before the model opens. */
    put: () => Promise.resolve(),
  };
}
