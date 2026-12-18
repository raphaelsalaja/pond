import { readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const MCP_DEVICE = "Pond MCP";
export const REQUESTS_DIR = "requests";
export const REQUEST_FILE = "request.json";

const RequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("link"),
    url: z.string().url(),
    createdAt: z.string(),
    deviceName: z.string().optional(),
  }),
  z.object({
    kind: z.literal("files"),
    /** Names inside the request folder, in the order the Save shows them. */
    files: z.array(z.string().min(1)).min(1),
    createdAt: z.string(),
    deviceName: z.string().optional(),
  }),
]);

export type SaveRequest = z.infer<typeof RequestSchema>;

/** A file name the request may use: no folders, nothing hidden. */
export function isPlainName(name: string): boolean {
  return !name.startsWith(".") && !/[/\\\0]/.test(name) && name !== "..";
}

export async function readRequest(
  folder: string,
): Promise<SaveRequest | "pending" | "invalid"> {
  let text: string;
  try {
    if (
      !(await lstat(folder)).isDirectory() ||
      !(await lstat(join(folder, REQUEST_FILE))).isFile()
    )
      return "pending";
    text = await readFile(join(folder, REQUEST_FILE), "utf8");
  } catch {
    /** The files can arrive before `request.json`, which the phone writes last. */
    return "pending";
  }
  try {
    const parsed = RequestSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return "invalid";
    if (parsed.data.kind === "files" && !parsed.data.files.every(isPlainName)) {
      return "invalid";
    }
    return parsed.data;
  } catch {
    return "invalid";
  }
}
