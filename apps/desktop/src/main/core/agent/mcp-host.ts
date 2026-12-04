import { Socket } from "node:net";
import type { Readable } from "node:stream";

export type McpHostLoss = "stdin-closed" | "parent-exited";

interface HostStdin {
  once(event: "end" | "close", listener: () => void): void;
  off(event: "end" | "close", listener: () => void): void;
}

export interface McpHostWatchInput {
  stdin: HostStdin;
  parentPid: () => number;
  onLost: (reason: McpHostLoss) => void;
  every: (run: () => void, ms: number) => () => void;
  pollMs?: number;
}

const PARENT_POLL_MS = 5000;

/** On Windows, Electron replaces `process.stdin` with a stream that has already ended, so this reads the pipe from the MCP host directly. */
export function openMcpStdin(platform: NodeJS.Platform): Readable {
  return platform === "win32"
    ? new Socket({ fd: 0, readable: true, writable: false })
    : process.stdin;
}

/** Electron keeps running after the stdio transport closes, so a host that quits would leave this process running forever. */
export function watchMcpHost({
  stdin,
  parentPid,
  onLost,
  every,
  pollMs = PARENT_POLL_MS,
}: McpHostWatchInput): () => void {
  const host = parentPid();
  let stopped = false;
  const lose = (reason: McpHostLoss) => {
    if (stopped) return;
    stop();
    onLost(reason);
  };
  const closed = () => lose("stdin-closed");
  stdin.once("end", closed);
  stdin.once("close", closed);
  /** A host that dies without closing the pipe still reparents this process. */
  const cancelPoll = every(() => {
    if (parentPid() !== host) lose("parent-exited");
  }, pollMs);
  function stop(): void {
    if (stopped) return;
    stopped = true;
    stdin.off("end", closed);
    stdin.off("close", closed);
    cancelPoll();
  }
  return stop;
}
