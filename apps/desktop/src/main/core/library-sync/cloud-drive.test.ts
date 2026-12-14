import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cloudDriveAt } from "./cloud-drive";

const home = join("/", "Users", "ada");
const at = (...parts: Array<string>) =>
  cloudDriveAt(join(home, ...parts), home);

describe("cloudDriveAt", () => {
  it("names the cloud drive a Library sits in", () => {
    expect(
      at("Library", "Mobile Documents", "com~apple~CloudDocs", "My Pond.pond"),
    ).toBe("iCloud Drive");
    expect(at("Dropbox", "My Pond.pond")).toBe("Dropbox");
    expect(at("OneDrive - Work", "My Pond.pond")).toBe("OneDrive");
    expect(
      at(
        "Library",
        "CloudStorage",
        "GoogleDrive-ada@example.com",
        "My Pond.pond",
      ),
    ).toBe("Google Drive");
    expect(at("Library", "CloudStorage", "Nextcloud-ada", "My Pond.pond")).toBe(
      "a cloud drive",
    );
  });

  it("leaves other folders alone", () => {
    expect(at("Pond", "My Pond.pond")).toBeNull();
    expect(at("Documents", "Dropbox notes", "My Pond.pond")).toBeNull();
    expect(
      cloudDriveAt(join("/", "Volumes", "Dropbox", "Pond.pond"), home),
    ).toBeNull();
    expect(cloudDriveAt(home, home)).toBeNull();
  });
});
