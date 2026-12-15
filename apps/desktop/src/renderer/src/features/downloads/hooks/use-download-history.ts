import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { HistoryPageSchema, mergeNewestHistory } from "../lib/status-feed";
import type { HistoryCursor, HistoryPage } from "../lib/status-feed";

const FIRST_PAGE_ROWS = 50;
/** The scrollbar can jump anywhere in the history, so the rest loads in larger steps. */
const NEXT_PAGE_ROWS = 500;
const initialCursor: HistoryCursor = null;

async function historyPage(
  q: string,
  cursor: HistoryCursor,
): Promise<HistoryPage> {
  return HistoryPageSchema.parse(
    await window.pond.query("downloads.history", {
      limit: cursor ? NEXT_PAGE_ROWS : FIRST_PAGE_ROWS,
      cursor,
      q,
    }),
  );
}

/** Finished downloads, newest first. Polling reads only the newest page, however many are loaded. */
export function useDownloadHistory(q: string) {
  const client = useQueryClient();
  const queryKey = ["downloads.history", q];
  const history = useInfiniteQuery({
    queryKey,
    initialPageParam: initialCursor,
    queryFn: ({ pageParam }) => historyPage(q, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  useQuery({
    queryKey: ["downloads.history.newest", q],
    enabled: !history.isPending,
    queryFn: async () => {
      const newest = await historyPage(q, null);
      const loaded =
        client.getQueryData<InfiniteData<HistoryPage, HistoryCursor>>(queryKey);
      const merged = loaded && mergeNewestHistory(loaded.pages, newest);
      if (loaded && merged) {
        client.setQueryData(queryKey, {
          pages: merged,
          pageParams: loaded.pageParams.slice(0, merged.length),
        });
      } else {
        void client.refetchQueries({ queryKey, exact: true });
      }
      return newest.total;
    },
    refetchInterval: 5000,
    staleTime: 0,
  });
  return history;
}
