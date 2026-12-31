import { randomUUID } from "node:crypto";
import { inverse } from "@pond/schema/tx";
import type { Transaction } from "@pond/schema/tx";
import type { UndoLatestResult, UndoStepOutcome } from "@shared/wire";
import log from "electron-log/main.js";
import { besideLibrary } from "../db";
import { resolvePaths } from "../paths";
import { executeBatch, mutationsSettled } from "./executor";

const MAX_HISTORY = 200;

/** Work outside the Library database that a step undoes and redoes with its transactions. */
export interface UndoEffects {
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

interface UndoStep {
  id: string;
  transactions: Array<Transaction>;
  effects?: UndoEffects;
}

/** The transactions already committed, so a failed side effect is logged rather than reported as a failed step. */
async function runEffect(
  effect: (() => Promise<void>) | undefined,
): Promise<void> {
  try {
    await effect?.();
  } catch (error) {
    log.warn("[pond undo] side effect failed", error);
  }
}

export function createUndoHistory(
  commit: (transactions: Array<Transaction>) => Promise<void>,
  createId: () => string = randomUUID,
  /** Resolves once changes already in flight have recorded their steps, so Undo never reverses the step before the latest. */
  settled: () => Promise<void> = async () => {},
) {
  const undoStack: Array<UndoStep> = [];
  const redoStack: Array<UndoStep> = [];
  let epoch = 0;
  /** How many changes were ever recorded, to tell when one lands while a step commits. */
  let recorded = 0;
  let commandTail = Promise.resolve();
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = commandTail.then(settled).then(operation);
    commandTail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  /** Puts a step back in the undo stack, below any change recorded since `since`. */
  function restore(step: UndoStep, since: number): void {
    const newer = Math.min(recorded - since, undoStack.length);
    undoStack.splice(undoStack.length - newer, 0, step);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
  }
  /** Keeps a step for Redo, unless a change recorded since `since` already cleared Redo. */
  function keepForRedo(step: UndoStep, since: number): void {
    if (recorded === since) redoStack.push(step);
  }
  async function revert(step: UndoStep): Promise<boolean> {
    const started = epoch;
    const since = recorded;
    try {
      await commit(
        [...step.transactions].reverse().map((item) => {
          const reverse = inverse(item);
          return {
            ...reverse,
            meta: { ...reverse.meta, actorReason: "undo" },
          };
        }),
      );
      await runEffect(step.effects?.undo);
      if (epoch === started) keepForRedo(step, since);
      return true;
    } catch (error) {
      log.warn("[pond undo] failed", error);
      if (epoch === started) restore(step, since);
      return false;
    }
  }
  async function reapply(step: UndoStep): Promise<boolean> {
    const started = epoch;
    const since = recorded;
    try {
      await commit(
        step.transactions.map((item) => ({
          ...item,
          meta: { ...item.meta, actorReason: "redo" },
        })),
      );
      await runEffect(step.effects?.redo);
      if (epoch === started) restore(step, since);
      return true;
    } catch (error) {
      log.warn("[pond redo] failed", error);
      if (epoch === started) keepForRedo(step, since);
      return false;
    }
  }
  function undoLatest(): Promise<UndoLatestResult> {
    return serialize(async () => {
      const step = undoStack.pop();
      if (!step) return { ok: false, step: null };
      return { ok: await revert(step), step: step.id };
    });
  }
  function redoLatest(): Promise<UndoLatestResult> {
    return serialize(async () => {
      const step = redoStack.pop();
      if (!step) return { ok: false, step: null };
      return { ok: await reapply(step), step: step.id };
    });
  }
  return {
    record(
      transactions: Array<Transaction>,
      effects?: UndoEffects,
    ): string | null {
      if (!transactions.length) {
        return null;
      }
      const id = createId();
      recorded += 1;
      undoStack.push({
        id,
        transactions: structuredClone(transactions),
        effects,
      });
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack.length = 0;
      return id;
    },
    clear: (): void => {
      epoch++;
      undoStack.length = 0;
      redoStack.length = 0;
    },
    undoLatest,
    redoLatest,
    undo: async (): Promise<boolean> => (await undoLatest()).ok,
    redo: async (): Promise<boolean> => (await redoLatest()).ok,
    /** Reverses one recorded step only while it is still the latest change; an already-undone step reports `done`. */
    undoStep: (id: string): Promise<UndoStepOutcome> =>
      serialize(async () => {
        if (redoStack.at(-1)?.id === id) {
          return "done";
        }
        if (undoStack.at(-1)?.id !== id) {
          return "stale";
        }
        const step = undoStack.pop();
        if (!step) return "stale";
        return (await revert(step)) ? "done" : "failed";
      }),
    /** Reapplies one undone step only while it is still the latest undo; an already-redone step reports `done`. */
    redoStep: (id: string): Promise<UndoStepOutcome> =>
      serialize(async () => {
        if (undoStack.at(-1)?.id === id) {
          return "done";
        }
        if (redoStack.at(-1)?.id !== id) {
          return "stale";
        }
        const step = redoStack.pop();
        if (!step) return "stale";
        return (await reapply(step)) ? "done" : "failed";
      }),
    canUndo: (): boolean => undoStack.length > 0,
    canRedo: (): boolean => redoStack.length > 0,
  };
}
type UndoHistory = ReturnType<typeof createUndoHistory>;

/**
 * Each Library has its own history. The window's Undo is the open Library's, so a change
 * made in a Library this process only visits never replays in the open one.
 */
const histories = new Map<string, UndoHistory>();

function history(): UndoHistory {
  const id = resolvePaths().libraryId;
  let found = histories.get(id);
  if (!found) {
    found = createUndoHistory(
      async (transactions) => {
        await executeBatch(transactions);
      },
      randomUUID,
      mutationsSettled,
    );
    histories.set(id, found);
  }
  return found;
}

export function recordForUndo(transaction: Transaction): string | null {
  return history().record([transaction]);
}
export function recordBatchForUndo(
  transactions: Array<Transaction>,
  effects?: UndoEffects,
): string | null {
  return history().record(transactions, effects);
}
export const undoLatest: UndoHistory["undoLatest"] = () =>
  history().undoLatest();
export const redoLatest: UndoHistory["redoLatest"] = () =>
  history().redoLatest();
export const undo: UndoHistory["undo"] = () => history().undo();
export const redo: UndoHistory["redo"] = () => history().redo();
export const undoStep: UndoHistory["undoStep"] = (id) => history().undoStep(id);
export const redoStep: UndoHistory["redoStep"] = (id) => history().redoStep(id);
export const canUndo: UndoHistory["canUndo"] = () => history().canUndo();
export const canRedo: UndoHistory["canRedo"] = () => history().canRedo();

/**
 * Forgets the steps of the Library the first window shows, and of any this process only
 * visited: the Library changed under them. A Library a second window shows keeps its own.
 */
export function clearUndoHistory(): void {
  for (const libraryId of histories.keys()) {
    if (!besideLibrary(libraryId)) forgetUndoHistory(libraryId);
  }
}

/** Forgets one Library's steps: its window closed. */
export function forgetUndoHistory(libraryId: string): void {
  histories.get(libraryId)?.clear();
  histories.delete(libraryId);
}
