import { captureToCollections, installInterceptor } from "@/utils/intercept";
import type { RequestLens } from "@/utils/intercept";
import { asNumber, asText, at, parseJsonValue } from "@/utils/json";
import { createPostCache } from "@/utils/post-cache";
import { rememberCosmosElements, seedFromApolloData } from "./posts";

const GRAPHQL_HOST_RE = /(^|\.)api\.cosmos\.so$/i;
const SAVE_OP = "EditElementsConnectionsToClusters";

function isCosmosGraphql(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url, location.href);
    return GRAPHQL_HOST_RE.test(u.hostname) && u.pathname === "/graphql";
  } catch {
    return false;
  }
}

function opFromUrl(url: string): string | null {
  try {
    return new URL(url, location.href).searchParams.get("q");
  } catch {
    return null;
  }
}

/** The Apollo data the page was rendered with, as JSON, which holds an element page opened directly. */
function apolloPayloads(): Array<string | null> {
  try {
    const transport = JSON.stringify(
      Object.getOwnPropertyDescriptor(
        globalThis,
        Symbol.for("ApolloSSRDataTransport"),
      )?.value,
    );
    return [transport ?? null];
  } catch {
    return [];
  }
}

export function inject(): void {
  const emitted = new Set<string>();
  const posts = createPostCache("cosmos");

  /** Keyed by collections too, so adding an element to a second collection still reaches Pond. */
  function emitElement(id: string, collectionIds: Array<string>): void {
    const key = `${id} ${[...collectionIds].sort().join(",")}`;
    if (!id || emitted.has(key)) return;
    emitted.add(key);
    const seed =
      posts.seedFor(id) ??
      seedFromApolloData(
        apolloPayloads(),
        id,
        Math.round(performance.timeOrigin),
      );
    captureToCollections(
      `https://www.cosmos.so/e/${id}`,
      "cosmos:save",
      collectionIds,
      seed,
    );
  }

  installInterceptor({
    id: "cosmos",
    match: (req: RequestLens) => isCosmosGraphql(req.url),
    async onResponse(req, res) {
      if (!res.ok) {
        return;
      }
      const text = await res.readText();
      rememberCosmosElements(text, posts);
      if (req.method !== "POST") {
        return;
      }
      const json = parseJsonValue(text);
      if (!json) {
        return;
      }
      const reqBody = parseJsonValue(await req.readBody());
      const opName = opFromUrl(req.url) ?? at(reqBody, "operationName");
      if (
        opName !== SAVE_OP ||
        !at(
          json,
          "data",
          "element",
          "editElementsConnectionsToClusters",
          "success",
        )
      ) {
        return;
      }
      const ids = at(reqBody, "variables", "elementIds");
      const adding = at(reqBody, "variables", "clusterIdsToConnect");
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        !Array.isArray(adding) ||
        adding.length === 0
      ) {
        return;
      }
      const collectionIds = adding.flatMap((cluster) => {
        const id = asText(cluster) ?? asNumber(cluster)?.toString();
        return id ? [id] : [];
      });
      for (const id of ids) {
        emitElement(String(id), collectionIds);
      }
    },
  });
}
