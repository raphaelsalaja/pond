import { Dialog, Tooltip } from "@pond/ui";
import type { ShellHint } from "@shared/shell-hint";
import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { ConversionDialogHost } from "@/features/library/components/conversion-dialog/host";
import { FolderPickerHost } from "@/features/library/components/folder-picker";
import { LibrarySwitchCover } from "@/features/library/components/library-switch-cover";
import { RenameDialogHost } from "@/features/library/components/rename-dialog/host";
import { UpdateDialog } from "@/features/settings/components/update-dialog";
import { usePrefs } from "@/shared/state/prefs";
import type { PondApi } from "../../../preload";
import { ExtensionCaptureToast } from "../features/captures/effects/extension-capture-toast";
import { EnrichmentSweep } from "../features/enrichment/effects/enrichment-sweep";
import { useHydrateFolders } from "../features/library/state/folders";
import { startViewUrlSync } from "../features/library/state/view-url";
import { syncPrimaryFromSearch } from "../features/saves/lib/save-nav";
import { ThemeApplier } from "../features/settings/effects/theme-applier";
import { UiSounds } from "../features/settings/effects/ui-sounds";
import { RefreshBlockedToast } from "../features/sources/effects/refresh-blocked-toast";
import { SyncStatusBridge } from "../features/sources/effects/sync-status-bridge";
import { routeTree } from "../routeTree.gen";
import { ToastHost } from "../shared/components/toast-host";
import { setAppRouter } from "../shared/lib/app-router";
import { resumeAfterInterfaceLocale } from "../shared/lib/interface-locale";
import { libraryScopedKey } from "../shared/lib/library-scope";
import { BootScreen } from "./components/boot-screen";
import { ErrorBoundary } from "./components/error-boundary";
import { ErrorScreen } from "./components/error-screen";
import { FishIntroDialog } from "./components/fish-intro-dialog";
import { SetupHost } from "./components/setup";
import { SupportDialog } from "./components/support-dialog";
import { WhatsNewDialog } from "./components/whats-new-dialog";
import { AgentLibraryBridge } from "./effects/agent-library-bridge";
import { DecodedImageRelease } from "./effects/decoded-image-release";
import { FishOpenBridge } from "./effects/fish-open-bridge";
import { InterfaceLocaleBridge } from "./effects/interface-locale-bridge";
import { MachinePace } from "./effects/machine-pace";
import { MenuRecentsBridge } from "./effects/menu-recents-bridge";
import "./effects/save-library-bridge";

const DuplicateReviewHost = lazy(() =>
  import("@/features/library/components/duplicate-review").then((module) => ({
    default: module.DuplicateReviewHost,
  })),
);
const OrganizationReviewHost = lazy(() =>
  import("@/features/library/components/smart-collection-review").then(
    (module) => ({ default: module.OrganizationReviewHost }),
  ),
);
declare global {
  interface Window {
    pond: PondApi;
    __pondShell?: ShellHint;
  }
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof buildRouter>;
  }
}

const LAST_PATH_KEY = libraryScopedKey("pond:lastPath");
const STARTUP_PAGE_KEY = "pond:startupPage";

const STARTUP_ROUTES: ReadonlyMap<string, string> = new Map([
  ["library", "/"],
  ["sources", "/sources"],
  ["trash", "/trash"],
]);

function readStored(key: string): string | null {
  if (!("localStorage" in globalThis)) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function initialPath(): string {
  const resume = resumeAfterInterfaceLocale();
  if (resume) return resume;
  const startup = readStored(STARTUP_PAGE_KEY) ?? "continue";
  if (startup === "settings") return "/settings/general";
  const startupRoute = STARTUP_ROUTES.get(startup);
  if (startup !== "continue" && startupRoute) return startupRoute;
  const last = readStored(LAST_PATH_KEY) || "/";
  if (last.startsWith("/dev")) return "/";
  return last;
}

function buildRouter(entry: string) {
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [entry] }),
    defaultPreload: "intent",
    defaultErrorComponent: ({ error, reset }) => (
      <ErrorScreen error={error} reset={reset} />
    ),
  });
}

function AppContent() {
  const [router] = useState(() => {
    const next = buildRouter(initialPath());
    setAppRouter(next);
    return next;
  });

  useEffect(() => {
    const unsub = router.subscribe("onResolved", () => {
      const loc = router.state.location;
      try {
        localStorage.setItem(LAST_PATH_KEY, loc.href);
      } catch {
        /** Storage can be full or disabled; the next launch then opens the default page. */
      }
      syncPrimaryFromSearch(loc.search);
      setAppRouter(router);
    });
    return unsub;
  }, [router]);

  /** Runs before paint so the first grid frame already shows the restored search and filters. */
  useLayoutEffect(() => startViewUrlSync(router), [router]);

  useEffect(() => {
    setAppRouter(router);
    syncPrimaryFromSearch(router.state.location.search);
  }, [router]);

  return <RouterProvider router={router} />;
}

export function App() {
  return <LibraryApp />;
}

function LibraryApp() {
  useHydrateFolders();

  const [windowPrefs] = usePrefs("window");
  const startupPage = windowPrefs?.startupPage;
  useEffect(() => {
    if (!startupPage) return;
    try {
      localStorage.setItem(STARTUP_PAGE_KEY, startupPage);
    } catch {
      /** Storage can be full or disabled; the next launch then falls back to Continue. */
    }
  }, [startupPage]);
  useEffect(
    () =>
      window.pond.onFullScreenChange((fullScreen) =>
        document.documentElement.toggleAttribute(
          "data-full-screen",
          fullScreen,
        ),
      ),
    [],
  );

  const queryClient = useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      }),
    [],
  );

  return (
    <MotionConfig reducedMotion="user">
      <HotkeysProvider
        defaultOptions={{
          hotkey: { ignoreInputs: true },
          hotkeySequence: { ignoreInputs: true },
        }}
      >
        <QueryClientProvider client={queryClient}>
          <Tooltip.Provider>
            <Dialog.PortalProvider>
              <MachinePace />
              <InterfaceLocaleBridge />
              <ThemeApplier />
              <UiSounds />
              <MenuRecentsBridge />
              <AgentLibraryBridge />
              <FishOpenBridge />
              <SyncStatusBridge />
              <ExtensionCaptureToast />
              <RefreshBlockedToast />
              <EnrichmentSweep />
              <BootScreen />
              <SetupHost />
              <ErrorBoundary>
                <AppContent />
              </ErrorBoundary>
              <DecodedImageRelease />
              <Dialog.Host />
              <FolderPickerHost />
              <RenameDialogHost />
              <Suspense fallback={null}>
                <DuplicateReviewHost />
                <OrganizationReviewHost />
              </Suspense>
              <ConversionDialogHost />
              <UpdateDialog />
              <WhatsNewDialog />
              <SupportDialog />
              <FishIntroDialog />
              <ToastHost />
              <LibrarySwitchCover />
            </Dialog.PortalProvider>
          </Tooltip.Provider>
        </QueryClientProvider>
      </HotkeysProvider>
    </MotionConfig>
  );
}
