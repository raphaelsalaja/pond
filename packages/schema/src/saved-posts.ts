import { z } from "zod";

/** One page of a site's saved list, as its API returned it to your signed-in browser tab. Pond parses it, so a change to the site's API needs no extension update. */
export const savedPostsPagePayloadSchema = z.object({
  source: z.literal("linkedin"),
  /** Who the tab is signed in as, or null when the site didn't say. */
  handle: z.string().min(1).max(200).nullable(),
  /** Where in the list this page begins. */
  start: z.number().int().nonnegative(),
  reply: z.json(),
});
export type SavedPostsPage = z.infer<typeof savedPostsPagePayloadSchema>;

export const savedPostsPageResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    /** Posts the reply listed; a first page with none means it couldn't be read or the list is empty. */
    count: z.number().int().nonnegative(),
    /** Posts on the page that weren't in the Library. */
    added: z.number().int().nonnegative(),
    /** Where the next page begins, or null once the list has ended. */
    next: z.number().int().positive().nullable(),
    /** Pond has read the whole list before and already knew every post here. */
    known: z.boolean(),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(["not_connected", "other_account", "storage_full"]),
  }),
]);
export type SavedPostsPageResult = z.infer<typeof savedPostsPageResultSchema>;
