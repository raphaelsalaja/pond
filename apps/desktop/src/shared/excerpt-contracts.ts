import { z } from "zod";

/**
 * An Excerpt keeps one passage of one Save: a snapshot taken when the person
 * made it, and a selector that finds the passage in the source again. It is
 * never a Save and never changes on its own.
 */
export const EXCERPT_KINDS = [
  "text",
  "pdf-text",
  "pdf-region",
  "image-region",
  "time-span",
] as const;
export type ExcerptKind = (typeof EXCERPT_KINDS)[number];

/** A ULID: the id is also the file name, so it's checked strictly. */
export const ExcerptIdSchema = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "An Excerpt id is a ULID.");

/** A W3C-style text quote: the passage, and a little of the text either side to tell repeats apart. */
export const TextQuoteSchema = z.object({
  exact: z.string().min(1).max(50_000),
  prefix: z.string().max(400).default(""),
  suffix: z.string().max(400).default(""),
});
export type TextQuote = z.infer<typeof TextQuoteSchema>;

/** Offsets in the source's plain text when the Excerpt was made. Only a hint. */
export const TextPositionSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .refine((position) => position.end >= position.start, {
    message: "A position ends after it starts.",
  });
export type TextPosition = z.infer<typeof TextPositionSchema>;

/** A rectangle in 0–1 units of the page or image it sits on. */
export const ExcerptRectSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().gt(0).max(1),
    h: z.number().gt(0).max(1),
  })
  .refine((rect) => rect.x + rect.w <= 1 + 1e-6, {
    message: "The rectangle runs past the right edge.",
  })
  .refine((rect) => rect.y + rect.h <= 1 + 1e-6, {
    message: "The rectangle runs past the bottom edge.",
  });
export type ExcerptRect = z.infer<typeof ExcerptRectSchema>;

export const TextSelectorSchema = z.object({
  quote: TextQuoteSchema,
  position: TextPositionSchema,
  heading: z.string().max(500).nullable().default(null),
});
export const PdfTextSelectorSchema = z.object({
  page: z.number().int().positive(),
  quote: TextQuoteSchema,
  position: TextPositionSchema,
});
export const PdfRegionSelectorSchema = z.object({
  page: z.number().int().positive(),
  rect: ExcerptRectSchema,
});
export const ImageRegionSelectorSchema = z.object({
  rect: ExcerptRectSchema,
  frameIndex: z.number().int().nonnegative().default(0),
});
export const TimeSpanSelectorSchema = z
  .object({
    start: z.number().nonnegative(),
    end: z.number().nonnegative(),
  })
  .refine((span) => span.end > span.start, {
    message: "A time span ends after it starts.",
  });

/** What an Excerpt points at, by kind. Defined in full so each kind's selector is checked the same way. */
export const ExcerptTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), selector: TextSelectorSchema }),
  z.object({ kind: z.literal("pdf-text"), selector: PdfTextSelectorSchema }),
  z.object({
    kind: z.literal("pdf-region"),
    selector: PdfRegionSelectorSchema,
  }),
  z.object({
    kind: z.literal("image-region"),
    selector: ImageRegionSelectorSchema,
  }),
  z.object({ kind: z.literal("time-span"), selector: TimeSpanSelectorSchema }),
]);
export type ExcerptTarget = z.infer<typeof ExcerptTargetSchema>;
export type ExcerptSelector = ExcerptTarget["selector"];

const DateSchema = z.iso.datetime({ offset: true });

/** A margin comment. With `quote`, it's pinned to a phrase in the snapshot. */
export const ExcerptCommentSchema = z.object({
  id: ExcerptIdSchema,
  at: DateSchema,
  text: z.string().trim().min(1).max(10_000),
  quote: TextQuoteSchema.nullable().default(null),
});
export type ExcerptComment = z.infer<typeof ExcerptCommentSchema>;

export const ExcerptBaseSchema = z.object({
  id: ExcerptIdSchema,
  version: z.number().int().positive(),
  /** The Save the passage came from. Never re-pointed on its own. */
  source: z.string().min(1).max(200),
  /** The file inside the Save the passage came from, such as `note.md`. */
  asset: z.string().min(1).max(500),
  /** The source's title when the Excerpt was made, for when the source is gone. */
  sourceTitle: z.string().max(1000),
  /** The sha256 of `asset` when the Excerpt was made or last updated. */
  sourceSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  capturedAt: DateSchema,
  updatedAt: DateSchema,
  actor: z.string().trim().min(1).max(100),
  comments: z.array(ExcerptCommentSchema).max(500),
  /** The snapshot, as Markdown. Images point into `<id>.files/`. */
  body: z.string(),
});
export type ExcerptBase = z.infer<typeof ExcerptBaseSchema>;

export const ExcerptSchema = z.intersection(
  ExcerptBaseSchema,
  ExcerptTargetSchema,
);
export type Excerpt = ExcerptBase & ExcerptTarget;

/**
 * How the passage stands in its source now. Worked out when read, never
 * written back to the Excerpt.
 */
export const EXCERPT_STATES = [
  "intact",
  "changed",
  "lost",
  "trashed",
  "deleted",
  "locked",
] as const;
export type ExcerptState = (typeof EXCERPT_STATES)[number];

/** Where the passage sits in the source now, in the source's reader text. */
export interface ExcerptMatch {
  start: number;
  end: number;
  /** The passage as it reads now, which differs from the snapshot when it changed. */
  text: string;
}

export interface ExcerptView {
  excerpt: Excerpt;
  state: ExcerptState;
  /** Set while the passage can be found, so the source can paint it. */
  match: ExcerptMatch | null;
  /** The source's current title while it exists, else the title kept in the Excerpt. */
  sourceTitle: string;
}

export interface ExcerptIssue {
  path: string;
  reason: "frontmatter" | "fields" | "version" | "duplicate-id";
  message: string;
}
