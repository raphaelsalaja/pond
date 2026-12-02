import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migratePond } from "../database/migrations";
import { trimSyncActions } from "./sync-actions-ring";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("sync actions ring", () => {
  it("bounds fish changes and other changes separately", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      const insert = db.prepare(
        "INSERT INTO sync_actions (model_name, model_id, action, actor) VALUES ('save', ?, 'update', ?)",
      );
      for (let index = 0; index < 8; index += 1) {
        insert.run(`agent-${index}`, "agent");
      }
      for (let index = 0; index < 4; index += 1) {
        insert.run(`user-${index}`, "user");
      }

      trimSyncActions(db, 3);

      const kept = db
        .prepare("SELECT model_id FROM sync_actions ORDER BY id")
        .pluck()
        .all();
      expect(kept).toEqual([
        "agent-5",
        "agent-6",
        "agent-7",
        "user-1",
        "user-2",
        "user-3",
      ]);
    } finally {
      db.close();
    }
  });
});
