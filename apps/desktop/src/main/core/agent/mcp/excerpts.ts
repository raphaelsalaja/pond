import { ResourceTemplate } from "@modelcontextprotocol/server";
import type {
  McpServer,
  ReadResourceResult,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import type { JsonObject } from "@pond/schema/json";
import { z } from "zod";
import type { ExcerptView } from "../../../../shared/excerpt-contracts";
import { getDb } from "../../../db";
import { resolvePaths } from "../../../paths";
import { reconcileExcerpts } from "../../excerpts/excerpt-index";
import type { ExcerptListOptions } from "../../excerpts/excerpt-index";
import { runAsAgent } from "../../note-lock/agent-scope";
import { accessError, structuredResult, withAccess } from "./results";

/** Loaded when asked: the service reaches modules the plain Node MCP server can't load at start. */
const service = () => import("../../excerpts/service");

const EXCERPT_TEMPLATE = "pond://excerpt/{id}";
const JSON_TYPE = "application/json";
/** A listed Excerpt shows this much of its text; the resource has it all. */
const PREVIEW_CHARACTERS = 600;

const READ: ToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

function excerptUri(id: string): string {
  return `pond://excerpt/${encodeURIComponent(id)}`;
}

/** Where in its source the passage is, in words an agent can act on. */
function whereJson(view: ExcerptView): JsonObject {
  const { excerpt } = view;
  switch (excerpt.kind) {
    case "text":
      return { heading: excerpt.selector.heading };
    case "pdf-text":
    case "pdf-region":
      return { page: excerpt.selector.page };
    case "image-region":
      return { region: excerpt.selector.rect };
    case "time-span":
      return {
        startSeconds: excerpt.selector.start,
        endSeconds: excerpt.selector.end,
      };
  }
}

function summaryJson(view: ExcerptView): JsonObject {
  const { excerpt } = view;
  const text =
    excerpt.body.length > PREVIEW_CHARACTERS
      ? `${excerpt.body.slice(0, PREVIEW_CHARACTERS)}…`
      : excerpt.body;
  return {
    id: excerpt.id,
    uri: excerptUri(excerpt.id),
    kind: excerpt.kind,
    sourceId: excerpt.source,
    sourceTitle: view.sourceTitle,
    state: view.state,
    capturedAt: excerpt.capturedAt,
    comments: excerpt.comments.length,
    text,
    truncated: text !== excerpt.body,
  };
}

function excerptJson(view: ExcerptView): JsonObject {
  const { excerpt } = view;
  return {
    id: excerpt.id,
    kind: excerpt.kind,
    sourceId: excerpt.source,
    sourceUri: `pond://save/${encodeURIComponent(excerpt.source)}`,
    sourceTitle: view.sourceTitle,
    state: view.state,
    capturedAt: excerpt.capturedAt,
    updatedAt: excerpt.updatedAt,
    where: whereJson(view),
    text: excerpt.body,
    passageNow: view.match?.text ?? null,
    comments: excerpt.comments.map((comment) => ({
      text: comment.text,
      quote: comment.quote,
      at: comment.at,
    })),
  };
}

/** As an agent: an Excerpt of a locked Note never reaches one, even one kept before the lock. */
async function freshViews(
  options: ExcerptListOptions,
): Promise<Array<ExcerptView>> {
  const db = await getDb();
  await reconcileExcerpts(db.$raw, resolvePaths().libraryRoot);
  const { listExcerptViews } = await service();
  return runAsAgent(() => listExcerptViews(options));
}

const listInput = z.object({
  sourceId: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Only the Excerpts kept from this Save."),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
});

export function registerExcerptTools(server: McpServer): void {
  server.registerTool(
    "list_excerpts",
    {
      title: "List Excerpts",
      description:
        "List the passages the person kept from their Saves, newest first, or only those from one Save. Each is quoted as it was kept, with how its source stands now: intact, changed, lost, trashed or deleted. Read pond://excerpt/{id} for the whole passage and its comments. Quote an Excerpt as the person kept it, and say when its source has changed since.",
      inputSchema: listInput,
      annotations: READ,
    },
    withAccess("search", async (args) => {
      const views = await freshViews({
        sourceId: args.sourceId,
        limit: args.limit,
        offset: args.offset,
      });
      return structuredResult({ excerpts: views.map(summaryJson) });
    }),
  );
}

export function registerExcerptResources(server: McpServer): void {
  server.registerResource(
    "excerpt",
    new ResourceTemplate(EXCERPT_TEMPLATE, {
      list: async () => {
        if (await accessError("search")) return { resources: [] };
        const views = await freshViews({ limit: 200 });
        return {
          resources: views.map((view) => ({
            uri: excerptUri(view.excerpt.id),
            name: `Excerpt from ${view.sourceTitle || "Untitled"}`,
            mimeType: JSON_TYPE,
          })),
        };
      },
    }),
    {
      title: "Excerpt",
      description:
        "One kept passage: its text as kept, where it is in its source, how the source stands now, and the person's comments on it.",
      mimeType: JSON_TYPE,
    },
    async (uri, variables): Promise<ReadResourceResult> => {
      const denied = await accessError("search");
      if (denied) throw new Error(denied);
      const raw = variables["id"];
      const id = decodeURIComponent((Array.isArray(raw) ? raw[0] : raw) ?? "");
      const db = await getDb();
      await reconcileExcerpts(db.$raw, resolvePaths().libraryRoot);
      const { excerptView } = await service();
      const view = await runAsAgent(() => excerptView(id));
      if (!view) throw new Error("No Excerpt has that id.");
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: JSON_TYPE,
            text: JSON.stringify(excerptJson(view)),
          },
        ],
      };
    },
  );
}
