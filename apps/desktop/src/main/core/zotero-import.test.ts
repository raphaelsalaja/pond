import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ManualSaveInput } from "./manual-import";
import {
  importZoteroLibrary,
  readZoteroLibrary,
  zoteroDate,
  zoteroTimestamp,
} from "./zotero-import";
import type { ZoteroImportDependencies } from "./zotero-import";

/** The tables the importer reads, as Zotero's `resource/schema/userdata.sql` defines them. */
const SCHEMA = `
CREATE TABLE itemTypesCombined (itemTypeID INT NOT NULL, typeName TEXT NOT NULL, display INT DEFAULT 1 NOT NULL, custom INT NOT NULL, PRIMARY KEY (itemTypeID));
CREATE TABLE fieldsCombined (fieldID INT NOT NULL, fieldName TEXT NOT NULL, label TEXT, fieldFormatID INT, custom INT NOT NULL, PRIMARY KEY (fieldID));
CREATE TABLE baseFieldMappingsCombined (itemTypeID INT, baseFieldID INT, fieldID INT, PRIMARY KEY (itemTypeID, baseFieldID, fieldID));
CREATE TABLE libraries (libraryID INTEGER PRIMARY KEY, type TEXT NOT NULL, editable INT NOT NULL, filesEditable INT NOT NULL);
CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INT NOT NULL, dateAdded TIMESTAMP NOT NULL, libraryID INT NOT NULL, key TEXT NOT NULL);
CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value UNIQUE);
CREATE TABLE itemData (itemID INT, fieldID INT, valueID, PRIMARY KEY (itemID, fieldID));
CREATE TABLE itemNotes (itemID INTEGER PRIMARY KEY, parentItemID INT, note TEXT, title TEXT);
CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INT, linkMode INT, contentType TEXT, path TEXT);
CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE itemTags (itemID INT NOT NULL, tagID INT NOT NULL, type INT NOT NULL, PRIMARY KEY (itemID, tagID));
CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT, fieldMode INT);
CREATE TABLE itemCreators (itemID INT NOT NULL, creatorID INT NOT NULL, creatorTypeID INT NOT NULL DEFAULT 1, orderIndex INT NOT NULL DEFAULT 0);
CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT NOT NULL, parentCollectionID INT DEFAULT NULL, libraryID INT NOT NULL, key TEXT NOT NULL);
CREATE TABLE collectionItems (collectionID INT NOT NULL, itemID INT NOT NULL, orderIndex INT NOT NULL DEFAULT 0, PRIMARY KEY (collectionID, itemID));
CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY, dateDeleted DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE TABLE deletedCollections (collectionID INTEGER PRIMARY KEY, dateDeleted DEFAULT CURRENT_TIMESTAMP NOT NULL);
`;

const TYPES = {
  journalArticle: 1,
  case: 2,
  note: 3,
  attachment: 4,
  annotation: 5,
};
const FIELDS = {
  title: 1,
  url: 2,
  DOI: 3,
  abstractNote: 4,
  date: 5,
  caseName: 6,
};

let root = "";
let dataDir = "";

