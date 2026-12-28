export type { Db } from "./database/client";
export {
  closeDb,
  getDb,
  getGlobalDb,
  openLibraryIndex,
  setLibraryHost,
} from "./database/lifecycle";
export { initializePondSchema } from "./database/pond-schema";
