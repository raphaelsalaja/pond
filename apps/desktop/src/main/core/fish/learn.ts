import log from "electron-log/main.js";
import { ASSISTANT_MODELS } from "../../../shared/assistant";
import type { Fish } from "../../../shared/fish-contracts";
import { getDb } from "../../db";
import { resolvePaths } from "../../paths";
import { loadModel } from "../agent/adapter";
import { keyFor, parseProvider } from "../agent/keys";
import { connectionFor } from "../agent/provider-models";
import { rememberForExtractor } from "../memory/active-memory";
import type { ExtractionPrompt } from "../memory/extract";
import { runMemoryExtraction } from "../memory/extraction";
import { embedLibraryMemory } from "../memory/library-memory";
import { getPrefs } from "../prefs";
import { listFish } from "./store";

const REPLY_TOKENS = 1500;
const CALL_TIMEOUT_MS = 2 * 60_000;

/**
 * One reply from the model a fish chats with, under the same key checks as
 * its chat. Null when it has no model it may use, so nothing is marked read.
 */
async function generateForFish(
  fish: Fish,
  input: ExtractionPrompt,
): Promise<string | null> {
  const prefs = await getPrefs();
  const provider =
    fish.model?.provider ??
    ASSISTANT_MODELS.find((model) => model.id === prefs.agent.languageModel)
      ?.id;
  const model = ASSISTANT_MODELS.find((entry) => entry.id === provider);
  const agentProvider = provider ? parseProvider(provider) : null;
  if (!model || !agentProvider) return null;
  const apiKey = await keyFor(agentProvider);
  const enabled = prefs.agent.enabledKeys[model.id];
  if (model.needsKey ? !apiKey || enabled === false : enabled !== true) {
    return null;
  }
  const connection = connectionFor(agentProvider, prefs.agent, model.model);
  const languageModel = await loadModel({
    provider: agentProvider,
    model: fish.model?.modelId ?? connection.modelId,
    apiKey,
    baseUrl: connection.baseUrl,
  });
  if (!languageModel) return null;
  const { generateText } = await import("ai");
  const result = await generateText({
    model: languageModel,
    instructions: input.system,
    prompt: input.prompt,
    maxOutputTokens: REPLY_TOKENS,
    abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  return result.text;
}

let learning = false;

/** One extraction run for the open Library, for the fish the person let learn. A slow run is never joined by the next. */
export async function runFishLearning(): Promise<void> {
  if (learning) return;
  learning = true;
  try {
    await learnOnce();
  } finally {
    learning = false;
  }
}

async function learnOnce(): Promise<void> {
  const db = await getDb();
  const report = await runMemoryExtraction({
    db,
    libraryId: resolvePaths().libraryId,
    listFish: () => listFish(),
    generate: generateForFish,
    remember: rememberForExtractor,
    now: () => Date.now(),
  });
  if (report.added + report.observed > 0) embedLibraryMemory(db);
  if (report.calls > 0) log.info("[pond memory] extraction", report);
}
