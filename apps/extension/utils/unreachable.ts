import { CHROME_WEB_STORE_URL, FIREFOX_ADDONS_URL } from "@pond/schema/native";
import type { NativeUnreachable } from "./native";

export const STORE_URL = import.meta.env.FIREFOX
  ? FIREFOX_ADDONS_URL
  : CHROME_WEB_STORE_URL;

export const UNREACHABLE_COPY = {
  offline: {
    title: "Pond isn't running",
    description: "Open Pond on your computer to save from the browser.",
  },
  host_missing: {
    title: "Pond isn't set up for this browser",
    description:
      "Open Pond so it can add its connection to this browser, then try again.",
  },
  host_forbidden: {
    title: "Pond doesn't recognize this extension",
    description:
      "This copy has a different ID than the one Pond trusts. Install the extension from the store, then remove this copy.",
  },
  host_failed: {
    title: "Pond's browser connection stopped",
    description:
      "Pond is installed but its connection to the browser failed. Update or reinstall Pond, then try again.",
  },
  incompatible: {
    title: "Pond needs an update",
    description:
      "This extension needs a newer version of Pond. Update Pond, then try again.",
  },
} satisfies Record<NativeUnreachable, { title: string; description: string }>;
