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

/** The folder's nickname, or else the last part of its path. */
export function watchedFolderTitle(folder: {
  label: string | null;
  path: string;
}): string {
  return folder.label?.trim() || watchedFolderName(folder.path);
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
