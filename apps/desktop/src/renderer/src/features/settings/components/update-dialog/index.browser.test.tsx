import { Dialog } from "@pond/ui";
import type { QueryResult } from "@shared/query-contracts";
import type { UpdateNotice } from "@shared/update-notice";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { UpdateDialog } from ".";
import {
  dismissUpdateDialog,
  openUpdateOverlay,
  presentUpdateNotice,
  updateNoticeStore,
} from "./session";

let host: HTMLDivElement;
let root: Root;

const FAILED = "Couldn't download the update. Try again.";

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  dismissUpdateDialog();
  updateNoticeStore.setState(() => null);
});

function buttons(): Array<string> {
  return [...document.body.querySelectorAll("button")].map(
    (button) => button.textContent ?? "",
  );
}

function occurrences(text: string): number {
  return (document.body.textContent ?? "").split(text).length - 1;
}

it("lets you hide a download you started, then says once why it stopped", async () => {
  const download = Promise.withResolvers<QueryResult<"updates.download">>();
  bridge.use({
    query: {
      "updates.currentNotice": () => null,
      "updates.lastInstall": () => null,
      "updates.download": () => download.promise,
    },
  });
  const idle: UpdateNotice = {
    phase: "available",
    version: "2.0.0",
    downloading: false,
  };

  await act(async () => {
    root.render(
      <Dialog.PortalProvider>
        <UpdateDialog />
      </Dialog.PortalProvider>,
    );
  });
  await act(async () => {
    presentUpdateNotice(idle);
    openUpdateOverlay();
  });
  await vi.waitFor(() => expect(buttons()).toContain("Update"));

  const update = [...document.body.querySelectorAll("button")].find(
    (button) => button.textContent === "Update",
  );
  await act(async () => {
    update?.click();
  });
  await act(async () => {
    bridge.emit("onUpdateNotice", { ...idle, downloading: true });
  });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("Downloading Update");
    expect(buttons()).toContain("Hide");
  });

  await act(async () => {
    bridge.emit("onUpdateNotice", { ...idle, error: FAILED });
    download.resolve({ ok: false, error: FAILED });
  });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("Couldn't Download Update");
    expect(buttons()).toEqual(expect.arrayContaining(["Later", "Try Again"]));
  });
  expect(occurrences(FAILED)).toBe(1);
});
