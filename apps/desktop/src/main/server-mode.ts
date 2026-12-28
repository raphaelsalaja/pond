import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

/** A problem the person starting the server can fix; its message is printed as is. */
export class ServerStartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerStartError";
  }
}

const SERVER_FLAG = "--server";
const NO_FETCH_FLAG = "--no-fetch";
export const DEFAULT_SERVER_PORT = 41_620;
export const SERVER_TOKEN_ENV = "POND_SERVER_TOKEN";
export const SERVER_TOKEN_FILE = "server-token";
const MIN_TOKEN_LENGTH = 32;

export interface ServerOptions {
  /** The Library folder to open; the current Library when absent. */
  library: string | null;
  host: string;
  port: number;
  allowedHosts: Array<string>;
  allowedOrigins: Array<string>;
  /** Whether this server may fetch Sources and Watches by itself; `--no-fetch` turns it off. */
  fetch: boolean;
}

export type ServerArgs =
  | { ok: true; options: ServerOptions }
  | { ok: false; error: string };

const VALUE_FLAGS = [
  "--library",
  "--host",
  "--port",
  "--allow-host",
  "--allow-origin",
] as const;
type ValueFlag = (typeof VALUE_FLAGS)[number];

function isValueFlag(name: string): name is ValueFlag {
  return VALUE_FLAGS.some((flag) => flag === name);
}

export function isLoopbackHost(host: string): boolean {
  return (
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    /^127(\.\d{1,3}){3}$/.test(host)
  );
}

function isWildcardHost(host: string): boolean {
  return host === "0.0.0.0" || host === "::" || host === "[::]";
}

function readFlags(
  argv: ReadonlyArray<string>,
): { values: Map<ValueFlag, Array<string>> } | { error: string } {
  const values = new Map<ValueFlag, Array<string>>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const equals = arg.indexOf("=");
    const name = equals === -1 ? arg : arg.slice(0, equals);
    if (!isValueFlag(name)) continue;
    const value = equals === -1 ? argv[(index += 1)] : arg.slice(equals + 1);
    if (value === undefined || value === "" || value.startsWith("--")) {
      return { error: `${name} needs a value.` };
    }
    values.set(name, [...(values.get(name) ?? []), value]);
  }
  return { values };
}

/** Reads the headless server's flags, or null when Pond wasn't started with `--server`. */
export function parseServerArgs(
  argv: ReadonlyArray<string>,
  cwd: string = process.cwd(),
): ServerArgs | null {
  if (!argv.includes(SERVER_FLAG)) return null;
  if (argv.includes("--mcp")) {
    return { ok: false, error: "Use --server or --mcp, not both." };
  }
  const read = readFlags(argv);
  if ("error" in read) return { ok: false, error: read.error };
  const flags = read.values;
  const last = (flag: ValueFlag) => flags.get(flag)?.at(-1);

  const library = last("--library");
  const host = last("--host") ?? "127.0.0.1";
  const rawPort = last("--port");
  const port = rawPort === undefined ? DEFAULT_SERVER_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return { ok: false, error: "--port needs a number from 1 to 65535." };
  }
  const allowedHosts = flags.get("--allow-host") ?? [];
  if (isWildcardHost(host) && allowedHosts.length === 0) {
    return {
      ok: false,
      error: `--host ${host} listens on every address, so pass --allow-host with each name or address clients use to reach this server.`,
    };
  }
  return {
    ok: true,
    options: {
      library: library
        ? isAbsolute(library)
          ? library
          : resolve(cwd, library)
        : null,
      host,
      port,
      allowedHosts:
        isLoopbackHost(host) || isWildcardHost(host)
          ? allowedHosts
          : [host, ...allowedHosts],
      allowedOrigins: flags.get("--allow-origin") ?? [],
      fetch: !argv.includes(NO_FETCH_FLAG),
    },
  };
}

/** What decides scheduled fetching on a server, in the order each one wins. */
interface FetchingChoices {
  /** False when the server was started with `--no-fetch`. */
  fetch: boolean;
  /** This computer's own switch, `system.fetchOnThisDevice`. */
  fetchOnThisDevice: boolean;
  /** Whether the Library's schedule or its launch fetch asks for any fetching. */
  scheduled: boolean;
}

/** The line the server prints at start, since nobody can open Settings to see it. */
export function fetchingLine(choices: FetchingChoices): string {
  if (!choices.fetch) return `Scheduled fetching: off (${NO_FETCH_FLAG})`;
  if (!choices.fetchOnThisDevice) {
    return "Scheduled fetching: off on this computer";
  }
  return choices.scheduled
    ? "Scheduled fetching: on"
    : "Scheduled fetching: off in this Library's schedule";
}

export type ServerToken =
  | { token: string; source: "env" | "file" | "created" }
  | { error: string };

/**
 * The server's own bearer token, never the browser extension's ingest token.
 * `POND_SERVER_TOKEN` wins; otherwise the token lives in a file only this user can read, created on first start.
 */
export async function resolveServerToken(
  env: NodeJS.ProcessEnv,
  file: string,
): Promise<ServerToken> {
  const fromEnv = env[SERVER_TOKEN_ENV]?.trim();
  if (fromEnv !== undefined && fromEnv !== "") {
    return fromEnv.length >= MIN_TOKEN_LENGTH
      ? { token: fromEnv, source: "env" }
      : {
          error: `${SERVER_TOKEN_ENV} must be at least ${MIN_TOKEN_LENGTH} characters.`,
        };
  }
  try {
    const stored = (await readFile(file, "utf8")).trim();
    if (stored.length >= MIN_TOKEN_LENGTH) {
      return { token: stored, source: "file" };
    }
    return {
      error: `${file} holds a token shorter than ${MIN_TOKEN_LENGTH} characters. Delete it to make a new one.`,
    };
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      throw error;
    }
  }
  const token = randomBytes(32).toString("base64url");
  await writeFile(file, `${token}\n`, { mode: 0o600, flag: "wx" });
  return { token, source: "created" };
}
