import { AsyncLocalStorage } from "node:async_hooks";
import type { PondPaths } from "../paths";
import type { Db } from "./client";

export const guestLibrary = new AsyncLocalStorage<{
  paths: PondPaths;
  db: Db;
  library: { id: string; name: string };
}>();
