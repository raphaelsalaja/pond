import type { WireSyncAction } from "@shared/wire";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { useTags } from "./tags";

const initialRow = {
  id: "t1",
  name: "Blue",
  description: null,
  starred: false,
  archived: false,
  lastUsedAt: null,
  usageCount: 0,
  createdAt: new Date(0),
};

const initialRows = [initialRow];
const renamedRows = [{ ...initialRow, name: "Navy" }];

const remoteRename: WireSyncAction = {
  id: 1,
  batchId: null,
  modelName: "tag",
  modelId: "t1",
  action: "U",
  data: { name: "Navy" },
  prevData: null,
  actor: "system",
  actorReason: "library-scan",
  createdAt: 0,
};

const refetchSignal: WireSyncAction = {
  id: 2,
  batchId: null,
  modelName: "tag",
  modelId: "tags",
  action: "U",
  data: null,
  prevData: null,
  actor: "system",
  actorReason: "library-scan",
  createdAt: 0,
};

function Harness() {
  const tags = useTags();
  return <span>{tags.map((tag) => tag.name).join(",")}</span>;
}

it("refetches when a remote rename arrives during an in-flight list load or via refetch signal", async () => {
  let listCalls = 0;
  const firstLoad = Promise.withResolvers<typeof initialRows>();
  const secondLoad = Promise.withResolvers<typeof initialRows>();
  const thirdLoad = Promise.withResolvers<typeof initialRows>();
  bridge.use({
    query: {
      "tags.list": () => {
        listCalls += 1;
        if (listCalls === 1) return firstLoad.promise;
        if (listCalls === 2) return secondLoad.promise;
        return thirdLoad.promise;
      },
    },
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness />));
    expect(bridge.listening("onSyncAction")).toBe(true);

    /** A rename arrives before the initial tags.list response returns. */
    await act(async () => {
      bridge.emit("onSyncAction", remoteRename);
      firstLoad.resolve(initialRows);
      await Promise.resolve();
    });
    expect(listCalls).toBe(2);

    secondLoad.resolve(renamedRows);
    await act(async () => {
      await Promise.resolve();
    });
    expect(host.textContent).toBe("Navy");

    /** A null-payload tag update signals a full refetch (e.g. cross-process hydration). */
    await act(async () => {
      bridge.emit("onSyncAction", refetchSignal);
      await Promise.resolve();
    });
    expect(listCalls).toBe(3);

    thirdLoad.resolve([{ ...initialRow, name: "Cobalt" }]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(host.textContent).toBe("Cobalt");
  } finally {
    await act(async () => root.unmount());
  }
});
