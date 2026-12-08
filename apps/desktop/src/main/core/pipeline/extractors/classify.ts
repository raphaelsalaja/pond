import type { Source } from "@pond/schema/db";
import { SOURCE_DESCRIPTORS } from "@pond/schema/sources";

/** Classifies a URL to its Pond source from schema descriptors, without loading Electron extractors. */
export function classifyUrl(rawUrl: string): Source | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const href = url.href;
  for (const descriptor of SOURCE_DESCRIPTORS) {
    if (descriptor.urlPatterns.some((rx) => rx.test(href))) {
      return descriptor.id;
    }
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    return "web";
  }
  return null;
}
