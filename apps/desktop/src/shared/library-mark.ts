import { z } from "zod";

/** A swatch id such as `gold-bright`, or a custom `#rrggbb`. */
const ColorSchema = z.string().regex(/^(?:[a-z]+(?:-[a-z]+)?|#[0-9a-f]{6})$/);

/** An app icon tint folder name under `packages/icons/brand/tints`. */
export const PondTintSchema = z
  .string()
  .regex(/^[a-z]+(-[a-z]+)*$/)
  .max(40);

/** The emoji, icon, or Pond logo tint a library logo was drawn from, so the customize dialog can reopen it. */
export const LibraryMarkSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pond"), tint: PondTintSchema }),
  z.object({
    kind: z.literal("emoji"),
    emoji: z.string().min(1).max(32),
    color: ColorSchema,
  }),
  z.object({
    kind: z.literal("icon"),
    icon: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(40),
    color: ColorSchema,
    /** The icon's own color (`white`, `black` or a hex); omitted means the tile color's automatic contrast. */
    glyph: ColorSchema.optional(),
  }),
]);

export type LibraryMarkSource = z.infer<typeof LibraryMarkSourceSchema>;
