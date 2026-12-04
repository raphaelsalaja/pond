import type { Source } from "@pond/schema/db";
import { isWatchableSource, WATCH_NEEDS_SESSION } from "@pond/schema/watches";
import { z } from "zod";
import type { OkFailure } from "../../../shared/query-contracts-shared";
import { acquire } from "../../core/pipeline/rate-governor";
import { isSyncing } from "../../core/sync";
import {
  listAccountsForSource,
  partitionForAccount,
} from "../../core/sync/accounts";
import { fillMissingAvatars } from "../../core/sync/avatars";
import {
  createWatch,
  findWatchByHandle,
  getWatch,
  listWatches,
  patchWatch,
  removeWatch,
} from "../../core/sync/watches";
import { BoardAccessError } from "../../core/watch/pinterest-board";
import type { BoardAccount } from "../../core/watch/pinterest-board";
import { resolveWatchTarget } from "../../core/watch/resolve";
import type { WatchTarget } from "../../core/watch/resolve";
import { watchNow } from "../../core/watch/run";
import { query, SourceParam, StringParam, TrimmedTextParam } from "./params";
import type { QueryHandlerMap } from "./params";

const WATCH_NOT_FOUND: OkFailure = { ok: false, error: "Watch not found." };

const BOARD_LOOKUP_TIMEOUT_MS = 20_000;

async function pinterestBoardAccount(): Promise<BoardAccount | null> {
  const [account] = await listAccountsForSource("pinterest");
  if (!account) return null;
  return {
    id: account.id,
    find: async (handle) => {
      const { findPinterestBoard } =
        await import("../../core/refresh/harvest/pinterest/resource");
      return findPinterestBoard(
        partitionForAccount(account.id),
        handle,
        AbortSignal.timeout(BOARD_LOOKUP_TIMEOUT_MS),
      );
    },
  };
}

function resolveTarget(
  source: Source,
  input: string,
): Promise<WatchTarget | null> {
  return resolveWatchTarget(
    source,
    input,
    async (url, init) => {
      await acquire(source, {
        signal: init.signal ?? undefined,
        maxWaitMs: 4000,
      });
      return fetch(url, init);
    },
    pinterestBoardAccount,
  );
}

export const watchesQueries = {
  async "watches.list"() {
    fillMissingAvatars();
    const watches = await listWatches();
    return {
      watches: watches.map((watch) => ({
        ...watch,
        syncing: isSyncing(watch.id),
      })),
    };
  },

  "watches.resolve": query(
    z.object({ source: SourceParam, input: StringParam }),
    async (params) => {
      const source = params.source;
      if (!source || !isWatchableSource(source) || !params.input.trim()) {
        return { ok: false as const };
      }
      const resolved = await resolveTarget(source, params.input);
      if (!resolved) return { ok: false as const };
      return { ok: true as const, target: resolved };
    },
  ),

  "watches.add": query(
    z.object({
      source: SourceParam,
      handle: StringParam,
      label: z.string().nullish().catch(null),
    }),
    async (params) => {
      const source = params.source;
      const input = params.handle;
      const label = params.label ?? null;
      if (!source || !isWatchableSource(source)) {
        return { ok: false as const, reason: "unsupported" as const };
      }
      let resolved: WatchTarget | null;
      try {
        resolved = await resolveTarget(source, input);
      } catch (error) {
        if (!(error instanceof BoardAccessError)) throw error;
        return { ok: false as const, reason: error.reason };
      }
      if (!resolved) {
        return { ok: false as const, reason: "invalid" as const };
      }
      const existing = await findWatchByHandle(
        source,
        resolved.handle,
        resolved.kind,
      );
      if (existing) {
        return { ok: false as const, reason: "already_watching" as const };
      }
      let via = resolved.via ?? null;
      if (WATCH_NEEDS_SESSION.includes(source)) {
        const accounts = await listAccountsForSource(source);
        const first = accounts[0];
        if (!first) {
          return { ok: false as const, reason: "needs_account" as const };
        }
        via = first.id;
      }
      const watch = await createWatch({
        source,
        handle: resolved.handle,
        kind: resolved.kind,
        label: label ?? (resolved.kind === "feed" ? resolved.display : null),
        via,
      });
      void watchNow(watch.id, { trigger: "manual" });
      return { ok: true as const, watch };
    },
  ),

  "watches.setLabel": query(
    z.object({ watchId: StringParam, label: TrimmedTextParam }),
    async (params) => {
      const watch = await patchWatch(params.watchId, { label: params.label });
      return watch ? { ok: true as const, watch } : WATCH_NOT_FOUND;
    },
  ),

  "watches.remove": query(
    z.object({ watchId: StringParam }),
    async (params) => {
      const watch = await getWatch(params.watchId);
      if (!watch) return WATCH_NOT_FOUND;
      await removeWatch(params.watchId);
      return { ok: true as const };
    },
  ),
} satisfies QueryHandlerMap;
