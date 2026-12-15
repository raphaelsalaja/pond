import type {
  EmptyInput,
  OkResult,
  ReasonResult,
} from "./query-contracts-shared";

/** Why a Pond Sync request didn't work. */
export type PondSyncFailure =
  | "bad_email"
  | "too_soon"
  | "code_wrong"
  | "code_expired"
  | "too_many_attempts"
  | "signed_out"
  | "already_subscribed"
  | "no_subscription"
  | "billing_unavailable"
  | "unreachable"
  | "server_error";

export type PondSyncPlanStatus = "trial" | "active" | "past_due" | "expired";

export interface PondSyncPlan {
  status: PondSyncPlanStatus;
  canWrite: boolean;
  trialEndsAt: string;
  renewsAt: string | null;
  /** True once there's a subscription to change or cancel. */
  manageable: boolean;
}

export interface PondSyncAccountInfo {
  email: string;
  plan: PondSyncPlan;
  usedBytes: number;
  quotaBytes: number;
}

export type PondSyncAccountState =
  /** `server` is null when there is no Pond Sync server to sign in to. */
  | { signedIn: false; server: string | null }
  | {
      signedIn: true;
      server: string;
      email: string;
      /** Null when the account couldn't be read, such as while offline. */
      account: PondSyncAccountInfo | null;
      error: PondSyncFailure | null;
    };

/** A Library kept in Pond Sync. The server can't read its name, so it shows by date and size. */
export interface PondSyncLibrarySummary {
  id: string;
  createdAt: string;
  updatedAt: string;
  usedBytes: number;
}

export interface PondSyncQueryInputs {
  "pondSync.account": EmptyInput;
  "pondSync.requestCode": { email: string };
  "pondSync.signIn": { email: string; code: string };
  "pondSync.signOut": EmptyInput;
  "pondSync.openBilling": { page: "subscribe" | "manage" };
  "pondSync.libraries": EmptyInput;
}

export interface PondSyncQueryResults {
  "pondSync.account": PondSyncAccountState;
  "pondSync.requestCode": ReasonResult<PondSyncFailure>;
  "pondSync.signIn": ReasonResult<PondSyncFailure>;
  "pondSync.signOut": OkResult;
  "pondSync.openBilling": ReasonResult<PondSyncFailure>;
  "pondSync.libraries": ReasonResult<
    PondSyncFailure,
    {
      libraries: Array<PondSyncLibrarySummary>;
      /** The open Library's id, so it can be told apart from the others. */
      openLibrary: string | null;
    }
  >;
}
