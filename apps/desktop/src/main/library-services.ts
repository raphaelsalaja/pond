/** Background work bound to the open Library. Launch starts it once; a Library switch stops it and starts it again. */
import log from "electron-log/main.js";
import { registerSyncActionListener } from "./core/executor";
import { currentLibrary, inOpenLibrary } from "./core/open-library";
import { UNBOUND_LIBRARY_ID } from "./lib/library-id";
import { labelWork } from "./lib/main-thread-work";
import { libraryId, libraryRoot } from "./paths";

let generation = 0;
let stopDisplacementWatch: (() => void) | null = null;
let stopMediaWarmer: (() => void) | null = null;
let stopFingerprintWorker: (() => void) | null = null;
let stopDocumentTextWorker: (() => void) | null = null;
let stopTextEmbeddingWorker: (() => void) | null = null;
let stopLibraryWatch: (() => void) | null = null;
let fingerprintKickRegistered = false;

export function watchLibraryFolder(): void {
  const current = generation;
  void import("./core/library-displacement")
    .then((module) => {
      if (current !== generation) {
        return;
      }
      stopDisplacementWatch?.();
      stopDisplacementWatch = module.startLibraryDisplacementWatch();
    })
    .catch((cause: unknown) =>
      log.warn("[pond] library displacement watch failed to start", cause),
    );

  if (process.platform === "darwin" && !process.env.POND_SANDBOX) {
    void import("./core/library-folder-icon")
      .then((module) => module.applyLibraryFolderIcon(libraryRoot()))
      .catch((cause: unknown) =>
        log.warn("[pond] library folder icon failed", cause),
      );
  }
}

/**
 * Starts the open Library's background work inside that Library. Everything it starts, and
 * all that work awaits or schedules, keeps this Library: a step that outlives a switch
 * finds its own index closed and stops, and never reaches the Library that opens next.
 */
export function startLibraryBackgroundWork(
  work: () => Promise<void> = startInLibrary,
): Promise<void> {
  return inOpenLibrary(work);
}

