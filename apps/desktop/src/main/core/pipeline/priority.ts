import type { Task } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import { z } from "zod";

export const INTERACTIVE_PRIORITY = "interactive";

export const TaskPayloadSchema = z
  .looseObject({
    priority: z.string().optional(),
    force: z.boolean().optional(),
    /** Set when you resumed this download, so an import filter doesn't skip it again. */
    resumed: z.boolean().optional(),
  })
  .catch({});

export type TaskPayload = z.infer<typeof TaskPayloadSchema>;

export function isInteractiveTrigger(trigger: string | undefined): boolean {
  if (!trigger) return true;
  if (trigger.startsWith("sync:")) return false;
  if (trigger.startsWith("watch:")) return false;
  if (trigger.startsWith("pipeline:")) return false;
  if (trigger.startsWith("enqueue:")) return false;
  if (trigger.startsWith("user:import")) return false;
  if (trigger === "cron" || trigger === "manual") return false;
  return true;
}

/** How often launches tried to archive a page at one `ARCHIVE_VERSION`, and when they last did. */
const ArchiveRetrySchema = z.object({
  version: z.number(),
  tries: z.number(),
  at: z.number(),
});

export type ArchiveRetry = z.infer<typeof ArchiveRetrySchema>;

const RepairCountsSchema = z
  .object({
    mediaRepair: z.number().optional(),
    artifactRetry: z.number().optional(),
    archiveRetry: ArchiveRetrySchema.optional().catch(undefined),
  })
  .catch({});

export function archiveRetryOf(
  payload: Task["payload"],
): ArchiveRetry | undefined {
  return RepairCountsSchema.parse(payload).archiveRetry;
}

/** A new payload that keeps how often the launch repairs already tried this task, so replacing it doesn't start them over. */
export function keepRepairCounts(
  previous: Task["payload"] | undefined,
  next: TaskPayload,
): TaskPayload {
  return { ...next, ...RepairCountsSchema.parse(previous) };
}

export type TaskWithPayload = Pick<Task, "payload">;

export function isInteractiveTask(task: TaskWithPayload): boolean {
  return (
    TaskPayloadSchema.parse(task.payload).priority === INTERACTIVE_PRIORITY
  );
}

/** A download you started, refreshed or resumed yourself, which no import filter may skip. */
export function isTaskAskedFor(task: TaskWithPayload): boolean {
  return (
    isInteractiveTask(task) ||
    TaskPayloadSchema.parse(task.payload).resumed === true
  );
}

export function withInteractivePriority(payload: TaskPayload = {}): JsonValue {
  return {
    ...payload,
    priority: INTERACTIVE_PRIORITY,
  };
}

export function canDispatchTask(input: {
  interactive: boolean;
  paused: boolean;
  inflightGlobal: number;
  inflightInteractive: number;
  inflightForOp: number;
  opCap: number;
  backgroundCap: number;
  interactiveCap: number;
}): boolean {
  if (input.interactive) {
    return input.inflightInteractive < input.interactiveCap;
  }
  if (input.paused) return false;
  const backgroundInflight = input.inflightGlobal - input.inflightInteractive;
  if (backgroundInflight >= input.backgroundCap) return false;
  if (input.inflightForOp >= input.opCap) return false;
  return true;
}
