import { useTextReveal } from "@pond/ui";
import { Message } from "@pond/ui/message";
import type {
  AssistantActivity,
  AssistantProvider,
  AssistantSource,
} from "@shared/assistant";
import { MESSAGE_BREAK, splitMessages } from "@shared/assistant-text";
import { memo, useState } from "react";
import type { ReactNode } from "react";
import { assistant } from "@/features/agent/state/assistant";
import type { AssistantState } from "@/features/agent/state/assistant";
import {
  fromUIMessage,
  messageText,
  partData,
} from "@/features/agent/state/pond-messages";
import type { PondUIMessage } from "@/features/agent/state/pond-messages";
import { openSave } from "@/features/saves/navigation";
import { RunStatus } from "../run-status";
import { currentActivityLabel } from "./activity-label";
import { AssistantResponse } from "./assistant-response";
import { FileAttachments } from "./file-attachments";
import { inferredLookupResult, ResponseExtras } from "./response-content";

const noSources: Array<AssistantSource> = [];

async function copyText(text: string): Promise<void> {
  const result = await window.pond.query("clipboard.writeText", { text });
  if (!result.ok) throw new Error(result.error);
}

/** Memoized so typing or a streamed chunk leaves every other message alone; pass props that keep their identity. */
export const AgentMessage = memo(function AgentMessage({
  message,
  chatId,
  live,
  sentAttachments,
  questionAnswer,
  questionDisabled,
  busy,
  provider,
  attachedIds,
  attach,
  entering = false,
  onAnswer,
  onRegenerate,
  avatar,
}: {
  message: PondUIMessage;
  chatId: string | null;
  /** What the run reports while this reply streams; left out for every other message. */
  live?: Pick<AssistantState, "activity" | "sources" | "steps">;
  /** The Saves stored with a sent message, for when its own metadata has none. */
  sentAttachments?: Array<AssistantSource>;
  questionAnswer?: string;
  questionDisabled: boolean;
  busy: boolean;
  provider: AssistantProvider;
  attachedIds: Array<string>;
  attach: (sources: Array<AssistantSource>) => void;
  entering?: boolean;
  onAnswer: (messageId: string, answer: string) => Promise<void>;
  /** Only the latest settled reply can run again. */
  onRegenerate?: () => void;
  avatar?: (activity: AssistantActivity) => ReactNode;
}) {
  const streaming = live !== undefined;
  const domain = fromUIMessage(message, chatId ?? "pending");
  const text = messageText(message);
  const finished = Boolean(domain.metadata?.stopped || domain.metadata?.error);
  const reveal = useTextReveal(
    text,
    message.role === "assistant" && streaming,
    finished,
  );
  const responseText = message.role === "assistant" ? reveal.text : text;
  const settled = !streaming && !reveal.pending;
  const saved = domain.metadata?.messages;
  const bubbles =
    message.role !== "assistant"
      ? []
      : settled && saved?.length
        ? saved
        : splitMessages(responseText);
  const [animatedResponse, setAnimatedResponse] = useState(false);
  if (
    !animatedResponse &&
    message.role === "assistant" &&
    (streaming || reveal.pending)
  ) {
    setAnimatedResponse(true);
  }
  const steps = partData(message, "pond-steps") ?? live?.steps ?? [];
  const activity =
    partData(message, "pond-activity")?.activity ?? live?.activity;
  const showActivity =
    message.role === "assistant" &&
    activity !== undefined &&
    streaming &&
    (!text ||
      text.trimEnd().endsWith(MESSAGE_BREAK) ||
      steps.some((step) => step.status === "running"));
  const sources = domain.metadata?.sources?.length
    ? domain.metadata.sources
    : (live?.sources ?? noSources);
  const extras = {
    ...domain,
    metadata: {
      ...domain.metadata,
      sources: sources.length ? sources : domain.metadata?.sources,
      steps: live?.steps.length ? live.steps : domain.metadata?.steps,
    },
  };
  const attachments = domain.metadata?.attachments ?? sentAttachments;
  const actionBar =
    message.role === "assistant" && (!text || !settled) ? null : (
      <Message.ActionBar
        text={message.role === "assistant" ? bubbles.join("\n\n") : text}
        onCopy={copyText}
        onQuote={() => {
          if (sources.length) attach(sources);
          else if (text) assistant.quote(text);
        }}
        onRetry={
          message.role === "assistant" &&
          !domain.metadata?.changes?.some(
            (change) => change.status === "applied",
          )
            ? onRegenerate
            : undefined
        }
      />
    );
  return (
    <Message.View
      animateEntrance={entering}
      from={message.role === "user" ? "user" : "assistant"}
      footer={
        message.role === "assistant" && settled ? (
          <ResponseExtras
            message={extras}
            questionAnswer={questionAnswer}
            questionDisabled={questionDisabled}
            provider={provider}
            attachedIds={attachedIds}
            busy={busy}
            attach={attach}
            onAnswer={(answer) => onAnswer(extras.id, answer)}
          />
        ) : null
      }
      actions={actionBar}
    >
      {message.role === "user" ? (
        <FileAttachments files={domain.metadata?.files ?? []} />
      ) : null}
      {message.role === "assistant" &&
      inferredLookupResult(text, sources) ? null : responseText ? (
        message.role === "assistant" ? (
          /** A reply the model sent as several messages reads as one, its parts as paragraphs. */
          <Message.Bubble>
            <AssistantResponse
              content={bubbles.join("\n\n")}
              streaming={animatedResponse}
              sources={sources}
              onOpenSave={openSave}
            />
          </Message.Bubble>
        ) : (
          <Message.Bubble>
            <AssistantResponse
              content={responseText}
              sources={attachments}
              onOpenSave={openSave}
            />
          </Message.Bubble>
        )
      ) : null}
      {showActivity ? (
        <RunStatus icon={avatar?.(activity)}>
          {currentActivityLabel(activity, steps)}
        </RunStatus>
      ) : null}
    </Message.View>
  );
});
