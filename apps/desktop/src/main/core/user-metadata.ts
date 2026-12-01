import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeBundleJson } from "../lib/library-config";
import { USER_TITLE_FILE } from "../lib/library-format";
import { saveDir } from "../paths";

function preserveUserTitle(id: string): void {
  writeBundleJson(join(saveDir(id), USER_TITLE_FILE), { locked: true });
}
export function hasUserTitle(id: string): boolean {
  return existsSync(join(saveDir(id), USER_TITLE_FILE));
}

export function setUserTitleLock(id: string, locked: boolean): void {
  if (locked) preserveUserTitle(id);
  else rmSync(join(saveDir(id), USER_TITLE_FILE), { force: true });
}