async function startInLibrary(): Promise<void> {
  const current = generation;
  const live = () => current === generation;
  const [
    scanModule,
    mediaModule,
    enrichmentModule,
    fingerprintModule,
    documentTextModule,
    textEmbeddingModule,
    assetModule,
  ] = await Promise.all([
    import("./core/scan"),
    import("./core/media-warm/service"),
    import("./core/enrichment-sidecar"),
    import("./core/duplicates/fingerprint-worker"),
    import("./core/document-text/document-text-worker"),
    import("./core/text-embedding/text-embedding-service"),
    import("./core/duplicates/asset-index"),
  ]);
  if (!live()) {
    return;
  }
  stopMediaWarmer = mediaModule.stopMediaWarmer;
  stopFingerprintWorker = fingerprintModule.stopFingerprintWorker;
  stopDocumentTextWorker = documentTextModule.stopDocumentTextWorker;
  stopTextEmbeddingWorker = textEmbeddingModule.stopTextEmbeddingWorker;
  if (!fingerprintKickRegistered) {
    fingerprintKickRegistered = true;
    registerSyncActionListener((action) => {
      if (assetModule.changesAssets(action)) {
        fingerprintModule.kickFingerprintWorker();
        documentTextModule.kickDocumentTextWorker();
      }
      /** Any edit can change the words a Save's vector was built from. */
      if (action.modelName === "save" && action.action !== "D") {
        /** A change the scan read from the Library's files was made on another computer. */
        textEmbeddingModule.kickTextEmbeddingWorker(
          action.modelId,
          action.actorReason === "library-scan" ? "synced" : "changed",
        );
      }
    });
  }

  const step =
    (label: string, run: () => Promise<void>) => async (): Promise<void> => {
      if (!live()) {
        return;
      }
      await labelWork(label, run).catch((cause: unknown) =>
        log.warn(`[pond] ${label} failed`, cause),
      );
    };

  /**
   * Makes the Saves a phone asked for in the Library folder, such as one in iCloud Drive that
   * the phone writes to directly. A Library synced through a bucket gets them after each sync too.
   */
  const phoneRequests = step("library:requests", async () => {
    const [{ processRequests }, { requestHandlers }] = await Promise.all([
      import("./core/library-sync/requests"),
      import("./core/library-sync/request-handlers"),
    ]);
    await processRequests(libraryRoot(), requestHandlers);
  });

  /** Starts before the full scan, so a record that changes while it walks is read again. */
  await import("./core/scan").then((module) => {
    if (!live()) return;
    stopLibraryWatch?.();
    stopLibraryWatch = module.watchLibraryChanges(
      libraryRoot(),
      () => {
        void phoneRequests();
      },
      /** A vector another computer built has arrived, so its Save needn't wait for one built here. */
      (saveIds) => {
        for (const id of saveIds) {
          textEmbeddingModule.kickTextEmbeddingWorker(id, "vector");
        }
      },
    );
  });
  void phoneRequests();

  void scanModule
    .reconcileLibrary()
    .catch((cause: unknown) => {
      /** Opening another Library stops this scan on purpose. */
      if (live()) log.warn("[pond] scan failed", cause);
    })
    .finally(() => {
      if (!live()) {
        return;
      }
      mediaModule.startMediaWarmer();
      documentTextModule.startDocumentTextWorker();
      textEmbeddingModule.startTextEmbeddingWorker();
      void fingerprintModule
        .startFingerprintWorker()
        .catch((cause: unknown) =>
          log.warn("[pond] fingerprint worker failed", cause),
        );
    })
    .then(
      step("archive backfill", async () => {
        const module = await import("./core/refresh/archive-backfill");
        await module.startArchiveBackfill("launch");
      }),
    )
    .then(() => {
      /** Renders cards one at a time, so the backfills after it don't wait on it. */
      void step("post card backfill", async () => {
        const module = await import("./core/refresh/threads-card-backfill");
        await module.startThreadsCardBackfill();
      })();
    })
    .then(
      step("profile card backfill", async () => {
        const module = await import("./core/refresh/profile-card-backfill");
        await module.startProfileCardBackfill();
      }),
    )
    .then(
      step("source icon backfill", async () => {
        const module = await import("./core/refresh/source-icon-backfill");
        await module.backfillSourceIcons();
      }),
    )
    .then(
      step("YouTube Short poster repair", async () => {
        const module =
          await import("./core/refresh/youtube-short-poster-repair");
        await module.repairYoutubeShortPosters();
      }),
    )
    .then(
      step("article backfill", async () => {
        const module = await import("./core/refresh/article-backfill");
        await module.startArticleBackfill();
      }),
    )
    .then(
      step("media cover backfill", async () => {
        const module = await import("./core/refresh/media-cover-backfill");
        await module.startMediaCoverBackfill();
      }),
    )
    .then(
      step("artifact retry", async () => {
        const module = await import("./core/refresh/artifact-retry");
        await module.retryFailedArtifacts();
      }),
    );
  void import("./core/library-sync/runtime")
    .then(({ librarySync }) => {
      const id = libraryId();
      if (!live() || id === UNBOUND_LIBRARY_ID) return;
      return librarySync.start(libraryRoot(), id);
    })
    .catch((cause: unknown) =>
      log.warn("[pond] library sync failed to start", cause),
    );
  void import("./core/rules/service")
    .then((module) => (live() ? module.startRules() : undefined))
    .catch((cause: unknown) => log.warn("[pond] rules failed to start", cause));
  void labelWork("enrichment sidecar backfill", async () => {
    /** The Library is read once, here: the backfill stays with it. */
    await enrichmentModule.backfillEnrichmentSidecars(await currentLibrary());
  }).catch((cause: unknown) =>
    log.warn("[pond] enrichment sidecar backfill failed", cause),
  );
}

export function stopLibraryBackgroundWork(): void {
  generation += 1;
  void import("./core/rules/service").then((module) => module.stopRules());
  void import("./core/library-sync/runtime").then(({ librarySync }) =>
    librarySync.stop(),
  );
  stopMediaWarmer?.();
  stopFingerprintWorker?.();
  stopDocumentTextWorker?.();
  stopTextEmbeddingWorker?.();
  stopDisplacementWatch?.();
  stopDisplacementWatch = null;
  stopLibraryWatch?.();
  stopLibraryWatch = null;
}
