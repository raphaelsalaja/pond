import { expect, it } from "vitest";
import {
  fileMenuAutoImportLabels,
  fileMenuDuplicatesLabels,
  fileMenuExportLabels,
  fileMenuImportLabels,
  fileMenuNewLabels,
} from "./file-menu";

it("exposes Eagle File new and import rows", () => {
  expect(fileMenuNewLabels()).toEqual([
    "New Folder",
    "New Smart Folder",
    "New Smart Folder Group",
    "New Watched Folder",
    "New Note",
  ]);
  expect(fileMenuImportLabels()).toEqual([
    "Import Files",
    "Import Folders",
    "Import from Links",
    "Import Eagle Library",
    "Import Pond Package",
  ]);
  expect(fileMenuAutoImportLabels()).toEqual(["Watched Folder"]);
  expect(fileMenuDuplicatesLabels()).toEqual([
    "Scan All",
    "Current List",
    "Selected",
  ]);
  expect(fileMenuExportLabels()).toEqual([
    "Export Files",
    "Export Converted Files",
    "Export Eagle Package",
    "Export Pond Package",
    "Export to CSV",
  ]);
});
