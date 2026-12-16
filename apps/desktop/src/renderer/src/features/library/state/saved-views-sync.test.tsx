import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { useHydrateSavedViews, useSavedViews } from "./saved-views";

const view = {
  id: "view",
  parentId: null,
  kind: "saved_view" as const,
  name: "Mine",
  query: EMPTY_QUERY,
  question: null,
  sortKey: "savedAt",
  sortDir: "desc",
  layout: null,
  sortOrder: 0,
  createdAt: new Date(0),
};

function Harness() {
  useHydrateSavedViews();
  return (
    <span>
      {useSavedViews()
        .map((entry) => entry.name)
        .join(",")}
    </span>
  );
}

it("shows saved views another Mac changed without reopening the window", async () => {
  let views = [view];
  bridge.use({ query: { "savedViews.list": () => views } });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness />));
    expect(host.textContent).toBe("Mine");

    views = [view, { ...view, id: "remote", name: "Theirs" }];
    bridge.emit("onSyncAction", {
      id: 1,
      batchId: null,
      modelName: "saved_view",
      modelId: "organization",
      action: "U",
      data: null,
      prevData: null,
      actor: "system",
      actorReason: "library-scan",
      createdAt: 0,
    });

    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toBe("Mine,Theirs"));
    });
  } finally {
    await act(async () => root.unmount());
  }
});
