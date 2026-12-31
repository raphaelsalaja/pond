import { AsyncLocalStorage } from "node:async_hooks";
import { visitedLibrary } from "../database/guest";
import { besideLibrary } from "../db";

/** One Library's imports, exports and captures, which a change of that Library waits for or stops. */
interface Gate {
  active: Set<Promise<void>>;
  interruptible: Set<AbortController>;
  paused: boolean;
  resumed: PromiseWithResolvers<void>;
}

function createGate(): Gate {
  return {
    active: new Set(),
    interruptible: new Set(),
    paused: false,
    resumed: Promise.withResolvers<void>(),
  };
}

/** The gate of the Library the first window shows. Stopping and resuming act on this one. */
const shownGate = createGate();
/**
 * A Library a second window shows has a gate of its own, by Library id. The first window
 * changing Library neither refuses that Library's transfers nor waits for them.
 */
const besideGates = new Map<string, Gate>();

function gate(): Gate {
  const visited = visitedLibrary();
  if (!visited || !besideLibrary(visited.library.id)) return shownGate;
  const known = besideGates.get(visited.library.id);
  if (known) return known;
  const made = createGate();
  besideGates.set(visited.library.id, made);
  return made;
}

const scope = new AsyncLocalStorage<{ active: boolean }>();

export async function runLibraryTransfer<T>(
  operation: () => Promise<T>,
): Promise<T> {
  if (scope.getStore()?.active) {
    return operation();
  }
  const { active, paused } = gate();
  if (paused) {
    throw new Error("The library is changing. Try again when it opens.");
  }
  const context = { active: true };
  const result = Promise.resolve().then(() => scope.run(context, operation));
  const settled = result.then(
    () => {},
    () => {},
  );
  active.add(settled);
  try {
    return await result;
  } finally {
    context.active = false;
    active.delete(settled);
  }
}

/**
 * Runs work a Library change may cut short, such as a scan that picks up where it left off.
 * `operation` throws its signal's reason once that aborts. It starts over when the Library
 * opens again, as long as `stillWanted` holds, and otherwise rejects with that reason.
 */
export async function runInterruptibleTransfer<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  stillWanted: () => boolean,
): Promise<T> {
  const mine = gate();
  const { interruptible } = mine;
  for (;;) {
    const controller = new AbortController();
    try {
      return await runLibraryTransfer(async () => {
        interruptible.add(controller);
        try {
          return await operation(controller.signal);
        } finally {
          interruptible.delete(controller);
        }
      });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      if (mine.paused) await mine.resumed.promise;
      if (!stillWanted()) throw error;
    }
  }
}

/** Leaves out work a Library change interrupts, since nothing waits on that. */
export function libraryTransfersRunning(): boolean {
  return shownGate.active.size > shownGate.interruptible.size;
}

export async function stopLibraryTransfers(
  mode: "drain" | "interrupt" = "drain",
): Promise<void> {
  if (!shownGate.paused) shownGate.resumed = Promise.withResolvers<void>();
  shownGate.paused = true;
  if (mode === "interrupt") {
    for (const controller of shownGate.interruptible) {
      controller.abort(new Error("The Library closed before its scan ended."));
    }
  }
  await Promise.all(shownGate.active);
}

export function resumeLibraryTransfers(): void {
  shownGate.paused = false;
  shownGate.resumed.resolve();
}
