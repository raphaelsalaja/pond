import { Button, Dialog, Settings } from "@pond/ui";
import type {
  PondSyncAccountInfo,
  PondSyncQueryInputs,
} from "@shared/pond-sync-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatBytes, formatDate } from "@/shared/lib/format";
import { THIS_DEVICE } from "@/shared/lib/platform";
import { notify } from "@/shared/lib/toast";
import { POND_ACCOUNT_KEY, pondFailureCopy } from "./pond-steps";

function planLine(account: PondSyncAccountInfo): string {
  const { plan } = account;
  switch (plan.status) {
    case "trial":
      return `Free trial until ${formatDate(plan.trialEndsAt)}.`;
    case "active":
      return plan.renewsAt
        ? `Renews ${formatDate(plan.renewsAt)}.`
        : "Your plan is active.";
    case "past_due":
      return "The last payment didn't go through. Update your card to keep syncing.";
    case "expired":
      return "Your trial has ended. Subscribe to keep syncing changes.";
  }
}

/** The Pond Sync account. Storage used changes with each sync, so it's read again after one. */
export function usePondAccount(lastSyncedAt: number | null) {
  return useQuery({
    queryKey: [...POND_ACCOUNT_KEY, lastSyncedAt],
    queryFn: () => window.pond.query("pondSync.account", {}),
    placeholderData: (previous) => previous,
  });
}

/** The signed-in Pond Sync account: who, which plan, and how much it holds. */
export function PondAccountSection({
  syncing,
  account,
}: {
  syncing: boolean;
  account: ReturnType<typeof usePondAccount>;
}) {
  const client = useQueryClient();
  const billing = useMutation({
    mutationFn: async (
      page: PondSyncQueryInputs["pondSync.openBilling"]["page"],
    ) => {
      const result = await window.pond.query("pondSync.openBilling", { page });
      if (!result.ok) throw new Error(pondFailureCopy(result.reason));
    },
    onError: (cause) =>
      notify({
        id: "pond-sync-billing",
        title: "Couldn't Open Billing",
        description: cause.message,
      }),
  });
  const signOut = useMutation({
    mutationFn: () => window.pond.query("pondSync.signOut", {}),
    onSettled: () => client.invalidateQueries({ queryKey: POND_ACCOUNT_KEY }),
  });

  const state = account.data;
  if (!state?.signedIn) return null;
  const info = state.account;
  const manageable = info?.plan.manageable ?? false;
  /** A server with no billing reports a plain active plan, with nothing to buy or manage. */
  const billingAction = manageable
    ? "manage"
    : info && info.plan.status !== "active"
      ? "subscribe"
      : null;

  return (
    <Settings.Section>
      <Settings.List>
        <Settings.Item>
          <Settings.ItemDetails>
            <Settings.ItemTitle>Pond Sync</Settings.ItemTitle>
            <Settings.ItemDescription>
              Signed in as {state.email}.
            </Settings.ItemDescription>
          </Settings.ItemDetails>
          <Settings.ItemControl>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                Dialog.confirm({
                  title: "Sign Out of Pond Sync",
                  description: syncing
                    ? `This Library stops syncing on ${THIS_DEVICE} until you sign in again. Pond Sync keeps its copy.`
                    : `Pond Sync keeps your Libraries. Sign in again to sync on ${THIS_DEVICE}.`,
                  confirmLabel: "Sign Out",
                  confirmVariant: "destructive",
                  onConfirm: async () => {
                    await signOut.mutateAsync();
                  },
                })
              }
            >
              Sign Out
            </Button>
          </Settings.ItemControl>
        </Settings.Item>
        {info ? (
          <>
            <Settings.Item>
              <Settings.ItemDetails>
                <Settings.ItemTitle>Plan</Settings.ItemTitle>
                <Settings.ItemDescription>
                  {planLine(info)}
                </Settings.ItemDescription>
              </Settings.ItemDetails>
              {billingAction ? (
                <Settings.ItemControl>
                  <Button
                    size="sm"
                    variant={
                      billingAction === "manage" ? "secondary" : "primary"
                    }
                    loading={billing.isPending}
                    onClick={() => billing.mutate(billingAction)}
                  >
                    {billingAction === "manage" ? "Manage Plan" : "Subscribe"}
                  </Button>
                </Settings.ItemControl>
              ) : null}
            </Settings.Item>
            <Settings.Item>
              <Settings.ItemDetails>
                <Settings.ItemTitle>Storage</Settings.ItemTitle>
                <Settings.ItemDescription>
                  {formatBytes(info.usedBytes)} of{" "}
                  {formatBytes(info.quotaBytes)} used.
                </Settings.ItemDescription>
              </Settings.ItemDetails>
            </Settings.Item>
          </>
        ) : (
          <Settings.Item>
            <Settings.ItemDetails>
              <Settings.ItemTitle>Plan</Settings.ItemTitle>
              <Settings.ItemDescription>
                {pondFailureCopy(state.error ?? "server_error")}
              </Settings.ItemDescription>
            </Settings.ItemDetails>
            <Settings.ItemControl>
              <Button
                size="sm"
                variant="secondary"
                loading={account.isFetching}
                onClick={() => void account.refetch()}
              >
                Try Again
              </Button>
            </Settings.ItemControl>
          </Settings.Item>
        )}
      </Settings.List>
    </Settings.Section>
  );
}
