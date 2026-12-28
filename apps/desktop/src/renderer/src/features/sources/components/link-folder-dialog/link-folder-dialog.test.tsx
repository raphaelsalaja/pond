import { Dialog } from "@pond/ui";
import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LinkFolderForm } from "./";

type FormProps = ComponentProps<typeof LinkFolderForm>;
type Reply = Awaited<ReturnType<FormProps["add"]>>;

const ALBUM =
  "https://photos.icloud.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2";
const DRIVE =
  "https://drive.google.com/drive/folders/1AbC_dEf-GhIjKlMnOpQrStUvWxYz01234";

let root: Root;
let host: HTMLDivElement;
let reply: Reply;
let links: Pick<FormProps, "add">;
let onAdded: FormProps["onAdded"];
let cancel: FormProps["cancel"];

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  reply = { ok: true, id: "folder-1", path: ALBUM };
  links = { add: async () => reply };
  vi.spyOn(links, "add");
  onAdded = vi.fn();
  cancel = vi.fn();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(googleDrive = true) {
  await act(async () =>
    root.render(
      <Dialog.Root open>
        <Dialog.Portal>
          <Dialog.Popup>
            <LinkFolderForm
              googleDrive={googleDrive}
              add={links.add}
              cancel={cancel}
              onAdded={onAdded}
            />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>,
    ),
  );
}

function field() {
  const input = document.querySelector<HTMLInputElement>("form input");
  if (!input) throw new Error("Missing link field");
  return input;
}

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    document.querySelector("form")?.requestSubmit();
  });
}

function alert() {
  return document.querySelector('[role="alert"]')?.textContent ?? null;
}

it("adds an album from its link", async () => {
  await render();
  await type(` ${ALBUM} `);
  await submit();

  expect(links.add).toHaveBeenCalledExactlyOnceWith(` ${ALBUM} `);
  expect(onAdded).toHaveBeenCalledOnce();
  expect(alert()).toBeNull();
});

it("asks for a link before anything is sent", async () => {
  await render();
  await submit();
  expect(alert()).toBe("Paste a link first.");

  await type("https://example.com/album");
  expect(alert()).toBeNull();
  await submit();
  expect(alert()).toBe(
    "That isn't an iCloud Shared Album or Google Drive folder link.",
  );
  expect(links.add).not.toHaveBeenCalled();
});

it("says what to change when the album isn't open to the link", async () => {
  reply = { ok: false, reason: "not-public" };
  await render();
  await type(ALBUM);
  await submit();

  expect(alert()).toBe(
    "This album isn't open to anyone with the link. Change that in Photos, then try again.",
  );
  expect(onAdded).not.toHaveBeenCalled();
});

it("names the service that couldn't be reached", async () => {
  reply = { ok: false, reason: "unreachable" };
  await render();
  await type(DRIVE);
  await submit();

  expect(alert()).toBe(
    "Couldn't reach Google Drive. Check your connection, then try again.",
  );
});

it("says when Google sign-in didn't finish", async () => {
  reply = { ok: false, reason: "sign-in" };
  await render();
  await type(DRIVE);
  await submit();

  expect(alert()).toBe("Google sign-in didn't finish. Try again.");
});

it("offers only albums when this build can't sign in to Google", async () => {
  await render(false);
  expect(document.body.textContent).toContain(
    "Paste a link to an iCloud Shared Album.",
  );

  await type(DRIVE);
  await submit();

  expect(alert()).toBe("This version of Pond can't sign in to Google yet.");
  expect(links.add).not.toHaveBeenCalled();
});

it("ends an add that is still waiting when the dialog closes", async () => {
  links.add = () => new Promise(() => {});
  await render();
  await type(DRIVE);
  await submit();
  expect(cancel).not.toHaveBeenCalled();

  await act(async () => root.render(null));

  expect(cancel).toHaveBeenCalledOnce();
});

it("cancels nothing when the dialog closes with no add running", async () => {
  await render();
  await type(ALBUM);

  await act(async () => root.render(null));

  expect(cancel).not.toHaveBeenCalled();
});
