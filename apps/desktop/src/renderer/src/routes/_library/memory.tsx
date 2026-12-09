import { createFileRoute } from "@tanstack/react-router";
import { MemoryView } from "@/features/memory";

/** Opened from Open Memory in a fish chat's actions menu. */
export const Route = createFileRoute("/_library/memory")({
  staticData: { details: null, sidebar: "rail" },
  component: MemoryView,
});
