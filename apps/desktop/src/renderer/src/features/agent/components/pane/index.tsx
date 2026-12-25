import { useChat } from "@ai-sdk/react";
import type { AgentModelOptions } from "@pond/schema";
import { Pane } from "@pond/ui";
import {
  agentModelOptionsFor,
  agentModelOptionsKey,
  runControlsForOptions,
} from "@shared/agent-model-options";
import { ASSISTANT_MODELS } from "@shared/assistant";
import type {
  AssistantActivity,
  AssistantProvider,
  AssistantSource,
} from "@shared/assistant";
import { DEFAULT_FISH_NAME } from "@shared/fish-contracts";
import type { FishColor } from "@shared/fish-contracts";
import { chosenModelId } from "@shared/provider-models";
import { MotionConfig, useReducedMotion } from "motion/react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { assistant, useAssistant } from "@/features/agent/state/assistant";
import type { AssistantState } from "@/features/agent/state/assistant";
import { pondChatSession } from "@/features/agent/state/pond-chat";
import { messageMetadata } from "@/features/agent/state/pond-messages";
import {
  FishMark,
  fishAccent,
  fishMood,
  fish as fishStore,
  useFish,
  useHydrateFish,
} from "@/features/fish";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";
import type { ComposerEditorHandle } from "../composer";
import { Thread } from "../thread";
import { AgentMessage } from "./agent-message";
import { FishChatActions } from "./chat-actions";
import { ChatEvent } from "./chat-event";
import { routineEventText } from "./chat-event/events";
import { ComposeArea } from "./compose-area";
import { RoutineEvents } from "./routine-events";
import { timeBreaks, timeLabel } from "./timeline";
import styles from "./styles.module.css";

export { AgentMessage } from "./agent-message";

interface AgentPersona {
  name: string;
  icon: ReactNode;
  color?: FishColor;
  /** What the fish is doing right now, in this chat or a routine run; null while idle. */
  activity: AssistantActivity | null;
  avatar?: (activity: AssistantActivity) => ReactNode;
}

