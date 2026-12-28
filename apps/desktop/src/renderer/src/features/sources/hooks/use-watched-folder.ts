import { messages } from "@shared/i18n";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { z } from "zod";
import { useWatchedFolderRevision } from "@/features/sources/state/watched-folder-flow";

const t = messages("sources");

const WatchedFolderSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().catch(false),
  path: z.string().min(1),
  mode: z.enum(["copy", "move"]).catch("copy"),
  label: z.string().nullable().catch(null),
  /** Set on a folder added from a link, whose `path` is that link. */
  remote: z
    .object({
      kind: z.enum(["icloud-album", "google-drive"]),
      name: z.string().nullable().catch(null),
    })
    .optional()
    .catch(undefined),
  checkedAt: z.number().optional().catch(undefined),
  problem: z
    .enum([
      "not-public",
      "not-found",
      "signed-out",
      "unreachable",
      "unreadable",
    ])
    .optional()
    .catch(undefined),
  history: z
    .array(
      z.object({
        at: z.number(),
        name: z.string(),
        mode: z.enum(["copy", "move"]),
        ok: z.boolean(),
        id: z.string().optional(),
      }),
    )
    .catch([]),
});

const WatchedFoldersSchema = z
  .object({
    folders: z.array(z.unknown()).catch([]),
  })
  .catch({ folders: [] })
  .transform(({ folders }) =>
    folders.flatMap((item) => {
      const folder = WatchedFolderSchema.safeParse(item);
      return folder.success ? [folder.data] : [];
    }),
  );

export type WatchedFolderStatus = z.infer<typeof WatchedFolderSchema>;

export function watchedFolderName(path: string): string {
  const name = path
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .pop();
  return name || t("folderNameFallback");
}

type RemoteKind = "icloud-album" | "google-drive";

/** The service a folder from a link is read from, as the interface names it. */
export function remoteFolderService(kind: RemoteKind): string {
  return kind === "icloud-album" ? t("icloudLabel") : t("googleDriveLabel");
}

/** The folder's nickname, or else its album's or Drive folder's name, or the last part of its path. */
export function watchedFolderTitle(folder: {
  label: string | null;
  path: string;
  remote?: { kind: RemoteKind; name: string | null } | undefined;
}): string {
  const label = folder.label?.trim();
  if (label) return label;
  if (!folder.remote) return watchedFolderName(folder.path);
  return (
    folder.remote.name?.trim() ||
    (folder.remote.kind === "icloud-album"
      ? t("albumNameFallback")
      : t("folderNameFallback"))
  );
}

/** What stopped an album or folder from being read, in words. */
export function remoteFolderProblemMessage(
  kind: RemoteKind,
  problem: NonNullable<WatchedFolderStatus["problem"]>,
): string {
  const service = remoteFolderService(kind);
  switch (problem) {
    case "not-public":
      return kind === "icloud-album"
        ? t("folderLinkAlbumClosedMessage")
        : t("folderLinkDriveClosedMessage");
    case "not-found":
      return t("folderLinkNotFoundMessage");
    case "signed-out":
      return t("folderSignedOutMessage");
    case "unreachable":
      return t("folderLinkUnreachableMessage", { service });
    case "unreadable":
      return t("folderLinkUnreadableMessage", { service });
  }
}

/** Every watched folder, in the order they were added. */
export function useWatchedFolders() {
  const revision = useWatchedFolderRevision();
  const query = useQuery({
    queryKey: ["watched-folder"],
    queryFn: async () =>
      WatchedFoldersSchema.parse(
        await window.pond.query("autoImport.status", {}),
      ),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const { refetch } = query;
  useEffect(() => {
    if (revision === 0) {
      return;
    }
    void refetch();
  }, [refetch, revision]);

  return query;
}
