import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { useTags } from "./tags";

const rows = [
  {
    id: "t1",
    name: "Blue",
    description: null,
    starred: false,
    archived: false,
    lastUsedAt: null,
    usageCount: 0,
    createdAt: new Date(0),
  },
];

function Harness() {
  return (
    <span>
      {useTags()
        .map((row) => row.name)
        .join(",")}
    </span>
  );
}

/** Shows the list once, as opening a page does, and returns what it showed. */
async function open(): Promise<string> {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<Harness />));
  const shown = host.textContent;
  await act(async () => root.unmount());
  return shown;
}

it("asks for tags again after a load that failed", async () => {
  let listCalls = 0;
  bridge.use({
    query: {
      "tags.list": () => {
        listCalls += 1;
        if (listCalls === 1) throw new Error("Library busy");
        return rows;
      },
    },
  });
  expect(await open()).toBe("");
  expect(await open()).toBe("Blue");
  expect(listCalls).toBe(2);
});
