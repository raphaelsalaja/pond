export type { Db } from "./database/client";
export {
  besideLibrary,
  besideLibraryRoots,
  closeDb,
  getDb,
  getGlobalDb,
  openLibrary,
  openLibraryIndex,
  setLibraryHost,
  shownLibrary,
  setWriteScope,
} from "./database/lifecycle";
export { initializePondSchema } from "./database/pond-schema";
