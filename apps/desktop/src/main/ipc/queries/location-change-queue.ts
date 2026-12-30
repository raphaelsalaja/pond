import { outsideLibrary } from "../../database/guest";

let locationChange: Promise<void> = Promise.resolve();

/**
 * Runs one change of the open Library at a time: a switch, a move, a rename. Each runs
 * outside the Library that asked for it, since it closes that one and opens another, and
 * the work it starts belongs to the Library it opens.
 */
export async function serializeLocationChange<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const next = locationChange.then(() => outsideLibrary(operation));
  locationChange = next.then(
    () => {},
    () => {},
  );
  return next;
}

export function waitForLibraryLocationChanges(): Promise<void> {
  return locationChange;
}
