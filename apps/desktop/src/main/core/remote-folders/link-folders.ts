import type { RemoteFolder, WatchedFolder } from "@pond/schema/db";
import type { QueryResult } from "@shared/query-contracts";
import {
  parseRemoteFolderLink,
  remoteFolderKey,
} from "@shared/remote-folder-link";
import { addRemoteFolder, removeWatchedFolder } from "../watched-folders";
import type { WatchedFolderEdit } from "../watched-folders";
import type { GoogleAuth } from "./google-auth";
import { RemoteFolderError } from "./types";
import type { RemoteFolderClient } from "./types";

/** What adding and removing folders from a link needs from the rest of the app. */
export interface LinkFoldersPort {
  auth: Pick<
    GoogleAuth,
    "available" | "signedIn" | "signIn" | "cancelSignIn" | "signOut"
  >;
  client(remote: RemoteFolder): RemoteFolderClient;
  readFolders(): Promise<ReadonlyArray<WatchedFolder>>;
  edit<Result>(
    change: (
      folders: ReadonlyArray<WatchedFolder>,
    ) => WatchedFolderEdit<Result>,
  ): Promise<Result>;
  /** Forgets the files Pond gave up on in an album or folder, named as its checkpoints name it. */
  forgetGivenUp(key: string): Promise<void>;
  /** Starts the watching over, so folders are read now rather than at their next turn. */
  restart(): Promise<void>;
  warn(message: string, cause: unknown): void;
}

/** Watched folders are kept for the whole app, not per Library, so this sees every Drive folder there is. */
function usesDrive(folders: ReadonlyArray<WatchedFolder>): boolean {
  return folders.some((folder) => folder.remote?.kind === "google-drive");
}

/** Adds an album or folder from its link, signs in to Google for it, and removes it again. */
export function createLinkFolders(port: LinkFoldersPort) {
  /** Goes up each time the person closes the dialog, so an add still running adds nothing. */
  let cancels = 0;

  return {
    async add(link: string): Promise<QueryResult<"autoImport.addLink">> {
      const started = cancels;
      const parsed = parseRemoteFolderLink(link);
      if (!parsed) return { ok: false, reason: "invalid" };
      const folders = await port.readFolders();
      if (addRemoteFolder(folders, parsed, null).folders === folders) {
        return { ok: false, reason: "watched" };
      }
      if (parsed.target.kind === "google-drive") {
        if (!port.auth.available()) return { ok: false, reason: "unavailable" };
        if (!(await port.auth.signedIn())) {
          const signedIn = await port.auth.signIn();
          if (!signedIn.ok) return { ok: false, reason: "sign-in" };
        }
      }
      /** Read once before adding, so a link that can't be read is refused with the reason. */
      let name: string | null;
      try {
        const client = port.client({ ...parsed.target, name: null });
        name = (await client.describe()).name;
      } catch (error) {
        return {
          ok: false,
          reason:
            error instanceof RemoteFolderError ? error.problem : "unreachable",
        };
      }
      if (started !== cancels) return { ok: false, reason: "cancelled" };
      /** Adding it again is the way to ask for the files Pond gave up on. */
      await port
        .forgetGivenUp(remoteFolderKey(parsed.target))
        .catch((cause: unknown) =>
          port.warn("[pond auto-import] skipped files not forgotten", cause),
        );
      const added = await port.edit((current) =>
        addRemoteFolder(current, parsed, name),
      );
      return added.ok ? added : { ok: false, reason: added.reason };
    },

    /** The person closed the dialog: nothing it was adding is added, even if Google answers later. */
    cancelAdd(): void {
      cancels += 1;
      port.auth.cancelSignIn();
    },

    async signIn(): Promise<QueryResult<"autoImport.signIn">> {
      const signedIn = await port.auth.signIn();
      if (!signedIn.ok) {
        return {
          ok: false,
          reason: signedIn.reason === "unavailable" ? "unavailable" : "sign-in",
        };
      }
      await port.restart();
      return { ok: true };
    },

    async remove(id: string): Promise<QueryResult<"autoImport.remove">> {
      /** Whether this removal took the last Drive folder, read in the same edit that removes it. */
      const removed = await port.edit((folders) => {
        const next = removeWatchedFolder(folders, id);
        return {
          folders: next.folders,
          result: {
            found: next.result,
            lastDrive: usesDrive(folders) && !usesDrive(next.folders),
          },
        };
      });
      if (!removed.found) return { ok: false, reason: "missing" };
      /** With no Drive folder left, the Google sign-in has nothing to do. The folder is gone either way. */
      if (removed.lastDrive) {
        await port.auth
          .signOut()
          .catch((cause: unknown) =>
            port.warn("[pond auto-import] Google sign-out failed", cause),
          );
      }
      return { ok: true };
    },
  };
}