/** Rolls over at midnight so Today and Yesterday labels stay true while the pane stays open. */
function useToday(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(
      () => setNow(new Date()),
      midnight.getTime() - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}

function AgentPaneContent({
  persona,
  state,
  provider,
  modelId,
  modelOptions,
  patchModel,
  patchModelOptions,
  reduceMotion,
}: {
  persona: AgentPersona;
  state: AssistantState;
  provider: AssistantProvider | "";
  modelId: string;
  modelOptions: AgentModelOptions;
  patchModel: (next: { provider: AssistantProvider; modelId: string }) => void;
  patchModelOptions: (next: AgentModelOptions) => void;
  reduceMotion: boolean;
}) {
  const input = useRef<ComposerEditorHandle>(null);
  const draftKey = `new:${state.fishId}`;
  const chat = pondChatSession(state.chatId ?? draftKey);
  const { messages, status, error: chatError } = useChat({ chat });
  const running =
    status === "submitted" || status === "streaming" || state.busy;
  /** Only messages that first render mid-run pop in, so loaded history and post-run rehydration stay still. */
  const [entering, setEntering] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const unseen = messages.filter((message) => !entering.has(message.id));
  if (unseen.length) {
    const next = new Map(entering);
    for (const message of unseen) {
      next.set(message.id, running);
    }
    setEntering(next);
  }
  const referenceMessage = state.messages.find(
    (message) => message.id === state.referenceMessageId,
  );
  const referenceSources = referenceMessage?.metadata?.sources;
  const [retainedReferenceSources, setRetainedReferenceSources] = useState<
    Array<AssistantSource>
  >([]);
  if (
    referenceSources?.length &&
    referenceSources !== retainedReferenceSources
  ) {
    setRetainedReferenceSources(referenceSources);
  }
  const { attachments, activity, sources, steps } = state;
  const attachedIds = useMemo(
    () => attachments.map((source) => source.id),
    [attachments],
  );
  const live = useMemo(
    () => ({ activity, sources, steps }),
    [activity, sources, steps],
  );
  const lastAssistantId = [...messages]
    .reverse()
    .find((message) => message.role === "assistant")?.id;

  const lastResponse = messages.find(
    (message) => message.id === lastAssistantId,
  );
  const lastMetadata = lastResponse ? messageMetadata(lastResponse) : undefined;
  const reviews = messages.flatMap((message) => {
    if (message.role !== "assistant") return [];
    const changes = messageMetadata(message)?.changes;
    return changes?.length ? [{ messageId: message.id, changes }] : [];
  });
  const pending = reviews.findLast((row) =>
    row.changes.some((change) => change.status === "pending"),
  );
  const stored = new Map(state.messages.map((row) => [row.id, row]));
  const answers = new Map<string, string>();
  for (const { content, metadata } of state.messages) {
    const asked = metadata?.replyToQuestion;
    if (asked && !answers.has(asked)) answers.set(asked, content);
  }
  const requiredAction =
    lastMetadata?.question && lastAssistantId && !answers.has(lastAssistantId)
      ? `${persona.name} needs your answer. Read the latest response to continue.`
      : pending?.messageId === lastAssistantId
        ? `${persona.name} has changes ready for review.`
        : undefined;

  const breaks = timeBreaks(
    messages.map((message) => stored.get(message.id)?.createdAt),
  );
  const now = useToday();

  function focus() {
    input.current?.focus();
  }
  useEffect(() => {
    if (state.focusRequest) requestAnimationFrame(() => input.current?.focus());
  }, [state.focusRequest]);
  const attach = useCallback((added: Array<AssistantSource>) => {
    assistant.attach(added);
    requestAnimationFrame(() => input.current?.focus());
  }, []);
  function submit(content = state.draft) {
    if (!provider || running) return;
    assistant.setDraft(content);
    /** queue sends immediately unless another fish's reply is still running. */
    void assistant.queue(provider, {
      modelId,
      controls: runControlsForOptions(modelOptions),
    });
  }
  function queue(content: string) {
    if (!provider) return;
    assistant.setDraft(content);
    void assistant.queue(provider, {
      modelId,
      controls: runControlsForOptions(modelOptions),
    });
  }
  const regenerate = useCallback(() => {
    if (!provider || running) return;
    void assistant.regenerate(provider, {
      modelId,
      controls: runControlsForOptions(modelOptions),
    });
  }, [provider, running, modelId, modelOptions]);
  const answerQuestion = useCallback(
    async (messageId: string, answer: string) => {
      if (!provider || running) return;
      await assistant.answerQuestion(messageId, answer, provider, {
        modelId,
        controls: runControlsForOptions(modelOptions),
      });
    },
    [provider, running, modelId, modelOptions],
  );

  return (
    <MotionConfig
      reducedMotion={reduceMotion ? "always" : "never"}
      transition={{ type: "spring", duration: 0.22, bounce: 0 }}
    >
      <section
        className={styles.assistant}
        data-reduced-motion={reduceMotion || undefined}
        aria-label={persona.name}
        {...(persona.color ? fishAccent(persona.color) : null)}
      >
        <Pane.Header
          className={styles.header}
          title={<span className={styles["header-name"]}>{persona.name}</span>}
        >
          <FishChatActions />
        </Pane.Header>
        <div className={styles.workspace}>
          <Thread.Conversation
            key={state.chatId ?? draftKey}
            className={styles.body}
            viewportProps={{ className: styles.viewport }}
            composer={
              <ComposeArea
                name={persona.name}
                state={state}
                provider={provider}
                modelId={modelId}
                modelOptions={modelOptions}
                patchModel={patchModel}
                patchModelOptions={patchModelOptions}
                running={running}
                chatError={chatError}
                lastAssistantId={lastAssistantId}
                lastError={lastMetadata?.error}
                requiredAction={requiredAction}
                referencesOpen={Boolean(referenceSources?.length)}
                referenceSources={retainedReferenceSources}
                attachedIds={attachedIds}
                inputRef={input}
                focus={focus}
                attach={attach}
                submit={submit}
                queue={queue}
              />
            }
          >
            {messages.map((message, index) => {
              const metadata = messageMetadata(message);
              const row = stored.get(message.id);
              const at = breaks[index] ? row?.createdAt : undefined;
              const latest = message.id === lastAssistantId;
              const stamp = at ? (
                <time className={styles.time} dateTime={at.toISOString()}>
                  {timeLabel(at, now)}
                </time>
              ) : null;
              if (message.role === "user" && metadata?.routine) {
                return (
                  <Fragment key={message.id}>
                    {stamp}
                    <ChatEvent icon={persona.icon}>
                      {routineEventText(persona.name, metadata.routine)}
                    </ChatEvent>
                  </Fragment>
                );
              }
              return (
                <Fragment key={message.id}>
                  {stamp}
                  <article
                    className={styles.turn}
                    data-role={message.role}
                    aria-label={
                      message.role === "assistant"
                        ? `Response from ${persona.name}`
                        : "Your message"
                    }
                  >
                    <AgentMessage
                      message={message}
                      chatId={state.chatId}
                      live={
                        status === "streaming" &&
                        message.role === "assistant" &&
                        message.id === messages.at(-1)?.id
                          ? live
                          : undefined
                      }
                      sentAttachments={
                        message.role === "user"
                          ? row?.metadata?.attachments
                          : undefined
                      }
                      questionAnswer={answers.get(message.id)}
                      questionDisabled={state.busy || state.loading || !latest}
                      busy={state.busy}
                      provider={provider || ASSISTANT_MODELS[0].id}
                      attachedIds={attachedIds}
                      attach={attach}
                      entering={entering.get(message.id) ?? false}
                      onAnswer={answerQuestion}
                      onRegenerate={
                        latest && !running && provider ? regenerate : undefined
                      }
                      avatar={persona.avatar}
                    />
                  </article>
                  {message.role === "assistant" &&
                  metadata?.routineEvents?.length ? (
                    <RoutineEvents events={metadata.routineEvents} />
                  ) : null}
                </Fragment>
              );
            })}
          </Thread.Conversation>
        </div>
      </section>
    </MotionConfig>
  );
}

export function AgentPane() {
  const state = useAssistant();
  useHydrateFish();
  const fish = useFish(state.fishId);
  const color = fish?.color;
  const species = fish?.species;
  const avatar = useMemo(
    () =>
      color && species
        ? (activity: AssistantActivity) => (
            <FishMark
              color={color}
              species={species}
              activity={activity}
              mood="busy"
              size={18}
            />
          )
        : undefined,
    [color, species],
  );
  const persona: AgentPersona = {
    name: fish?.name ?? DEFAULT_FISH_NAME,
    color: fish?.color,
    activity: fish?.activity ?? null,
    icon: fish ? (
      <FishMark
        color={fish.color}
        species={fish.species}
        activity={fish.activity}
        mood={fishMood(fish)}
      />
    ) : null,
    avatar,
  };
  const [prefs, patchPrefs] = usePrefs("agent");
  const [preferences] = usePrefs("preferences");
  const systemReducedMotion = useReducedMotion();
  const reduceMotion =
    preferences.reduceMotion === "always" ||
    (preferences.reduceMotion !== "never" && Boolean(systemReducedMotion));
  const fishModel = fish?.model ?? null;
  const provider =
    fishModel?.provider ??
    ASSISTANT_MODELS.find((model) => model.id === prefs.languageModel)?.id ??
    "";
  const modelId = fishModel
    ? fishModel.modelId
    : provider
      ? chosenModelId(provider, prefs)
      : "";
  const modelOptions = agentModelOptionsFor(
    prefs.modelOptions,
    provider,
    modelId,
  );
  return (
    <AgentPaneContent
      persona={persona}
      state={state}
      provider={provider}
      modelId={modelId}
      modelOptions={modelOptions}
      patchModel={(next) => {
        if (fish && fishModel) {
          void fishStore
            .update(fish.id, { model: next })
            .catch((cause: unknown) =>
              notify({
                id: "fish-model",
                title: `Couldn't change ${fish.name}'s model`,
                description: errorCopy(cause, "Try again."),
              }),
            );
          return;
        }
        const update: Partial<typeof prefs> = {
          languageModel: next.provider,
          modelIds: { ...prefs.modelIds, [next.provider]: next.modelId },
        };
        if (next.provider === "ollama") {
          update.ollamaModelId = next.modelId;
        }
        if (next.provider === "lmstudio") {
          update.lmstudioModelId = next.modelId;
        }
        void patchPrefs(update);
      }}
      patchModelOptions={(next) => {
        if (!provider || !modelId) {
          return;
        }
        void patchPrefs({
          modelOptions: {
            ...prefs.modelOptions,
            [agentModelOptionsKey(provider, modelId)]: next,
          },
        });
      }}
      reduceMotion={reduceMotion}
    />
  );
}
