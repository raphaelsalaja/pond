import { z } from "zod";
import type { UndoableChange } from "./query-contracts-shared";

export const TagNameSchema = z.string().trim().min(1);
export const TagSelectionSchema = z.union([
  TagNameSchema,
  z.array(TagNameSchema).min(1),
]);

export const ReversibleBulkEditSchema = z.strictObject({
  ids: z.array(z.string().min(1)).min(1).max(100_000),
  operation: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("tags"),
      tags: z.array(z.string().trim().min(1)),
      mode: z.enum(["add", "replace", "remove"]).optional(),
    }),
    z.strictObject({
      kind: z.literal("rating"),
      rating: z.number().int().min(0).max(5),
    }),
    z.strictObject({ kind: z.literal("favorite"), favorite: z.boolean() }),
    z.strictObject({
      kind: z.literal("notes"),
      notes: z.string().max(8192).nullable(),
    }),
    z.strictObject({
      kind: z.literal("inbox"),
      state: z.enum(["review", "processed"]).nullable(),
    }),
    z.strictObject({
      kind: z.literal("snooze"),
      until: z.number().int().positive(),
    }),
    z.strictObject({ kind: z.literal("suggested-tags") }),
    z.strictObject({ kind: z.literal("trash") }),
    z.strictObject({ kind: z.literal("untrash") }),
  ]),
});
export const BulkEditSchema = z.object({
  ids: ReversibleBulkEditSchema.shape.ids,
  actorReason: z.string().optional(),
  operation: z.discriminatedUnion("kind", [
    ...ReversibleBulkEditSchema.shape.operation.options,
    z.object({ kind: z.literal("purge") }),
  ]),
});
export type BulkEdit = z.infer<typeof BulkEditSchema>;
export interface BulkQueryInputs {
  "saves.bulkEdit": BulkEdit;
}
export interface BulkQueryResults {
  "saves.bulkEdit": { changed: number } & UndoableChange;
}
