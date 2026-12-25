import type { ModelProcessResponse } from "./contract";

/** Sends what `run` returns, or why it failed, back to the main process. */
export async function answerRequest<Result>(
  id: number,
  run: () => Promise<Result>,
): Promise<void> {
  let response: ModelProcessResponse<Result>;
  try {
    response = { id, ok: true, result: await run() };
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause);
    response = { id, ok: false, error };
  }
  process.parentPort.postMessage(response);
}
