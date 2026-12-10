import { z } from "zod";

export type UpdateStep = "check" | "download" | "install";

/** Chromium `net::` codes and Node socket codes that mean the update server was out of reach. */
const UNREACHABLE =
  /\b(?:ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_[A-Z_]+|ERR_TIMED_OUT|ERR_PROXY_CONNECTION_FAILED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ENETDOWN)\b/;

const NO_SPACE = /\bENOSPC\b/;

const UNREACHABLE_MESSAGE =
  "Pond couldn't reach the update server. Check your internet connection and try again.";

const NO_SPACE_MESSAGE =
  "There isn't enough disk space for the update. Free up some space and try again.";

const FALLBACK = {
  check: "Couldn't check for updates. Try again.",
  download: "Couldn't download the update. Try again.",
  install: "Couldn't install the update. Try again.",
} satisfies Record<UpdateStep, string>;

/** Node puts socket and file errors in `code`, outside the message. */
const ErrorCodeSchema = z.object({ code: z.string() });

function errorText(error: Error): string {
  const coded = ErrorCodeSchema.safeParse(error);
  return coded.success ? `${coded.data.code} ${error.message}` : error.message;
}

/** electron-updater reports raw network and HTTP errors; the overlay shows what the person can do instead. */
export function describeUpdateError(error: Error, step: UpdateStep): string {
  const text = errorText(error);
  if (UNREACHABLE.test(text)) return UNREACHABLE_MESSAGE;
  if (NO_SPACE.test(text)) return NO_SPACE_MESSAGE;
  return FALLBACK[step];
}
