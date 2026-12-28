import type { Query } from "@pond/schema/filters/types";
import type { RawJson } from "@pond/schema/raw";
import type { LibraryQueryPage, LibraryQueryRequest } from "./library-query";
import type { EmptyInput, OkResult } from "./query-contracts-shared";
import type {
  SavesFileInput,
  SavesIdInput,
  SavesIdsInput,
  SavesRetrievalInput,
} from "./saves-contracts-shared";
import type { SelectionSummary } from "./selection-summary";
import type { LibrarySidebarCounts } from "./sidebar-counts";
import type { SplitPostSummary } from "./split-posts";
import type { WireSave } from "./wire";

export interface SavesReadQueryInputs {
  "saves.sidebarCounts": { recentIds?: Array<string> };
  "saves.queryPage": LibraryQueryRequest;
  "saves.queryIds": LibraryQueryRequest;
  "saves.queryRelated": LibraryQueryRequest;
  "saves.queryCount": { query: Query };
  "saves.selectionSummary": SavesIdsInput;
  "saves.splitPosts": EmptyInput;
  "saves.get": SavesIdInput;
  "saves.list": { limit?: number };
  "saves.listPage": {
    limit?: number;
    cursor?: { savedAt: number; id: string } | null;
    /** Leaves out Saves in Trash and those still downloading or failed. */
    completeOnly?: boolean;
    /** Leaves out each Save's download tasks, for callers that don't read them. */
    withoutTasks?: boolean;
  };
  "saves.searchFts": {
    q: string;
    limit?: number;
    deletedOnly?: boolean;
    mode?: "all" | "any";
  };
  "saves.retrieve": SavesRetrievalInput;
  "saves.related": { id: string; limit?: number };
  "saves.mentionedBy": SavesIdInput;
  /** `recentIds` lists Saves already shown, oldest first. */
  "saves.rediscover": { recentIds: Array<string> };
  "saves.semanticClusters": {
    saveIds?: Array<string>;
    folderId?: string;
    distance: number;
    limit: number;
  };
  "saves.classifyLabels": { saveIds: Array<string>; labels: Array<string> };
  "saves.query": {
    query: Query;
    deletedOnly?: boolean;
    sortKey?: string;
    sortDir?: string;
    limit?: number;
  };
  "saves.getMany": SavesIdsInput;
  "saves.rawJson": SavesIdInput;
  "saves.transcript": SavesIdInput;
  "saves.filePath": SavesFileInput;
  "saves.getEmbedding": SavesIdInput;
  "saves.embeddingInput": SavesIdInput;
  "saves.publicImageUrl": SavesIdInput;
  "saves.fontStatus": SavesIdInput;
  "saves.embeddings": EmptyInput;
  "saves.clipEmbeddings": EmptyInput;
}

export interface SavesReadQueryResults {
  "saves.sidebarCounts": LibrarySidebarCounts;
  "saves.queryPage": LibraryQueryPage;
  "saves.queryIds": { ids: Array<string>; revision: number; libraryId: string };
  /** Saves close in meaning to the search that its words don't find, closest first. Not `ready` while the model loads. */
  "saves.queryRelated": { ids: Array<string>; ready: boolean };
  "saves.queryCount": { count: number };
  "saves.selectionSummary": SelectionSummary;
  "saves.splitPosts": Array<SplitPostSummary>;
  "saves.get": WireSave | null;
  "saves.list": Array<WireSave>;
  "saves.listPage": {
    rows: Array<WireSave>;
    nextCursor: { savedAt: number; id: string } | null;
    total: number | null;
  };
  "saves.searchFts": { ids: Array<string>; scores: Record<string, number> };
  "saves.related": {
    items: Array<{
      id: string;
      score: number;
      reason: "semantically-related" | "already-organized";
    }>;
  };
  /** The Notes that link to the Save, newest first. */
  "saves.mentionedBy": { ids: Array<string> };
  "saves.rediscover": { id: string | null };
  "saves.semanticClusters": {
    clusters: Array<{
      id: string;
      labels: Array<string>;
      memberIds: Array<string>;
    }>;
    unclustered: Array<string>;
  };
  "saves.classifyLabels": {
    items: Array<{
      id: string;
      scores: Array<{ label: string; score: number }>;
    }>;
    excludedIds: Array<string>;
  };
  "saves.query": { ids: Array<string> };
  "saves.getMany": Array<WireSave>;
  "saves.rawJson": { id: string; rawJson: RawJson | null };
  "saves.transcript": { transcript: string | null };
  "saves.filePath": { ok: true; path: string } | { ok: false; reason: string };
  "saves.getEmbedding": {
    id: string;
    embedding: Array<number> | null;
    embeddingModel: string | null;
  };
  "saves.embeddingInput": {
    id: string;
    title: string | null;
    text: string;
    input: string | null;
    content: string | null;
  };
  "saves.publicImageUrl": OkResult<{ url: string | null }>;
  "saves.fontStatus": { activated: boolean; path?: string };
  "saves.embeddings": Array<{
    id: string;
    embedding: null;
    embeddingModel: string | null;
  }>;
  "saves.clipEmbeddings": Array<{
    id: string;
    clipEmbedding: null;
    clipModel: string | null;
  }>;
}
