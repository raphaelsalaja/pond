import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { viewerEscape } from "@/features/saves/state/viewer-escape";
import type { Save, SaveFile } from "@/features/saves/types";
import { letterPdf } from "@/shared/test/letter-pdf";
import { PdfViewer } from ".";

const FILE: SaveFile = {
  path: "paper.pdf",
  kind: "file",
  mimeType: "application/pdf",
  sha256: "fixture-paper",
  size: 1,
};

const SAVE: Save = {
  id: "paper",
  source: "local",
  sourceId: "paper",
  url: "https://example.test/paper",
  title: "Paper",
  description: null,
  author: null,
  notes: null,
  mediaUrl: null,
  mediaType: "file",
  files: [FILE],
  tags: [],
  savedAt: 0,
  createdAt: 0,
  deletedAt: null,
};

let host: HTMLDivElement;
let root: Root;
let url: string;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width: 800px; height: 600px; display: flex;";
  document.body.append(host);
  root = createRoot(host);
  url = URL.createObjectURL(
    new Blob([letterPdf(2)], { type: "application/pdf" }),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  URL.revokeObjectURL(url);
});

function tool(label: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
}

it("stops picking a region on Esc before the Save closes", async () => {
  await act(async () =>
    root.render(<PdfViewer save={SAVE} file={FILE} fileIndex={0} url={url} />),
  );
  await vi.waitFor(
    () => {
      if (tool("Make Excerpt")?.disabled !== false) {
        throw new Error("PDF not open yet");
      }
    },
    { timeout: 5000 },
  );

  await act(async () => tool("Make Excerpt")?.click());
  expect(tool("Stop Picking a Region")).not.toBeNull();

  let cancelled = false;
  await act(async () => {
    cancelled = viewerEscape.cancel();
  });
  expect(cancelled).toBe(true);
  expect(tool("Make Excerpt")).not.toBeNull();
  expect(viewerEscape.cancel()).toBe(false);
});
