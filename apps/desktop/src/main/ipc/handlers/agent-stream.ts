import { ipcMain } from "electron";
import { agentStreamRequest } from "../../../shared/assistant";
import type { AgentStreamRequest } from "../../../shared/assistant";
import { IPC } from "../../../shared/constants";
import { inSenderLibrary } from "../../core/window-library";
import { labelWork } from "../../lib/main-thread-work";
import { isTrustedSender } from "../helpers";

type AgentStreamPayload = Parameters<typeof agentStreamRequest.safeParse>[0];

type StreamTurn = (input: AgentStreamRequest) => Promise<Response>;

async function streamTurn(input: AgentStreamRequest): Promise<Response> {
  const { streamAgentTurn } = await import("../../core/agent/stream");
  return streamAgentTurn(input);
}

/** What a chat turn needs of the port it answers on. */
type ChatPort = Pick<Electron.MessagePortMain, "postMessage" | "close">;

/** Answers a chat turn in the Library its window shows, and stays in it until the turn ends. */
export function answerChatTurn(
  senderId: number,
  port: ChatPort,
  input: AgentStreamRequest,
  signal: AbortSignal,
  turn: StreamTurn = streamTurn,
): Promise<void> {
  return inSenderLibrary(senderId, () => reply(port, input, signal, turn));
}

export function registerAgentStream(): void {
  ipcMain.on(IPC.agentStream, (event, payload: AgentStreamPayload) => {
    const port = event.ports[0];
    if (!port) return;
    port.start();
    if (!isTrustedSender(event)) {
      port.close();
      return;
    }
    const parsed = agentStreamRequest.safeParse(payload);
    if (!parsed.success) {
      void writeError(port, "Invalid request.");
      return;
    }
    const abort = new AbortController();
    port.on("close", () => {
      abort.abort();
      void stopAgentMessage(parsed.data.chatId, parsed.data.requestId);
    });
    abort.signal.addEventListener("abort", () => {
      void stopAgentMessage(parsed.data.chatId, parsed.data.requestId);
    });
    void labelWork("chat", () =>
      answerChatTurn(event.sender.id, port, parsed.data, abort.signal),
    );
  });
}

async function reply(
  port: ChatPort,
  input: AgentStreamRequest,
  signal: AbortSignal,
  turn: StreamTurn,
) {
  try {
    const response = await turn(input);
    const body = response.body;
    if (!body) {
      await writeError(port, "Could not reply. Try again.");
      return;
    }
    const reader = body.getReader();
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) port.postMessage(value);
    }
  } catch (error) {
    if (!signal.aborted) {
      await writeError(
        port,
        error instanceof Error ? error.message : "Could not reply. Try again.",
      );
    }
    return;
  }
  port.close();
}

async function writeError(port: ChatPort, message: string) {
  const { uiMessageErrorResponse } = await import("../../core/agent/stream");
  const response = uiMessageErrorResponse(message);
  const body = response.body;
  if (body) {
    const reader = body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) port.postMessage(value);
    }
  }
  port.close();
}

async function stopAgentMessage(
  chatId: string,
  requestId: string,
): Promise<void> {
  const { stopMessage } = await import("../../core/agent/chat");
  stopMessage(chatId, requestId);
}
