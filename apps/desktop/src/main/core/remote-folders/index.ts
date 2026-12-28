import type { RemoteFolder } from "@pond/schema/db";
import { shell } from "electron";
import log from "electron-log/main.js";
import { messages } from "../../../shared/i18n";
import { deleteSecret, getSecret, setSecret } from "../../keychain";
import { escapeText } from "../../lib/escape-html";
import { createGoogleAuth, googleClientFromEnv } from "./google-auth";
import { googleDriveClient } from "./google-drive";
import { icloudAlbumClient } from "./icloud-album";
import type { RemoteFolderClient } from "./types";

const t = messages("dialogs");

const GOOGLE_TOKENS = "google-drive-tokens";

function page(text: string): string {
  return `<!doctype html><meta charset="utf-8"><title>Pond</title><body style="font: 16px system-ui; margin: 20vh auto; max-width: 28em; text-align: center">${escapeText(text)}`;
}

/** Pond runs Google sign-in only when `POND_GOOGLE_CLIENT_ID` names the app Google knows it as. */
export const googleAuth = createGoogleAuth({
  client: () => googleClientFromEnv(process.env),
  readTokens: () => getSecret(GOOGLE_TOKENS),
  writeTokens: (value) =>
    value ? setSecret(GOOGLE_TOKENS, value) : deleteSecret(GOOGLE_TOKENS),
  openExternal: (url) => shell.openExternal(url),
  warn: (message, cause) => log.warn(message, cause),
  donePage: (ok) =>
    page(ok ? t("googleSignedInMessage") : t("googleSignInStoppedMessage")),
});

export function remoteFolderClient(remote: RemoteFolder): RemoteFolderClient {
  return remote.kind === "icloud-album"
    ? icloudAlbumClient(remote)
    : googleDriveClient(remote, googleAuth);
}
