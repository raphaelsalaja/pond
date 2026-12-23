/**
 * What the service needs from where it runs. Cloudflare's D1 and R2 bindings fit these shapes
 * as they are; the Node server and the tests use SQLite and a folder or memory.
 */

/** A value SQLite hands back: D1 and Node's `node:sqlite` both stay within these. */
export type SqlValue = string | number | bigint | null | Uint8Array;
export type SqlRow = Record<string, SqlValue>;

export interface SqlResult {
  meta: { changes: number };
}

export interface SqlStatement {
  bind(...values: Array<string | number | null>): SqlStatement;
  first(): Promise<SqlRow | null>;
  all(): Promise<{ results: Array<SqlRow> }>;
  run(): Promise<SqlResult>;
}

export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  /** Runs the statements in one transaction, so all of them apply or none do. */
  batch(statements: Array<SqlStatement>): Promise<Array<SqlResult>>;
}

export interface StoredObject {
  key: string;
  size: number;
}

/** An object as it stands now. Its etag changes when the object is written again. */
export interface ObjectVersion extends StoredObject {
  etag: string;
}

/** A condition on what a key holds when it's written. An etag of `*` means any object. */
export type WriteCondition =
  | { etagMatches: string }
  | { etagDoesNotMatch: string };

export interface ObjectBody extends StoredObject {
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ObjectListing {
  objects: Array<StoredObject>;
  delimitedPrefixes: Array<string>;
  truncated: boolean;
  cursor?: string;
}

export interface ObjectStore {
  get(key: string): Promise<ObjectBody | null>;
  head(key: string): Promise<ObjectVersion | null>;
  /** Stores the object, or answers null and leaves the key alone when `onlyIf` doesn't hold. */
  put(
    key: string,
    value: Uint8Array,
    options?: { onlyIf?: WriteCondition },
  ): Promise<StoredObject | null>;
  delete(keys: string | Array<string>): Promise<void>;
  list(options: {
    prefix?: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
  }): Promise<ObjectListing>;
}

/** Sends the sign-in code. */
export interface Mailer {
  sendCode(email: string, code: string): Promise<void>;
}

export interface Config {
  /** Where the service answers, such as `https://sync.example.com`, for Stripe's return links. */
  publicUrl: string;
  /** Storage each account gets, in bytes. */
  quotaBytes: number;
  /** Days a new account can write before it needs a plan. */
  trialDays: number;
  /** A secret mixed into sign-in code hashes. */
  codePepper: string;
}

export interface Clock {
  now(): number;
}
