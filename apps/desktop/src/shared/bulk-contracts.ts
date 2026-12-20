import { z } from "zod";
import { MAX_CAPTION_CHARACTERS, MAX_OCR_CHARACTERS } from "./derived-text";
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

const DerivedItemSchema = z
  .strictObject({
    id: z.string().trim().min(1),
    caption: z.string().trim().min(1).max(MAX_CAPTION_CHARACTERS).optional(),
    ocrText: z.string().trim().min(1).max(MAX_OCR_CHARACTERS).optional(),
    transcript: z.string().trim().min(1).max(64_000).optional(),
  })
  .refine(
    ({ caption, ocrText, transcript }) =>
      caption !== undefined ||
      ocrText !== undefined ||
      transcript !== undefined,
    "Provide a caption, text in images, or a transcript.",
  );

export const SetDerivedSchema = z.strictObject({
  model: z.string().trim().min(1).max(100),
  items: z
    .array(DerivedItemSchema)
    .min(1)
    .max(100)
    .refine(
      (items) => new Set(items.map(({ id }) => id)).size === items.length,
      "Provide each Save ID once.",
    ),
});

export type SetDerived = z.infer<typeof SetDerivedSchema>;

export interface BulkQueryInputs {
  "saves.bulkEdit": BulkEdit;
  "saves.setDerived": SetDerived;
}
export interface BulkQueryResults {
  "saves.bulkEdit": { changed: number } & UndoableChange;
  "saves.setDerived": { changed: number } & UndoableChange;
}
