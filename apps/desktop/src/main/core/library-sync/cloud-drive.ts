import { homedir } from "node:os";
import { relative, sep } from "node:path";

/** Folders under the home folder that a cloud drive keeps in step with its servers, matched without case. */
const DRIVE_FOLDERS: ReadonlyArray<{ path: Array<string>; name: string }> = [
  { path: ["library", "mobile documents"], name: "iCloud Drive" },
  { path: ["icloud drive"], name: "iCloud Drive" },
  { path: ["iclouddrive"], name: "iCloud Drive" },
  { path: ["dropbox"], name: "Dropbox" },
  { path: ["google drive"], name: "Google Drive" },
  { path: ["my drive"], name: "Google Drive" },
  { path: ["box"], name: "Box" },
  { path: ["pcloud drive"], name: "pCloud" },
];

/** `~/Library/CloudStorage/<Provider>-<account>` on macOS, where File Provider drives live. */
const CLOUD_STORAGE_NAMES: ReadonlyArray<{ prefix: string; name: string }> = [
  { prefix: "dropbox", name: "Dropbox" },
  { prefix: "onedrive", name: "OneDrive" },
  { prefix: "googledrive", name: "Google Drive" },
  { prefix: "box", name: "Box" },
];

/**
 * The cloud drive that already keeps `path` in step, or null. Two sync tools on one folder fight
 * over every file, so Library sync won't run on a Library inside one.
 */
export function cloudDriveAt(
  path: string,
  home: string = homedir(),
): string | null {
  const inside = relative(home, path);
  if (!inside || inside.startsWith("..")) return null;
  const parts = inside.split(sep).map((part) => part.toLowerCase());
  const first = parts[0] ?? "";
  if (first.startsWith("onedrive")) return "OneDrive";
  for (const drive of DRIVE_FOLDERS) {
    if (drive.path.every((part, index) => parts[index] === part)) {
      return drive.name;
    }
  }
  if (first === "library" && parts[1] === "cloudstorage") {
    const provider = parts[2] ?? "";
    return (
      CLOUD_STORAGE_NAMES.find((drive) => provider.startsWith(drive.prefix))
        ?.name ?? "a cloud drive"
    );
  }
  return null;
}
