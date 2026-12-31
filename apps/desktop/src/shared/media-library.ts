/**
 * A `pond://` file address names its Save, or a folder of the Library, by its host. A window
 * that shows a Library open beside the first one adds that Library's key as the last label
 * of the host, so the file is read from its own Library. No Save id or folder name holds a dot.
 */
export function mediaHost(host: string, libraryKey: string | null): string {
  return libraryKey ? `${host}.${libraryKey}` : host;
}

/** The host a `pond://` file address names, and the key of the Library it is read from, if it carries one. */
export function splitMediaHost(host: string): {
  host: string;
  libraryKey: string | null;
} {
  const dot = host.lastIndexOf(".");
  return dot < 0
    ? { host, libraryKey: null }
    : { host: host.slice(0, dot), libraryKey: host.slice(dot + 1) };
}
