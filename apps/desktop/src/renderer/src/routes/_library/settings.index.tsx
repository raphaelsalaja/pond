import { createFileRoute, redirect } from "@tanstack/react-router";
import { openSettings, pageBehindSettings } from "@/shared/lib/open-settings";

export const Route = createFileRoute("/_library/settings/")({
  beforeLoad: () => {
    openSettings();
    redirect({ href: pageBehindSettings(), replace: true, throw: true });
  },
});
