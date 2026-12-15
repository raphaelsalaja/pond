import { AsyncLocalStorage } from "node:async_hooks";

const active = new Set<Promise<void>>();
const interruptible = new Set<AbortController>();
let paused = false;
let resumed = Promise.withResolvers<void>();
const scope = new AsyncLocalStorage<{ active: boolean }>();

export async function runLibraryTransfer<T>(
  operation: () => Promise<T>,
): Promise<T> {
  if (scope.getStore()?.active) {
    return operation();
  }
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
      if (paused) await resumed.promise;
      if (!stillWanted()) throw error;
    }
  }
}

/** Leaves out work a Library change interrupts, since nothing waits on that. */
export function libraryTransfersRunning(): boolean {
  return active.size > interruptible.size;
}

export async function stopLibraryTransfers(
  mode: "drain" | "interrupt" = "drain",
): Promise<void> {
  if (!paused) resumed = Promise.withResolvers<void>();
  paused = true;
  if (mode === "interrupt") {
    for (const controller of interruptible) {
      controller.abort(new Error("The Library closed before its scan ended."));
    }
  }
  await Promise.all(active);
}

export function resumeLibraryTransfers(): void {
  paused = false;
  resumed.resolve();
}
