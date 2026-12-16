import { saves } from "@pond/schema/db";
import type { JsonObject } from "@pond/schema/json";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db";
import { PondError } from "../../lib/pond-error";
import { withMutationScope } from "../executor";
import { inboxEntry } from "../inbox/intake";
import { enqueue } from "../pipeline/enqueue";
import { UnsupportedError } from "../pipeline/extractors/errors";
import { harvestShouldIgnoreSave } from "../pipeline/harvest-policy";
import { isShortLink, resolveShortLink } from "../pipeline/short-links";
import { getPrefs } from "../prefs";
import { listRules } from "../rules/store";
import type { PondOperation } from "./operations";

const addLinksInput = z.strictObject({
  intent: z
    .enum(["capture", "import"])
    .describe(
      "Use capture for links the person chose to save now. Use import for a collection or migration, even if it has one link.",
    ),
  urls: z
    .array(
      z
        .string()
        .max(8192)
        .regex(/^https?:\/\/[^\s/\\]+(?:[/?#][^\s]*)?$/i)
        .refine((value) => {
          const url = URL.parse(value);
          return url && !url.username && !url.password;
        }, "Provide an HTTP or HTTPS link without credentials."),
    )
    .min(1)
    .max(100)
    .describe(
      "HTTP or HTTPS links without credentials, in the requested order.",
    ),
});
const settingsInput = z.strictObject({
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(5).default(5),
});

async function addLink(
  url: string,
  trigger: string,
  resolved: string,
): Promise<JsonObject> {
  const { id, created, restored } = await enqueue(url, {
    trigger,
    followShortLink: async () => resolved,
  });
  const db = await getDb();
  const row = db
    .select({ status: saves.status, deletedAt: saves.deletedAt })
    .from(saves)
    .where(eq(saves.id, id))
    .get();
  if (!row) return { outcome: "failed", code: "enqueue_failed" };
  const outcome = created
    ? "created"
    : restored
      ? "restored"
      : harvestShouldIgnoreSave(row)
        ? "ignored"
        : "existing";
  return { id, outcome, status: row.status };
}

const addLinks: PondOperation["execute"] = async (args, checkAccess) => {
  const { intent, urls } = addLinksInput.parse(args);
  const trigger = intent === "capture" ? "user:quickAdd" : "user:importLinks";
  const results: Array<JsonObject> = [];
  const redirects = new Map<string, Promise<string>>();
  for (const [index, url] of urls.entries()) {
    try {
      /** Preload a bounded group of redirects without holding up Library edits. */
      if (isShortLink(url) && !redirects.has(url)) {
        await checkAccess?.();
        for (const link of urls.slice(index, index + 10)) {
          if (isShortLink(link) && !redirects.has(link))
            redirects.set(link, resolveShortLink(link));
        }
      }
      const resolved = (await redirects.get(url)) ?? url;
      const result = await withMutationScope(async () => {
        await checkAccess?.();
        return addLink(url, trigger, resolved);
      });
      results.push({ index, ...result });
    } catch (error) {
      if (
        error instanceof PondError &&
        (error.code === "forbidden" || error.code === "library_mismatch")
      ) {
        for (let i = index; i < urls.length; i++)
          results.push({ index: i, outcome: "failed", code: error.code });
        break;
      }
      results.push({
        index,
        outcome: "failed",
        code:
          error instanceof UnsupportedError ? "unsupported" : "enqueue_failed",
      });
    }
  }
  return {
    intent,
    failed: results.filter((item) => item.outcome === "failed").length,
    ignored: results.filter((item) => item.outcome === "ignored").length,
    results,
  };
};

const intakeSettings: PondOperation["execute"] = async (args) => {
  const { offset, limit } = settingsInput.parse(args);
  const prefs = await getPrefs();
  const inbox = {
    enabled: prefs.inbox.enabled,
    captures: inboxEntry("captures", prefs).inboxState === "review",
    imports: inboxEntry("imports", prefs).inboxState === "review",
  };
  const relevant = listRules().flatMap((rule) => {
    const { trigger } = rule;
    if (!rule.enabled || trigger.kind !== "newSave") return [];
    const channels = ["captures", "imports"] as const;
    const matching = channels.filter((channel) =>
      trigger.channels.includes(channel),
    );
    return matching.length
      ? [{ rule, channels: matching, accountScoped: trigger.ownerId !== null }]
      : [];
  });
  const rules = relevant
    .slice(offset, offset + limit)
    .map(({ rule, channels, accountScoped }) => {
      /** Cap folder IDs and tags so a full page fits in an agent response. */
      let detailBudget = 800;
      const actions = rule.actions.map((action): JsonObject => {
        if (action.kind === "addTags" || action.kind === "addToFolder") {
          const size = JSON.stringify(action).length;
          if (size > detailBudget)
            return action.kind === "addTags"
              ? { kind: action.kind, tagCount: action.tags.length }
              : { kind: action.kind };
          detailBudget -= size;
        }
        return action;
      });
      return {
        name: rule.name,
        channels,
        accountScoped,
        conditional: rule.conditions.rules.length > 0,
        actions,
      };
    });
  return {
    inbox,
    rules,
    total: relevant.length,
    nextOffset: offset + limit < relevant.length ? offset + limit : null,
  };
};

export const intakeOperations: Array<PondOperation> = [
  {
    name: "saves.addLinks",
    description:
      "Save links chosen by the person with capture, or import bookmarks and collections with import. Choose by intent regardless of link count. Captures restore trashed or skipped Saves. Imports ignore them. New Saves follow that channel's Inbox settings and Rules. Each result has a zero-based index and an outcome. The ingesting status means Pond queued the Save.",
    access: "review",
    libraryEffect: "links",
    inputSchema: addLinksInput,
    execute: addLinks,
  },
  {
    name: "saves.intakeSettings",
    description:
      "Read effective Inbox settings and enabled Rules for new Saves from captures and imports. Account and condition checks can limit which Rules apply after a Save settles. Long tag lists show a count.",
    access: "read",
    libraryEffect: "libraryRead",
    inputSchema: settingsInput,
    execute: intakeSettings,
  },
];
