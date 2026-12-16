import { afterEach, expect, it } from "vitest";
import {
  libraryTransfersRunning,
  resumeLibraryTransfers,
  runInterruptibleTransfer,
  runLibraryTransfer,
  stopLibraryTransfers,
} from "./library-transfers";

function noop(): void {}

afterEach(() => resumeLibraryTransfers());
it("drains an active transfer and blocks new transfers while the library changes", async () => {
  let release: () => void = noop;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let finished = false;
  const transfer = runLibraryTransfer(async () => {
    await pending;
    finished = true;
  });
  const stopped = stopLibraryTransfers();
  expect(finished).toBe(false);
  await expect(runLibraryTransfer(async () => {})).rejects.toThrow(
    "library is changing",
  );
  release();
  await stopped;
  await transfer;
  expect(finished).toBe(true);
  resumeLibraryTransfers();
  await expect(runLibraryTransfer(async () => 1)).resolves.toBe(1);
});
it("allows an admitted transfer to finish its nested export while draining", async () => {
  let release: () => void = noop;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const transfer = runLibraryTransfer(async () => {
    await pending;
    return runLibraryTransfer(async () => "complete");
  });
  const stopped = stopLibraryTransfers();
  release();
  await expect(transfer).resolves.toBe("complete");
  await stopped;
});

it("does not let deferred callbacks reuse admission after their transfer ends", async () => {
  let release: () => void = noop;
  const later = new Promise<void>((resolve) => {
    release = resolve;
  });
  let deferred: Promise<unknown> = Promise.resolve();
  await runLibraryTransfer(async () => {
    deferred = later.then(() => runLibraryTransfer(async () => "unexpected"));
  });
  await stopLibraryTransfers();
  release();
  await expect(deferred).rejects.toThrow("library is changing");
});

/** Walks until its signal aborts, as a scan of a large Library does. */
async function walkUntilStopped(signal: AbortSignal): Promise<never> {
  await new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve());
  });
  signal.throwIfAborted();
  throw new Error("unreachable");
}

it("cuts a scan short when another Library opens", async () => {
  let open = true;
  const scan = runInterruptibleTransfer(walkUntilStopped, () => open);
  const ended = expect(scan).rejects.toThrow("The Library closed");
  await Promise.resolve();
  expect(libraryTransfersRunning()).toBe(false);

  await stopLibraryTransfers("interrupt");
  open = false;
  resumeLibraryTransfers();
  await ended;
});

it("starts a cut-short scan over when the same Library stays open", async () => {
  let runs = 0;
  const scan = runInterruptibleTransfer(
    async (signal) => {
      runs += 1;
      return runs === 1 ? walkUntilStopped(signal) : "scanned";
    },
    () => true,
  );
  await Promise.resolve();
  await stopLibraryTransfers("interrupt");
  expect(runs).toBe(1);
  resumeLibraryTransfers();
  await expect(scan).resolves.toBe("scanned");
  expect(runs).toBe(2);
});

it("lets a scan finish when the Library only drains", async () => {
  const work = Promise.withResolvers<string>();
  const signals: Array<AbortSignal> = [];
  const scan = runInterruptibleTransfer(
    (signal) => {
      signals.push(signal);
      return work.promise;
    },
    () => true,
  );
  await Promise.resolve();
  const stopped = stopLibraryTransfers();
  expect(signals.map((signal) => signal.aborted)).toEqual([false]);
  work.resolve("scanned");
  await stopped;
  await expect(scan).resolves.toBe("scanned");
});
