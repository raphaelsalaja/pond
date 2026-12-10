import type {
  OkResult,
  ReasonFailure,
} from "../../shared/query-contracts-shared";
import type { UpdateNotice } from "../../shared/update-notice";
import { describeUpdateError } from "./update-errors";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export interface UpdatePreferences {
  autoInstall: boolean;
}

export interface UpdaterPort {
  autoDownload(): boolean;
  setAutoDownload(value: boolean): void;
  setAutoInstallOnQuit(value: boolean): void;
  onAvailable(listener: (version: string) => void): void;
  onNotAvailable(listener: () => void): void;
  onError(listener: (error: Error) => void): void;
  onDownloaded(listener: (version: string) => void): void;
  onProgress(listener: (percent: number) => void): void;
  /** `download` is the background download a check starts when automatic downloads are on. */
  check(): Promise<{ version?: string; download?: Promise<unknown> } | null>;
  download(): Promise<void>;
  /** May resolve before `quitAndInstall` runs, so the caller can reply first. */
  install(): void | Promise<void>;
}

export interface UpdaterDependencies {
  isPackaged(): boolean;
  loadUpdater(): Promise<UpdaterPort>;
  loadPreferences(): Promise<UpdatePreferences>;
  publish(notice: UpdateNotice): void;
  /** Remembers a finished download so the next launch can say whether it installed. */
  recordDownloaded(version: string): void;
  scheduleTimeout(callback: () => void, delay: number): void;
  scheduleInterval(callback: () => void, delay: number): void;
  info(message: string, value?: string): void;
  warn(message: string, error: Error): void;
}

function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error("Unknown updater error");
}

export function createUpdaterCoordinator(dependencies: UpdaterDependencies) {
  let latestNotice: UpdateNotice | null = null;
  let publishedPercent = -1;
  /** Never cleared: a later check that finds nothing does not withdraw an update that is already staged. */
  let downloadedVersion: string | null = null;

  function publish(notice: UpdateNotice): void {
    latestNotice = notice;
    dependencies.publish(notice);
  }

  function publishDownloading(): void {
    if (latestNotice?.phase !== "available") return;
    if (latestNotice.downloading) return;
    publishedPercent = -1;
    publish({
      phase: "available",
      version: latestNotice.version,
      downloading: true,
    });
  }

  /** electron-updater only emits `error` when a download fails, so without this the notice stays on Downloading. */
  function publishDownloadFailed(error: string): void {
    if (latestNotice?.phase !== "available") return;
    publishedPercent = -1;
    publish({
      phase: "available",
      version: latestNotice.version,
      downloading: false,
      error,
    });
  }

  function watchDownload(pending: Promise<unknown> | undefined): void {
    pending?.catch((cause: unknown) => {
      const error = asError(cause);
      dependencies.warn("[pond updater] download failed", error);
      publishDownloadFailed(describeUpdateError(error, "download"));
    });
  }

  async function runCheck(
    updater: UpdaterPort,
  ): Promise<{ version?: string } | null> {
    const result = await updater.check();
    watchDownload(result?.download);
    return result ? { version: result.version } : null;
  }

  /** electron-updater reports many times a second; broadcast only whole-percent steps. */
  function publishProgress(percent: number): void {
    if (latestNotice?.phase !== "available") return;
    const step = Math.floor(Math.min(Math.max(percent, 0), 100));
    if (step === publishedPercent) return;
    publishedPercent = step;
    publish({
      phase: "available",
      version: latestNotice.version,
      downloading: true,
      progress: step / 100,
    });
  }

  async function applyPrefsTo(updater: UpdaterPort): Promise<void> {
    const { autoInstall } = await dependencies.loadPreferences();
    updater.setAutoDownload(autoInstall);
  }

  async function applyPrefs(): Promise<void> {
    if (!dependencies.isPackaged()) return;
    await applyPrefsTo(await dependencies.loadUpdater());
  }

  async function start(): Promise<void> {
    const updater = await dependencies.loadUpdater();
    updater.setAutoInstallOnQuit(true);
    try {
      await applyPrefsTo(updater);
    } catch (error) {
      updater.setAutoDownload(false);
      dependencies.warn(
        "[pond updater] prefs apply failed",
        error instanceof Error ? error : new Error("Unknown updater error"),
      );
    }

    updater.onAvailable((version) => {
      dependencies.info("[pond updater] update available", version);
      /** Every check emits this again, even for a build that is already downloaded or downloading. */
      if (downloadedVersion === version) return;
      if (
        latestNotice?.phase === "available" &&
        latestNotice.version === version &&
        latestNotice.downloading
      ) {
        return;
      }
      publishedPercent = -1;
      publish({
        phase: "available",
        version,
        downloading: updater.autoDownload(),
      });
    });
    updater.onNotAvailable(() => {
      if (latestNotice?.phase !== "downloaded") latestNotice = null;
      dependencies.info("[pond updater] no update");
    });
    updater.onError((error) => {
      dependencies.warn("[pond updater] error", error);
    });
    updater.onDownloaded((version) => {
      const first = downloadedVersion !== version;
      downloadedVersion = version;
      dependencies.info("[pond updater] downloaded", version);
      if (first) dependencies.recordDownloaded(version);
      publish({ phase: "downloaded", version });
    });
    updater.onProgress(publishProgress);

    dependencies.scheduleTimeout(() => {
      void runCheck(updater).catch((cause: unknown) => {
        dependencies.warn(
          "[pond updater] startup check failed",
          asError(cause),
        );
      });
    }, 2000);
    dependencies.scheduleInterval(() => {
      void runCheck(updater).catch((cause: unknown) => {
        dependencies.warn(
          "[pond updater] scheduled check failed",
          asError(cause),
        );
      });
    }, SIX_HOURS_MS);
  }

  function currentNotice(): UpdateNotice | null {
    return latestNotice;
  }

  function installsOnQuit(): boolean {
    return downloadedVersion !== null;
  }

  async function download(): Promise<OkResult | ReasonFailure<"dev_build">> {
    if (!dependencies.isPackaged()) return { ok: false, reason: "dev_build" };
    try {
      const updater = await dependencies.loadUpdater();
      publishDownloading();
      await updater.download();
      return { ok: true };
    } catch (cause) {
      const failure = asError(cause);
      dependencies.warn("[pond updater] download failed", failure);
      const error = describeUpdateError(failure, "download");
      publishDownloadFailed(error);
      return { ok: false, error };
    }
  }

  async function install(): Promise<OkResult | ReasonFailure<"dev_build">> {
    if (!dependencies.isPackaged()) return { ok: false, reason: "dev_build" };
    try {
      const updater = await dependencies.loadUpdater();
      await updater.install();
      return { ok: true };
    } catch (cause) {
      const failure = asError(cause);
      dependencies.warn("[pond updater] install failed", failure);
      return { ok: false, error: describeUpdateError(failure, "install") };
    }
  }

  async function checkNow(): Promise<
    OkResult<{ version?: string }> | ReasonFailure<"dev_build">
  > {
    if (!dependencies.isPackaged()) return { ok: false, reason: "dev_build" };
    try {
      const updater = await dependencies.loadUpdater();
      const result = await runCheck(updater);
      return { ok: true, version: result?.version };
    } catch (cause) {
      const failure = asError(cause);
      dependencies.warn("[pond updater] check failed", failure);
      return { ok: false, error: describeUpdateError(failure, "check") };
    }
  }

  return {
    applyPrefs,
    checkNow,
    currentNotice,
    download,
    install,
    installsOnQuit,
    start,
  };
}
