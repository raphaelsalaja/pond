import type { SaveKind } from "@pond/schema";

/** Picks the kind of Save a copied link becomes. */
export function kindForLink(url: string): SaveKind {
  const { hostname, pathname } = new URL(url);
  if (hostname.endsWith("youtube.com")) return "video";
  if (/\.(png|jpe?g|webp)$/.test(pathname)) return "image";
  return "article";
}
