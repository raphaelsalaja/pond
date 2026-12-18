import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";

/** Guards the Library's uniform type identifier: a folder type keeps cloud sync granular, a package type makes every sync service transfer the Library as one atomic item. */

const BuilderConfigSchema = z.object({
  mac: z
    .object({
      extendInfo: z
        .object({
          CFBundleDocumentTypes: z
            .array(
              z.object({
                LSItemContentTypes: z.array(z.string()).optional(),
                LSTypeIsPackage: z.boolean().optional(),
              }),
            )
            .optional(),
          UTExportedTypeDeclarations: z
            .array(
              z.object({
                UTTypeIdentifier: z.string().optional(),
                UTTypeConformsTo: z.array(z.string()).optional(),
              }),
            )
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

const config = BuilderConfigSchema.parse(
  parse(
    readFileSync(
      fileURLToPath(new URL("../../../electron-builder.yml", import.meta.url)),
      "utf8",
    ),
  ),
);

const extendInfo = config.mac?.extendInfo ?? {};

function libraryDocumentType() {
  return (extendInfo.CFBundleDocumentTypes ?? []).find((type) =>
    type.LSItemContentTypes?.includes("so.pond.library"),
  );
}

function libraryExportedType() {
  return (extendInfo.UTExportedTypeDeclarations ?? []).find(
    (type) => type.UTTypeIdentifier === "so.pond.library",
  );
}

describe("so.pond.library type declaration", () => {
  it("conforms to public.folder so iCloud Drive syncs the Library per file", () => {
    expect(libraryExportedType()?.UTTypeConformsTo).toContain("public.folder");
  });

  it("never conforms to package types, which sync atomically", () => {
    const conformsTo = libraryExportedType()?.UTTypeConformsTo ?? [];
    expect(conformsTo).not.toContain("com.apple.package");
    expect(conformsTo).not.toContain("public.composite-content");
  });

  it("is not marked as a package document type", () => {
    expect(libraryDocumentType()?.LSTypeIsPackage ?? false).toBe(false);
  });
});
