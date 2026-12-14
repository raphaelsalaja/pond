import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { migratePond } from "../../database/migrations";
import { ensureAssetIndex } from "../duplicates/asset-index";
import { ensureExcerptTables } from "../excerpts/excerpt-index";
import { compileKeywordWhere } from "../keyword-query";
import {
  deleteOrphanDocumentText,
  documentTextExcerpt,
  nextDocumentTextJobs,
} from "./document-text";
import { runDocumentTextBatch } from "./document-text-batch";
import { extractPdfText } from "./pdf-text";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** A valid PDF with one line of text per page, built by hand so the test needs no fixture file. */
function pdfWith(pages: Array<string>): Buffer {
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${pageIds.map((id) => `${id} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ...pages.flatMap((text, index) => {
      const stream = `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`;
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + index * 2} 0 R>>`,
        `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];
  let body = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const sha = (seed: string) => seed.padEnd(64, "0");

const StatusSchema = z.object({
  status: z.string(),
  attempts: z.number(),
  body: z.string().nullable(),
});

describe.skipIf(!nativeSqliteAvailable())("PDF document text", () => {
  let root: string;
  let sqlite: Database.Database;

  /** pdf.js is a large module; loading it once up front keeps slow CI runners inside each test's timeout. */
  beforeAll(async () => {
    const warm = mkdtempSync(join(tmpdir(), "pond-document-text-warm-"));
    try {
      const path = join(warm, "warm.pdf");
      writeFileSync(path, pdfWith(["warm"]));
      await extractPdfText(path);
    } finally {
      rmSync(warm, { recursive: true, force: true });
    }
  }, 120_000);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pond-document-text-"));
    sqlite = new Database(":memory:");
    migratePond(sqlite);
    ensureAssetIndex(sqlite);
    ensureExcerptTables(sqlite);
  });

  afterEach(() => {
    sqlite.close();
    rmSync(root, { recursive: true, force: true });
  });

  function addSave(
    id: string,
    file: { path: string; pages?: Array<string>; seed?: string },
  ): void {
    const bytes = file.pages ? pdfWith(file.pages) : Buffer.from("not a pdf");
    mkdirSync(join(root, id), { recursive: true });
    writeFileSync(join(root, id, file.path), bytes);
    sqlite
      .prepare(
        "INSERT INTO saves (id, source, source_id, url, title, files) VALUES (?, 'local', ?, '', ?, ?)",
      )
      .run(
        id,
        id,
        file.path,
        JSON.stringify([
          {
            path: file.path,
            kind: "document",
            sha256: sha(file.seed ?? id),
            size: bytes.byteLength,
          },
        ]),
      );
  }

  const deps = {
    resolvePath: (saveId: string, path: string) => join(root, saveId, path),
    extract: (path: string) => extractPdfText(path),
  };

  /** The keyword search the search bar, recall and Fish all go through. */
  function search(query: string): Array<string> {
    const where = compileKeywordWhere(query);
    return drizzle(sqlite)
      .select({ id: saves.id })
      .from(saves)
      .where(where)
      .all()
      .map((row) => row.id);
  }

  function status(id: string) {
    return StatusSchema.optional().parse(
      sqlite
        .prepare(
          "SELECT status, attempts, body FROM save_document_text WHERE save_id = ?",
        )
        .get(id),
    );
  }

  it("finds a phrase that appears only inside a PDF", async () => {
    addSave("report", {
      path: "Quarterly.pdf",
      pages: ["Revenue grew in spring", "The marmalade quokka theorem holds"],
    });
    addSave("photo", { path: "photo.jpg" });
    expect(search('"marmalade quokka"')).toEqual([]);

    const result = await runDocumentTextBatch(sqlite, deps);

    expect(result).toEqual({ state: "extracted", count: 1 });
    expect(search('"marmalade quokka"')).toEqual(["report"]);
    expect(search("revenue")).toEqual(["report"]);
    expect(await runDocumentTextBatch(sqlite, deps)).toEqual({
      state: "idle",
    });
  });

  it("keeps document text searchable through edits and drops it with the Save", async () => {
    addSave("report", { path: "report.pdf", pages: ["Heliotrope ledger"] });
    await runDocumentTextBatch(sqlite, deps);

    sqlite
      .prepare("UPDATE saves SET title = 'Renamed' WHERE id = 'report'")
      .run();
    expect(search("heliotrope")).toEqual(["report"]);
    expect(search("renamed")).toEqual(["report"]);

    sqlite.prepare("DELETE FROM saves WHERE id = 'report'").run();
    expect(search("heliotrope")).toEqual([]);
    expect(status("report")).toBeUndefined();
  });

  it("reads a replaced file again and forgets text once the PDF is gone", async () => {
    addSave("report", { path: "report.pdf", pages: ["Old cormorant"] });
    await runDocumentTextBatch(sqlite, deps);
    const replaced = pdfWith(["New pelican"]);
    writeFileSync(join(root, "report", "report.pdf"), replaced);
    sqlite.prepare("UPDATE saves SET files = ? WHERE id = 'report'").run(
      JSON.stringify([
        {
          path: "report.pdf",
          kind: "document",
          sha256: sha("replaced"),
          size: replaced.byteLength,
        },
      ]),
    );

    await runDocumentTextBatch(sqlite, deps);
    expect(search("pelican")).toEqual(["report"]);
    expect(search("cormorant")).toEqual([]);

    sqlite.prepare("UPDATE saves SET files = '[]' WHERE id = 'report'").run();
    expect(deleteOrphanDocumentText(sqlite)).toBe(1);
    expect(search("pelican")).toEqual([]);
  });

  it("caps the text it keeps and settles PDFs without a text layer", async () => {
    const path = join(root, "long.pdf");
    writeFileSync(path, pdfWith(["alpha beta gamma", "delta epsilon"]));
    expect(await extractPdfText(path, { maxChars: 10 })).toEqual({
      status: "ok",
      text: "alpha beta",
    });
    expect(await extractPdfText(path, { maxPages: 1 })).toEqual({
      status: "ok",
      text: "alpha beta gamma",
    });
    expect(await extractPdfText(path, { maxBytes: 10 })).toEqual({
      status: "too-large",
    });

    addSave("scan", { path: "scan.pdf", pages: [""] });
    await runDocumentTextBatch(sqlite, deps);
    expect(status("scan")).toEqual({
      status: "empty",
      attempts: 0,
      body: null,
    });
    expect(nextDocumentTextJobs(sqlite, 10)).toEqual([]);
  });

  it("retries a broken PDF a bounded number of times", async () => {
    addSave("broken", { path: "broken.pdf" });
    let clock = 0;
    const run = () =>
      runDocumentTextBatch(sqlite, { ...deps, now: () => clock });

    await run();
    expect(status("broken")).toMatchObject({ status: "failed", attempts: 1 });
    expect(nextDocumentTextJobs(sqlite, 10, clock)).toEqual([]);
    for (let attempt = 2; attempt <= 3; attempt += 1) {
      clock += 60 * 60_000;
      await run();
      expect(status("broken")).toMatchObject({ attempts: attempt });
    }
    clock += 60 * 60_000;
    expect(nextDocumentTextJobs(sqlite, 10, clock)).toEqual([]);
  });

  it("hands the embedder the start of the text and asks for a new embedding", async () => {
    addSave("report", { path: "report.pdf", pages: ["Saffron atlas"] });
    const embedded: Array<string> = [];
    await runDocumentTextBatch(sqlite, {
      ...deps,
      onText: async (id) => {
        embedded.push(id);
      },
    });
    expect(embedded).toEqual(["report"]);
    expect(documentTextExcerpt(sqlite, "report", 6)).toBe("Saffro");
    expect(documentTextExcerpt(sqlite, "missing", 6)).toBeNull();
  });
});
