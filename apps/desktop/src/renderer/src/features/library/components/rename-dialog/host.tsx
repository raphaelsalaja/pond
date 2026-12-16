import { useSelector } from "@tanstack/react-store";
import { Suspense, useEffect, useState } from "react";
import {
  closeRenameDialog,
  renameDialogStore,
} from "@/features/library/state/rename-dialog";
import { DialogLoadError } from "@/shared/components/dialog-load-error";
import {
  lazyWithPreload,
  preloadWhenIdle,
} from "@/shared/lib/lazy-with-preload";

const RenameDialog = lazyWithPreload<{
  ids: ReadonlyArray<string>;
  open: boolean;
}>(() =>
  import(".")
    .then((module) => module.RenameDialog)
    .catch(() => ({ open }: { open: boolean }) => (
      <DialogLoadError
        open={open}
        title="Couldn't Open Rename"
        onClose={closeRenameDialog}
      />
    )),
);

export function RenameDialogHost() {
  const state = useSelector(renameDialogStore, (value) => value);
  const [last, setLast] = useState(state);
  if (state && state !== last) setLast(state);
  useEffect(() => preloadWhenIdle(RenameDialog.preload), []);
  return last ? (
    <Suspense fallback={null}>
      <RenameDialog key={last.id} ids={last.ids} open={state !== null} />
    </Suspense>
  ) : null;
}
