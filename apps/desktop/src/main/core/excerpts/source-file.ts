import { resolve, sep } from "node:path";
import { saveDir, saveFile } from "../../paths";

/** The absolute path of a file inside a Save, or null for a path that leaves the Save. */
export function sourceFilePath(id: string, asset: string): string | null {
  const root = resolve(saveDir(id));
  const path = resolve(saveFile(id, asset));
  return path.startsWith(`${root}${sep}`) ? path : null;
}