function fillLibrary(db: Database.Database): void {
  db.exec(SCHEMA);
  for (const [name, id] of Object.entries(TYPES)) {
    db.prepare("INSERT INTO itemTypesCombined VALUES (?, ?, 1, 0)").run(
      id,
      name,
    );
  }
  for (const [name, id] of Object.entries(FIELDS)) {
    db.prepare(
      "INSERT INTO fieldsCombined (fieldID, fieldName, custom) VALUES (?, ?, 0)",
    ).run(id, name);
  }
  db.prepare("INSERT INTO baseFieldMappingsCombined VALUES (?, ?, ?)").run(
    TYPES.case,
    FIELDS.title,
    FIELDS.caseName,
  );
  db.exec(`INSERT INTO libraries VALUES (1, 'user', 1, 1), (2, 'feed', 1, 1);`);

  let valueId = 0;
  const item = (id: number, type: number, key: string, library = 1) =>
    db
      .prepare("INSERT INTO items VALUES (?, ?, ?, ?, ?)")
      .run(id, type, `2024-03-0${id % 9} 10:00:00`, library, key);
  const field = (itemId: number, fieldId: number, value: string) => {
    valueId += 1;
    db.prepare("INSERT INTO itemDataValues VALUES (?, ?)").run(valueId, value);
    db.prepare("INSERT INTO itemData VALUES (?, ?, ?)").run(
      itemId,
      fieldId,
      valueId,
    );
  };

  // A paper with authors, an abstract, a stored PDF, a snapshot, a child note, tags, and a collection.
  item(1, TYPES.journalArticle, "PAPER001");
  field(1, FIELDS.title, "Direct manipulation interfaces");
  field(1, FIELDS.DOI, "10.1207/s15327051hci0104_2");
  field(1, FIELDS.abstractNote, "Why direct manipulation feels direct.");
  field(1, FIELDS.date, "1985-00-00 1985");
  db.exec(
    `INSERT INTO creators VALUES (1, 'Edwin', 'Hutchins', 0), (2, NULL, 'Design Lab', 1);`,
  );
  db.exec(`INSERT INTO itemCreators VALUES (1, 1, 1, 0), (1, 2, 1, 1);`);
  db.exec(`INSERT INTO tags VALUES (1, 'hci'), (2, 'interaction');`);
  db.exec(`INSERT INTO itemTags VALUES (1, 1, 0), (1, 2, 0);`);
  item(2, TYPES.attachment, "PDF00002");
  db.exec(
    `INSERT INTO itemAttachments VALUES (2, 1, 0, 'application/pdf', 'storage:paper.pdf');`,
  );
  item(3, TYPES.attachment, "SNAP0003");
  db.exec(
    `INSERT INTO itemAttachments VALUES (3, 1, 1, 'text/html', 'storage:snapshot.html');`,
  );
  item(4, TYPES.note, "NOTE0004");
  db.exec(
    `INSERT INTO itemNotes VALUES (4, 1, '<p>Read for <b>Fish</b> &amp; Inbox.</p>', 'Read for');`,
  );
  db.exec(
    `INSERT INTO collections VALUES (1, 'Research', NULL, 1, 'COLL0001'), (2, 'HCI', 1, 1, 'COLL0002'), (3, 'Old', NULL, 1, 'COLL0003');`,
  );
  db.exec(`INSERT INTO deletedCollections (collectionID) VALUES (3);`);
  db.exec(`INSERT INTO collectionItems VALUES (2, 1, 0), (3, 1, 1);`);

  // A case, whose title lives in caseName.
  item(5, TYPES.case, "CASE0005");
  field(5, FIELDS.caseName, "Doe v. Roe");
  field(5, FIELDS.url, "https://example.com/case");

  // A standalone PDF missing from storage, and a standalone note.
  item(6, TYPES.attachment, "LOOSE006");
  field(6, FIELDS.title, "Design tokens.pdf");
  db.exec(
    `INSERT INTO itemAttachments VALUES (6, NULL, 0, 'application/pdf', 'storage:tokens.pdf');`,
  );
  item(7, TYPES.note, "NOTE0007");
  db.exec(
    `INSERT INTO itemNotes VALUES (7, NULL, '<h1>Ideas</h1><ul><li>One</li></ul>', 'Ideas');`,
  );

  // Left out: an item in the Trash, a feed item, and an annotation.
  item(8, TYPES.journalArticle, "TRASH008");
  field(8, FIELDS.title, "Trashed");
  db.exec(`INSERT INTO deletedItems (itemID) VALUES (8);`);
  item(9, TYPES.journalArticle, "FEED0009", 2);
  field(9, FIELDS.title, "From a feed");
  item(10, TYPES.annotation, "ANNO0010");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "pond-zotero-import-"));
  dataDir = join(root, "Zotero");
  await mkdir(join(dataDir, "storage", "PDF00002"), { recursive: true });
  await writeFile(
    join(dataDir, "storage", "PDF00002", "paper.pdf"),
    "%PDF-1.4",
  );
  const db = new Database(join(dataDir, "zotero.sqlite"));
  try {
    fillLibrary(db);
  } finally {
    db.close();
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function fixture(skipKeys: ReadonlyArray<string> = []) {
  const saves: Array<ManualSaveInput> = [];
  const folderNodes: Array<{
    id: string;
    name: string;
    parentId: string | null;
  }> = [];
  const assignments = new Map<string, Array<string>>();
  const dependencies: ZoteroImportDependencies = {
    readLibrary: readZoteroLibrary,
    fileExists: async (path) =>
      import("node:fs/promises").then(({ access }) =>
        access(path).then(
          () => true,
          () => false,
        ),
      ),
    createSave: async (input) => {
      saves.push(input);
      const skipped = skipKeys.some((key) => input.sourceId?.endsWith(key));
      return { ok: true, id: `save-${saves.length}`, skipped };
    },
    importFolders: async (nodes) => {
      folderNodes.push(...nodes);
      return new Map(nodes.map((node) => [node.id, `folder-${node.id}`]));
    },
    setFolders: async (saveId, folderIds) => {
      assignments.set(saveId, folderIds);
    },
  };
  return { saves, folderNodes, assignments, dependencies };
}

describe("importZoteroLibrary", () => {
  it("turns each top-level item into one Save with its files, notes, and metadata", async () => {
    const { saves, dependencies } = fixture();
    const result = await importZoteroLibrary(dataDir, dependencies);

    expect(result).toEqual({ ok: true, imported: 4, skipped: 0, failed: 0 });
    expect(saves.map((save) => save.sourceId)).toEqual([
      "zotero:1:PAPER001",
      "zotero:1:CASE0005",
      "zotero:1:LOOSE006",
      "zotero:1:NOTE0007",
    ]);
    expect(saves[0]).toMatchObject({
      source: "local",
      importedFrom: "zotero",
      title: "Direct manipulation interfaces",
      url: "https://doi.org/10.1207/s15327051hci0104_2",
      author: "Edwin Hutchins, Design Lab",
      description: "Why direct manipulation feels direct.",
      note: "Read for Fish & Inbox.",
      tags: ["hci", "interaction"],
      filePaths: [join(dataDir, "storage", "PDF00002", "paper.pdf")],
      savedAt: new Date("2024-03-01T10:00:00Z"),
      publishedAt: new Date("1985-01-01T00:00:00Z"),
    });
    expect(saves[1]).toMatchObject({
      title: "Doe v. Roe",
      url: "https://example.com/case",
      filePaths: [],
    });
    // The PDF isn't on disk, so the Save keeps its title without a file.
    expect(saves[2]).toMatchObject({
      title: "Design tokens.pdf",
      filePaths: [],
    });
    expect(saves[3]).toMatchObject({ title: null, note: "Ideas\n\n- One" });
  });

  it("rebuilds live collections as Folders and files new Saves into them", async () => {
    const { folderNodes, assignments, dependencies } = fixture();
    await importZoteroLibrary(dataDir, dependencies);

    expect(folderNodes).toEqual([
      { id: "1", name: "Research", parentId: null },
      { id: "2", name: "HCI", parentId: "1" },
    ]);
    expect(assignments.get("save-1")).toEqual(["folder-2"]);
  });

  it("leaves the Folders of Saves it already imported alone", async () => {
    const { assignments, dependencies } = fixture(["PAPER001"]);
    const result = await importZoteroLibrary(dataDir, dependencies);

    expect(result).toMatchObject({ imported: 3, skipped: 1 });
    expect(assignments.size).toBe(0);
  });

  it("asks for the data directory when the folder has no zotero.sqlite", async () => {
    const { dependencies } = fixture();
    const result = await importZoteroLibrary(root, dependencies);

    expect(result.ok).toBe(false);
  });
});

describe("Zotero dates", () => {
  it("reads dateAdded as UTC", () => {
    expect(zoteroTimestamp("2024-03-01 10:00:00")).toEqual(
      new Date("2024-03-01T10:00:00Z"),
    );
  });

  it("fills an unknown month or day with the first and drops an unknown year", () => {
    expect(zoteroDate("2019-03-00 March 2019")).toEqual(
      new Date("2019-03-01T00:00:00Z"),
    );
    expect(zoteroDate("0000-00-00 n.d.")).toBeUndefined();
    expect(zoteroDate("sometime")).toBeUndefined();
  });
});
