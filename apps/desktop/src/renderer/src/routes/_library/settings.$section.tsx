import { createFileRoute, redirect } from "@tanstack/react-router";
import { openSettings, pageBehindSettings } from "@/shared/lib/open-settings";

/** Settings is a dialog: an old `/settings/<page>` link opens it over the page the user was on. */
export const Route = createFileRoute("/_library/settings/$section")({
  beforeLoad: ({ params, location }) => {
    openSettings(params.section, location.hash || undefined);
    redirect({ href: pageBehindSettings(), replace: true, throw: true });
  },
});
