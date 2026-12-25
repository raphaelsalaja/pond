import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratePond } from "../../database/migrations";
import { claimSourceProbe, inspectSourceAdmission } from "./source-admission";
import {
  extendOwnedLeasesSync,
  releaseOwnedLeasesSync,
  TASK_LEASE_MS,
} from "./task-queue";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("Queue V2 simulations", () => {
  let sqlite: Database.Database;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    migratePond(sqlite);
  });

  afterEach(() => sqlite.close());

  it("parks Twitter while admitting runnable Web work", () => {
    const at = Date.now();
    sqlite
      .prepare(
        `INSERT INTO source_gates (
          source, state, reason, retry_at, updated_at
        ) VALUES ('twitter', 'open', 'rate_limit', ?, ?)`,
      )
      .run(at + 60_000, at);

    expect(inspectSourceAdmission(sqlite, "twitter", at)).toMatchObject({
      admitted: false,
      reason: "breaker_open",
    });
    expect(inspectSourceAdmission(sqlite, "web", at)).toMatchObject({
      admitted: true,
      reason: null,
    });
  });

  it("admits only one half-open recovery probe", () => {
    const at = Date.now();
    sqlite
      .prepare(
        `INSERT INTO source_gates (
          source, state, reason, retry_at, updated_at
        ) VALUES ('twitter', 'open', 'transient_failures', ?, ?)`,
      )
      .run(at - 1, at);

    expect(
      claimSourceProbe(sqlite, "twitter", "lease-one", at + 60_000, at),
    ).toBe(true);
    expect(
      claimSourceProbe(sqlite, "twitter", "lease-two", at + 60_000, at),
    ).toBe(false);
  });

  it("releases only the quitting owner's tasks without spending an attempt", () => {
    const at = Date.now();
    sqlite
      .prepare(
        `INSERT INTO saves (id, source, source_id, url, status)
        VALUES ('save', 'web', 'save', 'https://example.com', 'ingesting')`,
      )
      .run();
    const insert = sqlite.prepare(
      `INSERT INTO tasks (
        id, save_id, source, op, status, attempts, lease_owner, lease_token,
        lease_expires_at
      ) VALUES (?, 'save', 'web', ?, 'running', 1, ?, ?, ?)`,
    );
    insert.run("mine", "fetch_blobs", "main:1", "mine", at + 60_000);
    insert.run("other", "fetch_avatar", "main:2", "other", at + 60_000);

    expect(releaseOwnedLeasesSync(sqlite, "main:1", at)).toBe(1);
    expect(
      sqlite
        .prepare(
          "SELECT id, status, attempts, lease_token AS leaseToken FROM tasks ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: "mine", status: "pending", attempts: 1, leaseToken: null },
      { id: "other", status: "running", attempts: 1, leaseToken: "other" },
    ]);
  });

  it("extends owned leases across Mac suspend and refreshes heartbeats on resume", () => {
    const suspendedAt = Date.now();
    sqlite
      .prepare(
        `INSERT INTO saves (id, source, source_id, url, status)
        VALUES ('save', 'web', 'save', 'https://example.com', 'ingesting')`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO tasks (
          id, save_id, source, op, status, lease_owner, lease_token,
          lease_expires_at, heartbeat_at
        ) VALUES (
          'task', 'save', 'web', 'harvest_metadata', 'running',
          'main:1', 'lease', ?, ?
        )`,
      )
      .run(suspendedAt + 10, suspendedAt - 1000);

    expect(extendOwnedLeasesSync(sqlite, "main:1", suspendedAt, false)).toBe(1);
    expect(
      sqlite
        .prepare(
          "SELECT lease_expires_at AS leaseExpiresAt, heartbeat_at AS heartbeatAt FROM tasks",
        )
        .get(),
    ).toEqual({
      leaseExpiresAt: suspendedAt + TASK_LEASE_MS,
      heartbeatAt: suspendedAt - 1000,
    });

    const resumedAt = suspendedAt + 30_000;
    expect(extendOwnedLeasesSync(sqlite, "main:1", resumedAt, true)).toBe(1);
    expect(
      sqlite
        .prepare(
          "SELECT lease_expires_at AS leaseExpiresAt, heartbeat_at AS heartbeatAt FROM tasks",
        )
        .get(),
    ).toEqual({
      leaseExpiresAt: resumedAt + TASK_LEASE_MS,
      heartbeatAt: resumedAt,
    });
  });
});
