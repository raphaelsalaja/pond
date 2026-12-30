/** A file dropped into a watched folder becomes a Save, with no window asking for it: the watcher finds it on its own timer. */
const { mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { untilSave } = require("../harness/steps.cjs");

const FOLDER = "journey-watched-folder";
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

exports.run = async (ctx) => {
  const directory = path.join(ctx.sandbox, "watched");
  mkdirSync(directory, { recursive: true });
  /** Picking a folder opens a system dialog, so the folder is added switched off and then switched on, which starts the watching. */
  await ctx.query("settings.setPrefs", {
    autoImport: {
      folders: [
        {
          id: FOLDER,
          path: directory,
          enabled: false,
          mode: "copy",
          label: null,
        },
      ],
    },
  });
  await ctx.query("autoImport.set", { id: FOLDER, enabled: true });
  writeFileSync(
    path.join(directory, "harbour.png"),
    Buffer.from(PIXEL, "base64"),
  );

  let imported;
  try {
    imported = await ctx.waitFor(async () => {
      const status = await ctx.query("autoImport.status");
      const folder = status.folders.find((entry) => entry.id === FOLDER);
      return folder?.history.find((entry) => entry.name === "harbour.png");
    }, 30_000);
  } catch {
    throw new Error("The watched folder never imported harbour.png");
  }
  if (!imported.ok || !imported.id) {
    throw new Error("The watched folder could not import harbour.png");
  }
  await untilSave(
    ctx,
    imported.id,
    (save) => save.mediaType === "image",
    "became an image Save",
  );
};
