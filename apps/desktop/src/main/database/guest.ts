import { AsyncLocalStorage } from "node:async_hooks";
import type { SyncAction } from "@pond/schema/db";
import type { PondPaths } from "../paths";
import type { Db } from "./client";

export const guestLibrary = new AsyncLocalStorage<{
  paths: PondPaths;
  db: Db;
  library: { id: string; name: string };
  /** Set while this process edits the Library: true once another process has taken it, so a write must not commit. */
  lost?: () => boolean;
  /** Told of each change made to this Library. The open Library's window and listeners never are. */
  onSyncAction?: (action: SyncAction) => void;
}>();
