import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { useTagGroups } from "./tag-groups";

const rows = [
  {
    id: "design",
    name: "Design",
    description: null,
    color: null,
    sortOrder: 0,
    collapsed: false,
    createdAt: new Date(0),
    tagIds: [],
    tagNames: [],
  },
];

function Harness() {
  return (
    <span>
      {useTagGroups()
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

it("asks for tag groups again after a load that failed", async () => {
  let listCalls = 0;
  bridge.use({
    query: {
      "tagGroups.list": () => {
        listCalls += 1;
        if (listCalls === 1) throw new Error("Library busy");
        return rows;
      },
    },
  });
  expect(await open()).toBe("");
  expect(await open()).toBe("Design");
  expect(listCalls).toBe(2);
});
