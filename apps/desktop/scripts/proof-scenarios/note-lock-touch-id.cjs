/**
 * Shows Touch ID on a locked Note: the offer under the password, the Use Touch ID
 * button once it's on, and the Note menu's switch. A finger can't be scripted, so
 * the "on" record is written straight into Pond's secret store; it holds no key.
 * Needs a Mac with Touch ID and `pnpm --filter @pond/desktop build:note-lock`.
 */
const { createHash } = require("node:crypto");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { app, safeStorage } = require("electron");

const PASSWORD = "harbour lantern 1973";
const EDITOR = '[aria-label="Note"][contenteditable="true"]';
const OPTIONS = '[aria-label="Note Options"]';
const KEYCHAIN_SERVICE = "so.pond.desktop";

async function openMenu(ctx, label) {
  await ctx.click(OPTIONS);
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[role^="menuitem"]')].some((element) => element.textContent?.trim() === ${JSON.stringify(label)})`,
    ),
  );
  await ctx.wait(400);
}

/** What `touch-id.ts` keeps once Touch ID is on, minus the Secure Enclave record. */
function markTouchIdOn(libraryPath) {
  const lock = JSON.parse(
    readFileSync(path.join(libraryPath, "lock.json"), "utf8"),
  );
  const slots = createHash("sha256")
    .update(
      JSON.stringify(lock.slots.filter((slot) => slot.kind === "password")),
    )
    .digest("base64");
  const file = path.join(app.getPath("userData"), "secrets.json");
  const secrets = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  const value = JSON.stringify({ slots, record: "{}" });
  secrets[`${KEYCHAIN_SERVICE}:note-lock-touch-id:${lock.keyId}`] =
    `enc:${safeStorage.encryptString(value).toString("base64")}`;
  writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
}

async function relock(ctx, noteId) {
  await ctx.eval(`window.pond.query("saves.lockNotesNow", {})`);
  await ctx.waitFor(`[data-locked-note="${noteId}"]`, 10_000);
  await ctx.wait(1200);
}

exports.run = async (ctx) => {
  await ctx.navigate("/");
  const noteId = await ctx.eval(`(async () => {
    const created = await window.pond.query("saves.createManual", { title: "Mooring", note: null, mediaType: "text" });
    await window.pond.query("saves.writeNote", { id: created.id, markdown: "Tide tables for the cove." });
    await window.pond.query("saves.createLockPassword", { password: ${JSON.stringify(PASSWORD)} });
    await window.pond.query("saves.lockNote", { id: created.id });
    return created.id;
  })()`);
  const touchId = await ctx.query("saves.noteLockTouchId", {});
  if (touchId !== "off") {
    throw new Error(
      `note-lock-touch-id: expected Touch ID off, got ${touchId}`,
    );
  }
  await ctx.navigate(`/?save=${encodeURIComponent(noteId)}`);
  await ctx.waitFor(EDITOR, 15_000);
  await relock(ctx, noteId);
  await ctx.waitFor(`[data-locked-note="${noteId}"] [role="checkbox"]`, 10_000);
  await ctx.shot(`01-offer-${ctx.theme}`);

  const info = await ctx.query("library.info", {});
  markTouchIdOn(info.path);
  if ((await ctx.query("saves.noteLockTouchId", {})) !== "on") {
    throw new Error("note-lock-touch-id: Touch ID didn't read as on");
  }
  await ctx.eval(
    `window.pond.query("saves.unlockNotes", { password: ${JSON.stringify(PASSWORD)} })`,
  );
  await ctx.waitFor(EDITOR, 15_000);
  await relock(ctx, noteId);
  await ctx.waitFor(() =>
    ctx.eval(
      `[...document.querySelectorAll('[data-locked-note] button')].some((element) => element.textContent?.trim() === "Use Touch ID")`,
    ),
  );
  await ctx.shot(`02-on-${ctx.theme}`);

  await ctx.eval(
    `window.pond.query("saves.unlockNotes", { password: ${JSON.stringify(PASSWORD)} })`,
  );
  await ctx.waitFor(EDITOR, 15_000);
  await ctx.wait(1000);
  await openMenu(ctx, "Unlock With Touch ID");
  await ctx.shot(`03-menu-${ctx.theme}`);
  await ctx.key("Escape");
};
