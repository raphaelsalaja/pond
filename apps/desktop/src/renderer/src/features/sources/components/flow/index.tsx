import { Dialog } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import type { CSSProperties, JSX } from "react";
import { ConnectGlow } from "@/features/sources/components/flow/connect/glow";
import { MymindConnectPage } from "@/features/sources/components/flow/connect/mymind";
import {
  ConnectActions,
  ConnectWaitSection,
} from "@/features/sources/components/flow/connect/wait";
import {
  WatchTargetRoot,
  WatchTargetSection,
  WatchTargetSubmit,
} from "@/features/sources/components/flow/watch/target";
import { getSourceDef } from "@/features/sources/lib/registry";
import {
  connectFlow,
  useConnectSource,
} from "@/features/sources/state/connect-flow";
import {
  mymindConnectFlow,
  useMymindConnectSession,
} from "@/features/sources/state/mymind-connect-flow";
import {
  sourceFlow,
  useSourceFlowDepth,
  useSourceFlowPage,
} from "@/features/sources/state/source-flow";
import type { SourceFlowPage } from "@/features/sources/state/source-flow";
import { useWatchSource, watchFlow } from "@/features/sources/state/watch-flow";

const t = messages("sources");

const PAGES = {
  "connect-wait": ConnectWaitSection,
  "watch-target": WatchTargetSection,
} satisfies Record<
  Exclude<SourceFlowPage, "connect-mymind">,
  () => JSX.Element | null
>;

const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

function usePageTitle(page: SourceFlowPage): string {
  const connectingSource = useConnectSource();
  const watchSource = useWatchSource();

  switch (page) {
    case "connect-mymind":
      return t("connectMymindTitle");
    case "connect-wait":
      return connectingSource
        ? t("connectionRequestTitle")
        : t("addConnectionTitle");
    case "watch-target":
      return watchSource
        ? watchSource === "web"
          ? t("watchRssTitle")
          : t("watchOnSourceTitle", {
              source: getSourceDef(watchSource).label,
            })
        : t("newWatchLabel");
  }
}

export function SourceFlowHost() {
  const mymindSession = useMymindConnectSession();
  const activePage = useSourceFlowPage();
  const activeDepth = useSourceFlowDepth();
  const open = activePage !== null;
  const [presentation, setPresentation] = useState({
    page: activePage,
    depth: activeDepth,
  });
  /** Base UI needs the popup mounted through its exit to release the portal. */
  if (
    activePage &&
    (activePage !== presentation.page || activeDepth !== presentation.depth)
  ) {
    setPresentation({ page: activePage, depth: activeDepth });
  }
  const page = activePage ?? presentation.page;
  const depth = open ? activeDepth : presentation.depth;
  const title = usePageTitle(page ?? "connect-wait");
  const Page = page && page !== "connect-mymind" ? PAGES[page] : null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        sourceFlow.close();
        connectFlow.clear();
        mymindConnectFlow.clear();
        watchFlow.clear();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        {page ? (
          <Dialog.Popup pageId={page} depth={depth}>
            {page === "connect-mymind" ? (
              <MymindConnectPage
                key={mymindSession.revision}
                accountId={mymindSession.accountId}
                active={open}
              />
            ) : Page ? (
              <>
                {page === "connect-wait" ? <ConnectGlow /> : null}
                <WatchTargetRoot>
                  <Dialog.Header data-empty>
                    <Dialog.Title style={visuallyHidden}>{title}</Dialog.Title>
                  </Dialog.Header>
                  <Dialog.Viewport>
                    <Page />
                  </Dialog.Viewport>
                  <Dialog.Footer>
                    {page === "connect-wait" ? (
                      <ConnectActions />
                    ) : (
                      <>
                        <Dialog.Cancel />
                        <WatchTargetSubmit />
                      </>
                    )}
                  </Dialog.Footer>
                </WatchTargetRoot>
              </>
            ) : null}
          </Dialog.Popup>
        ) : null}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
