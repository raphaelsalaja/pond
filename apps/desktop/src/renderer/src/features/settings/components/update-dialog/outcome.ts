import { UpdateOutcomeSchema } from "@shared/update-notice";
import type { UpdateOutcome } from "@shared/update-notice";
import { notify } from "@/shared/lib/toast";
import type { NotifyOptions } from "@/shared/lib/toast";
import { requestUpdateCheck } from "./session";

const TOAST_ID = "update-outcome";

export function updateOutcomeToast(outcome: UpdateOutcome): NotifyOptions {
  if (outcome.result === "installed") {
    return {
      id: TOAST_ID,
      title: `Updated to Pond ${outcome.version}`,
      status: "success",
      timeout: 5000,
    };
  }
  return {
    id: TOAST_ID,
    title: `Couldn't Install Pond ${outcome.version}`,
    description: `Pond is still on ${outcome.previous}. Check for updates to try again.`,
    status: "error",
    timeout: 0,
    action: { label: "Try Again", onClick: () => requestUpdateCheck() },
  };
}

interface OutcomeDependencies {
  lastInstall(): Promise<UpdateOutcome | null>;
  notify(options: NotifyOptions): void;
}

const defaultDependencies: OutcomeDependencies = {
  lastInstall: async () => {
    const parsed = UpdateOutcomeSchema.nullable().safeParse(
      await window.pond.query("updates.lastInstall", {}),
    );
    return parsed.success ? parsed.data : null;
  },
  notify: (options) => {
    notify(options);
  },
};

/** Confirms the update the last restart installed, or says it didn't take. Main answers once per launch. */
export async function announceUpdateOutcome(
  dependencies: OutcomeDependencies = defaultDependencies,
): Promise<void> {
  try {
    const outcome = await dependencies.lastInstall();
    if (outcome) dependencies.notify(updateOutcomeToast(outcome));
  } catch {
    /** The confirmation is a courtesy; a failed lookup skips it. */
  }
}
