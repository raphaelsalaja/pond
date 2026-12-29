import { createInterface } from "node:readline/promises";
import type { JsonObject, JsonValue, PondApi } from "pond-api";
import { z } from "zod";

export interface OperationOptions {
  dryRun?: boolean;
  yes?: boolean;
  /** The id of the Library to run in. Left out, the open one. */
  library?: string;
  /** Asks the person. Left out, the terminal's prompt. */
  confirm?: (message: string) => Promise<boolean>;
}

async function confirm(message: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const terminal = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await terminal.question(`${message} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    terminal.close();
  }
}

/** The kind of a bulk edit, written as a word or as `{ kind }`. */
const KindSchema = z.union([
  z.string(),
  z.object({ kind: z.string() }).transform(({ kind }) => kind),
]);
const EditSchema = z.object({
  ids: z.array(z.string()).optional(),
  operation: KindSchema.optional(),
});

/** What the person is asked before a change: the operation, a permanent delete by name, and the Library when it isn't the open one. */
export function confirmation(
  name: string,
  args: JsonObject,
  library?: string,
): string {
  const where = library ? ` in the Library ${library}` : "";
  const edit = EditSchema.safeParse(args).data;
  const kind = edit?.operation;
  if (name === "saves.bulkEdit" && kind === "purge") {
    const count = edit?.ids?.length ?? 0;
    return `Permanently delete ${count === 1 ? "1 Save" : `${count} Saves`}${where}? This can't be undone.`;
  }
  return `Apply ${name}${where}?`;
}

/** The Library's name beside its id, when Pond lists it. */
async function libraryLabel(api: PondApi, id: string): Promise<string> {
  const libraries = await api.libraries().catch(() => []);
  const name = libraries.find((library) => library.id === id)?.name;
  return name ? `"${name}" (${id})` : id;
}

/**
 * A Pond from before `--library` drops the id it doesn't know and answers for the open
 * Library. Its preview says which Library it would run in, so the mix-up is caught here.
 */
function requireLibrary(asked: string | undefined, answered: string): void {
  if (asked && asked !== answered) {
    throw new Error(
      "This Pond can't work on a Library that isn't open: it would have used the open Library. Nothing was changed. Update Pond, or leave out --library.",
    );
  }
}

export async function runOperation(
  api: PondApi,
  name: string,
  args: JsonObject,
  options: OperationOptions,
): Promise<JsonValue> {
  const catalog = await api.operations();
  const operation = catalog.find((entry) => entry.name === name);
  if (!operation) throw new Error(`Pond does not expose operation ${name}.`);
  const { library } = options;
  if (operation.access === "read") {
    /** A read needs no token; with `--library` the preview is how the Library is checked. */
    if (library) {
      const checked = await api.previewOperation(name, args, library);
      requireLibrary(library, checked.libraryId);
    }
    return api.runOperation(name, args, undefined, library);
  }
  const preview = await api.previewOperation(name, args, library);
  requireLibrary(library, preview.libraryId);
  if (options.dryRun) return { status: "preview", ...preview, arguments: args };
  if (!options.yes) {
    const message = confirmation(
      name,
      args,
      library && (await libraryLabel(api, library)),
    );
    if (!(await (options.confirm ?? confirm)(message))) {
      throw new Error(
        "Confirmation required. Use --yes for non-interactive commands.",
      );
    }
  }
  return api.runOperation(name, args, preview.token, library);
}

export function parseArguments(value: string | undefined): JsonObject {
  if (!value) return {};
  const parsed = z.record(z.string(), z.json()).safeParse(JSON.parse(value));
  if (!parsed.success) throw new Error("--args must contain a JSON object.");
  return parsed.data;
}
