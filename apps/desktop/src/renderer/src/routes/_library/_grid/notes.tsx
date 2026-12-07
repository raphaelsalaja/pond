import { IconNotepad } from "@pond/icons";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_library/_grid/notes")({
  staticData: {
    nav: () => ({ kind: "notes" }),
    crumb: { label: "Notes", icon: IconNotepad },
  },
});
