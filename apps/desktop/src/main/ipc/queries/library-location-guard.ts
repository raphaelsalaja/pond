import { isAbsolute } from "node:path";
import { z } from "zod";
import { userError } from "../../../shared/user-error";
import { pondBundlePath } from "../../core/ensure-default-library";
import { ensurePondSuffix } from "./library-location-paths";
import { serializeLocationChange } from "./location-change-queue";
import type { QueryParams } from "./params";

/** The queries that change, copy or read a Library from the first window. */
export const LOCATION_CHANGES = [
  "library.createAt",
  "library.switchTo",
  "library.move",
  "library.backupTo",
  "library.restoreBackup",
  "library.rename",
  "library.mergeFrom",
] as const;

export type LocationChange = (typeof LOCATION_CHANGES)[number];

/** Answers why a folder can't be used now, as a message to show, or null. */
export type InTheWay = (
  paths: ReadonlyArray<string>,
  options?: { windows?: boolean },
) => Promise<string | null>;

/** A field that is not text reads as empty. */
const FieldsSchema = z.record(
  z.string(),
  z
    .string()
    .catch("")
    .transform((value) => value.trim()),
);

/**
 * The Library folders a location change names. Only absolute paths count: a name, such
 * as the one a rename takes, is not a folder. A destination gets `.pond` when it lacks
 * it, and a new Library gets the folder its name makes inside the one picked.
 */
export function locationPaths(
  name: LocationChange,
  raw: QueryParams | undefined,
): Array<string> {
  const fields = FieldsSchema.safeParse(raw);
  if (!fields.success) return [];
  const named = Object.values(fields.data).flatMap((path) =>
    isAbsolute(path) ? [path, ensurePondSuffix(path)] : [],
  );
  if (name !== "library.createAt") return named;
  const parent = fields.data["path"] ?? "";
  return isAbsolute(parent)
    ? [pondBundlePath(parent, fields.data["name"] ?? "")]
    : [];
}

/**
 * Runs changes of the first window's Library one at a time, each only once no folder it
 * names is in another window's hands. That is settled before any work stops or the pointer
 * moves, so the first window is never left on a Library it could not open:
 *
 * - A Library a second window shows is refused. A switch is let through, since it brings
 *   that window forward instead.
 * - A Library still closing behind a window that has gone closes first. While an import
 *   is ending there the change is refused, not kept waiting.
 */
export function guardLocationChanges(inTheWay: InTheWay) {
  return function changeLocation<T>(
    name: LocationChange,
    raw: QueryParams | undefined,
    change: () => Promise<T>,
  ): Promise<T> {
    return serializeLocationChange(async () => {
      const refusal = await inTheWay(locationPaths(name, raw), {
        windows: name !== "library.switchTo",
      });
      if (refusal) throw userError(refusal);
      return change();
    });
  };
}
