import type { MediaType, Source } from "@pond/schema/db";
import { z } from "zod";
import type { ShellHint } from "./shell-hint";

export const TRAY_PANEL_IPC = {
  ready: "pond:tray-panel-ready",
  present: "pond:tray-panel-present",
  refresh: "pond:tray-panel-refresh",
  action: "pond:tray-panel-action",
  dismiss: "pond:tray-panel-dismiss",
} as const;

const IdSchema = z.string().min(1).max(1024);

export const TrayPanelPresentSchema = z.number().finite().positive().optional();

export const TrayPanelActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("quick-capture") }),
  z.object({ kind: z.literal("file-ring") }),
  z.object({ kind: z.literal("add-files") }),
  z.object({ kind: z.literal("search-library") }),
  z.object({ kind: z.literal("open-save"), saveId: IdSchema }),
  z.object({ kind: z.literal("open-downloads") }),
  z.object({ kind: z.literal("open-sources") }),
  z.object({ kind: z.literal("open-settings") }),
  z.object({ kind: z.literal("open-library") }),
  z.object({ kind: z.literal("set-paused"), paused: z.boolean() }),
  z.object({ kind: z.literal("retry-failed") }),
  z.object({ kind: z.literal("quit") }),
]);
export type TrayPanelAction = z.infer<typeof TrayPanelActionSchema>;

export interface TrayPanelActivityItem {
  id: string;
  title: string;
  url: string;
  source: Source;
  state: "running" | "retrying" | "waiting" | "failed";
  stage: string | null;
  progress: number;
  error: string | null;
}

export interface TrayPanelAttentionItem {
  id: string;
  kind: "save" | "source";
  title: string;
  detail: string;
  tone: "warning" | "error";
  target: "downloads" | "sources";
}

export interface TrayPanelRecentSave {
  id: string;
  title: string;
  url: string;
  source: Source;
  mediaType: MediaType | null;
  savedAt: number;
  thumbnailUrl: string | null;
}

export interface TrayPanelSnapshot {
  libraryName: string;
  active: number;
  version: string;
  paused: boolean;
  ingesting: number;
  inflight: number;
  waiting: number;
  failed: number;
  activity: Array<TrayPanelActivityItem>;
  attention: Array<TrayPanelAttentionItem>;
  recents: Array<TrayPanelRecentSave>;
  shell: ShellHint;
}

export interface TrayPanelArrow {
  windowX: number;
  edge: "top" | "bottom";
}

export interface TrayPanelReady {
  snapshot: TrayPanelSnapshot;
  arrow: TrayPanelArrow;
}
