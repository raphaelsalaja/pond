import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The agent scope for locked Notes. It has no Electron or Library imports,
 * so the plain Node MCP server can load it.
 */

/** A locked Note was asked for while its Library's locked Notes are closed, or by an agent. */
export class NoteLockedError extends Error {
  constructor(
    message = "This Note is locked. Unlock it with the Lock Password first.",
  ) {
    super(message);
    this.name = "NoteLockedError";
  }
}

export const AGENT_LOCKED_NOTE =
  "This Note is locked. Agents can't read or change locked Notes.";

const agentCalls = new AsyncLocalStorage<true>();

/**
 * Runs an agent's operation. Inside it no locked Note opens, even while the
 * Library is unlocked, and the check runs where the Note is read: after any
 * lock already waiting in that Note's queue.
 */
export function runAsAgent<T>(run: () => Promise<T>): Promise<T> {
  return agentCalls.run(true, run);
}

/** Whether the current call came from an agent, through `runAsAgent`. */
export function isAgentCall(): boolean {
  return agentCalls.getStore() === true;
}

/** Throws for an agent: a locked Note's key is never used on its behalf. */
export function refuseAgentCall(): void {
  if (isAgentCall()) throw new NoteLockedError(AGENT_LOCKED_NOTE);
}
