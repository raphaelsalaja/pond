import type { QueryResult } from "@shared/query-contracts";
import type { SavesIdInput } from "@shared/saves-contracts-shared";
import type {
  NoteBase,
  NoteWriteInput,
} from "@shared/saves-mutation-contracts";
import log from "electron-log/renderer";

export interface NoteWriterQuery {
  readNote(input: SavesIdInput): Promise<QueryResult<"saves.readNote">>;
  writeNote(
    input: SavesIdInput & NoteWriteInput,
  ): Promise<QueryResult<"saves.writeNote">>;
}

interface NoteWriterOptions {
  id: string;
  base: NoteBase;
  query: NoteWriterQuery;
  shown: () => { markdown: string; frontmatter: string };
  onReplace: (next: { markdown: string; frontmatter?: string }) => void;
}

/** One Note session's file revision and serialized writes, so overlapping edits never merge against each other. */
export class NoteWriter {
  private base: NoteBase;
  private synced: string | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private active = 0;
  private pending = false;
  private reading = false;
  private live: (() => string) | null = null;
  private lastSha: string | null | undefined;
  private readonly id: string;
  private readonly query: NoteWriterQuery;
  private readonly shown: NoteWriterOptions["shown"];
  private readonly onReplace: NoteWriterOptions["onReplace"];

  constructor(options: NoteWriterOptions) {
    this.id = options.id;
    this.base = { ...options.base };
    this.query = options.query;
    this.shown = options.shown;
    this.onReplace = options.onReplace;
  }

  /** The editor after each remount, and the first text it shows. */
  mount(live: () => string, markdown: string): void {
    this.live = live;
    this.synced = markdown;
    const sha = this.lastSha;
    if (sha !== undefined) queueMicrotask(() => this.check(sha));
  }

  setPending(pending: boolean): void {
    this.pending = pending;
  }

  /** The read the session started from, once the file has answered. */
  seed(base: NoteBase): void {
    this.base = { ...base };
  }

  /** Text the session deliberately replaced, before the file's new hash arrives. */
  replaced(markdown: string): void {
    this.base = { ...this.base, markdown };
    this.live = null;
    this.synced = null;
  }

  private idle(): boolean {
    return (
      this.active === 0 &&
      !this.pending &&
      this.synced !== null &&
      this.live?.() === this.synced
    );
  }

  write(markdown: string, live: () => string): Promise<boolean> {
    if (!this.live || live !== this.live) return Promise.resolve(true);
    const written = this.chain.then(() => this.send(markdown, live));
    this.chain = written.then(
      () => undefined,
      () => undefined,
    );
    return written;
  }

  private async send(markdown: string, live: () => string): Promise<boolean> {
    if (live !== this.live) return true;
    const sent = { ...this.base };
    this.active += 1;
    try {
      const result = await this.query.writeNote({
        id: this.id,
        markdown,
        base: sent,
      });
      if (!result.ok) return false;
      if (live !== this.live) return true;
      if (!result.merged) {
        this.base = { revision: result.revision, markdown };
        this.synced = markdown;
        return true;
      }
      if (live() === markdown) {
        this.base = { revision: result.revision, markdown: result.merged };
        this.synced = result.merged;
        this.onReplace({ markdown: result.merged });
      } else {
        this.base = { revision: sent.revision, markdown };
      }
      return true;
    } catch {
      return false;
    } finally {
      this.active -= 1;
      const sha = this.lastSha;
      if (sha !== undefined) {
        queueMicrotask(() => this.check(sha));
      }
    }
  }

  /** Re-reads the file when the Save says its hash changed and the editor is quiet. */
  check(sha: string | null): void {
    this.lastSha = sha;
    if (sha === this.base.revision || this.reading || !this.idle()) return;
    this.reading = true;
    void this.query
      .readNote({ id: this.id })
      .then((result) => {
        if (!result.ok || !this.idle()) return;
        this.base = {
          revision: result.revision,
          markdown: result.markdown,
        };
        const shown = this.shown();
        const markdown = this.live?.() ?? shown.markdown;
        if (
          markdown.trim() !== result.markdown.trim() ||
          shown.frontmatter !== result.frontmatter
        ) {
          this.onReplace({
            markdown: result.markdown,
            frontmatter: result.frontmatter,
          });
        }
      })
      .catch((cause: unknown) => {
        log.warn("[pond note] couldn't reread the note file", cause);
      })
      .finally(() => {
        this.reading = false;
      });
  }
}
