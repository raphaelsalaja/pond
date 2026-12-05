import type { RawJson } from "@pond/schema/raw";
import { z } from "zod";

export const TextCardDataSchema = z.object({
  text: z.string(),
  /** Notes and Markdown files draw formatted instead of showing their syntax. */
  markdown: z.boolean().optional(),
});

export type TextCardData = z.infer<typeof TextCardDataSchema>;

export const RENDER_TEXT_COVER_VERSION = 3;
/** Separate from the text cover's, so a change to profile cards doesn't re-render every text cover. */
const RENDER_PROFILE_CARD_VERSION = 4;

export function textBodyFromFields(
  description: string | null | undefined,
  title: string | null | undefined,
): string {
  const body = description?.trim() ?? "";
  if (body) return body;
  return title?.trim() ?? "";
}

const BlockClassSchema = z.object({ blockClass: z.string() });

export function arenaBlockClassFromRawJson(
  rawJson: RawJson | null | undefined,
): string | null {
  const parsed = BlockClassSchema.safeParse(rawJson?.capture?.extras);
  return parsed.success ? parsed.data.blockClass.toLowerCase() : null;
}

export function textCoverVersionFromRawJson(
  rawJson: RawJson | null | undefined,
): number {
  const version = rawJson?.renderTextCoverVersion;
  return version !== undefined && Number.isFinite(version) ? version : 0;
}

export function coverVersionFor(rawJson: RawJson | null | undefined): number {
  return rawJson?.capture?.extras?.profile
    ? RENDER_PROFILE_CARD_VERSION
    : RENDER_TEXT_COVER_VERSION;
}

export function buildTextCardData(
  text: string | null | undefined,
  markdown = false,
): TextCardData | null {
  const body = text?.trim() ?? "";
  if (!body) return null;
  return markdown ? { text: body, markdown } : { text: body };
}
