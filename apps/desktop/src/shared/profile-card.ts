import type { RawJson } from "@pond/schema/raw";
import { isSource, sourceLabel } from "@pond/schema/sources";
import { z } from "zod";

export const ProfileCardDataSchema = z.object({
  platform: z.string(),
  iconUrl: z.string().optional(),
  name: z.string().optional(),
  handle: z.string().optional(),
  avatarUrl: z.string().optional(),
  verified: z.boolean().optional(),
  followers: z.number().finite().optional(),
  following: z.number().finite().optional(),
  posts: z.number().finite().optional(),
});

export type ProfileCardData = z.infer<typeof ProfileCardDataSchema>;

const StoredProfileSchema = z.object({
  capture: z.object({
    source: z.string(),
    extras: z.object({
      publisher: z.string().trim().min(1).optional(),
      profile: z.object({
        followers: z.number().finite().optional(),
        following: z.number().finite().optional(),
        posts: z.number().finite().optional(),
      }),
    }),
    author: z
      .object({
        name: z.string().trim().min(1).optional(),
        handle: z.string().trim().min(1).optional(),
        avatarUrl: z.string().trim().min(1).optional(),
        verified: z.boolean().optional(),
      })
      .optional(),
  }),
});

/** The public identity a profile Save was captured with, plus the audience counts and platform favicon its card displays. */
export function profileCardFromSave(save: {
  url: string;
  rawJson: RawJson | null | undefined;
}): ProfileCardData | null {
  const parsed = StoredProfileSchema.safeParse(save.rawJson);
  if (!parsed.success) return null;
  const { capture } = parsed.data;
  const name = capture.author?.name;
  const handle = capture.author?.handle;
  if (!name && !handle) return null;
  const source = isSource(capture.source) ? capture.source : "web";
  const card: ProfileCardData = {
    platform: capture.extras.publisher ?? sourceLabel(source),
    name,
    handle,
    avatarUrl: capture.author?.avatarUrl,
    verified: capture.author?.verified,
    followers: capture.extras.profile.followers,
    following: capture.extras.profile.following,
    posts: capture.extras.profile.posts,
  };
  try {
    const host = new URL(save.url).hostname;
    if (host) {
      card.iconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
    }
  } catch {
    /** A Save URL that doesn't parse keeps the card without a platform icon. */
  }
  return card;
}
