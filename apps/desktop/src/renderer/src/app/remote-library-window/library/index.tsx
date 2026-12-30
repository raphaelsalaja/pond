import type { ApiSaveText } from "@pond/schema/api";
import { Button, Chip, Empty, Input } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  REMOTE_LIBRARY_MAX_PAGE,
  REMOTE_BROWSE_LIMIT,
  REMOTE_BULK_MAX,
  REMOTE_LIBRARY_PAGE_SIZE,
} from "@shared/remote-library-contracts";
import type {
  RemoteFolder,
  RemoteLibraryApi,
  RemoteScope,
  RemoteTag,
  RemoteTagGroup,
  RemoteView,
  RemoteSave,
  RemoteServer,
} from "@shared/remote-library-contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { Folders } from "../folders";
import { Organize } from "../organize";
import { Selection } from "../selection";
import { sameScope } from "../sidebar";
import { TagManager } from "../tags";
import { SmartFolders } from "../views";
import styles from "./styles.module.css";

const searchText = messages("search");

/** How often the window rereads the list while it is on screen. */
const REFRESH_MS = 15_000;

interface RemoteLibraryProps {
  api: RemoteLibraryApi;
  server: RemoteServer;
  onDisconnect: () => Promise<void>;
}

interface Listing {
  saves: Array<RemoteSave>;
  hasMore: boolean;
  /** The search these results answer, or null for the newest Saves. */
  query: string | null;
  /** The folder, tag or Smart Folder these Saves are in, or null. */
  scope: RemoteScope | null;
}

type View = Pick<Listing, "query" | "scope">;

const NEWEST: View = { query: null, scope: null };

const thumbnails = new Map<string, Promise<string | null>>();

function useThumbnail(api: RemoteLibraryApi, save: RemoteSave) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!save.thumbnail) return;
    let active = true;
    const pending = thumbnails.get(save.id) ?? api.thumbnail(save.id);
    thumbnails.set(save.id, pending);
    void pending.then((url) => {
      if (active) setSrc(url);
    });
    return () => {
      active = false;
    };
  }, [api, save.id, save.thumbnail]);
  return src;
}

function saveTitle(save: RemoteSave): string {
  return save.title?.trim() || save.siteName || hostOf(save.url) || "Untitled";
}

function hostOf(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? hostname : null;
  } catch {
    return null;
  }
}

/** Where a Save came from: its site for a link, its kind for a file. */
function origin(save: RemoteSave): string {
  const site = save.siteName ?? hostOf(save.url);
  if (site) return site;
  const kind = save.kind ?? "file";
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

const savedAtFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
});

function Card({
  api,
  save,
  selected,
  onSelect,
}: {
  api: RemoteLibraryApi;
  save: RemoteSave;
  selected: boolean;
  onSelect: (id: string, event: MouseEvent) => void;
}) {
  const src = useThumbnail(api, save);
  return (
    <li>
      <Button
        variant="bare"
        className={styles.card}
        aria-pressed={selected}
        onClick={(event) => onSelect(save.id, event)}
      >
        <span className={styles.preview}>
          {src ? (
            <img src={src} alt="" className={styles.image} />
          ) : (
            <span className={styles.kind}>{save.kind ?? "link"}</span>
          )}
        </span>
        <span className={styles.title}>{saveTitle(save)}</span>
        <span className={styles.meta}>{origin(save)}</span>
      </Button>
    </li>
  );
}

const UNREAD_EDIT =
  "Saved on the server. Pond couldn't read it back, so this may be out of date.";

/** Whether two lists hold the same names, in any order. */
function sameNames(a: ReadonlyArray<string>, b: ReadonlyArray<string>) {
  return a.length === b.length && a.every((name) => b.includes(name));
}

/** Tags typed together, separated by commas. */
function tagsIn(draft: string): Array<string> {
  return [
    ...new Set(
      draft
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

function Tags({
  api,
  save,
  onChange,
}: {
  api: RemoteLibraryApi;
  save: RemoteSave;
  onChange: (save: RemoteSave) => void;
}) {
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const edit = async (change: {
    add?: Array<string>;
    remove?: Array<string>;
  }) => {
    if (pending) return false;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.editTags({ id: save.id, ...change });
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      if (result.save) {
        onChange(result.save);
        return true;
      }
      const removed = new Set(change.remove);
      const kept = save.tags.filter((tag) => !removed.has(tag));
      onChange({
        ...save,
        tags: [
          ...kept,
          ...(change.add ?? []).filter((tag) => !kept.includes(tag)),
        ],
      });
      setNotice(UNREAD_EDIT);
      return true;
    } catch {
      setError("Pond couldn't send that change. Try again.");
      return false;
    } finally {
      setPending(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const add = tagsIn(draft);
    if (add.length > 0 && (await edit({ add }))) setDraft("");
  };

  return (
    <section className={styles.tags}>
      <h3 className={styles.label}>Tags</h3>
      {save.tags.length > 0 ? (
        <Chip.Root className={styles.chips}>
          {save.tags.map((tag) => (
            <Chip.Item key={tag} tone="tag">
              <Chip.Label>{tag}</Chip.Label>
              <Chip.Clear
                aria-label={`Remove tag ${tag}`}
                disabled={pending}
                onClick={() => void edit({ remove: [tag] })}
              />
            </Chip.Item>
          ))}
        </Chip.Root>
      ) : null}
      <form
        className={styles.add}
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <Input.Root size="sm">
          <Input.Field
            aria-label="Add Tag"
            placeholder="Add a tag"
            autoCapitalize="none"
            value={draft}
            onValueChange={setDraft}
            disabled={pending}
          />
        </Input.Root>
      </form>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={styles.text} role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

function Details({
  api,
  save,
  folders,
  onFolderCreated,
  onChange,
  onTrash,
}: {
  api: RemoteLibraryApi;
  save: RemoteSave;
  onChange: (save: RemoteSave) => void;
  onTrash: (save: RemoteSave) => void;
  folders: ReadonlyArray<RemoteFolder>;
  onFolderCreated: (folder: RemoteFolder) => void;
}) {
  const src = useThumbnail(api, save);
  const [text, setText] = useState<ApiSaveText | null>(null);
  useEffect(() => {
    let active = true;
    void api.text(save.id).then((result) => {
      if (active && result.ok) setText(result.text);
    });
    return () => {
      active = false;
    };
  }, [api, save.id]);
  const host = hostOf(save.url);
  const body = [text?.caption, text?.ocr, text?.transcript]
    .filter(Boolean)
    .join("\n\n");

  return (
    <aside className={styles.details} aria-label="Save Details">
      {src ? <img src={src} alt="" className={styles["detail-image"]} /> : null}
      <h2 className={styles["detail-title"]}>{saveTitle(save)}</h2>
      <p className={styles.meta}>
        {[
          origin(save),
          save.status === "ingesting" ? "Saving" : null,
          savedAtFormat.format(save.savedAt),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {host ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void api.openUrl(save.url)}
        >
          Open Link
        </Button>
      ) : null}
      {save.description ? (
        <p className={styles.text}>{save.description}</p>
      ) : null}
      <Tags api={api} save={save} onChange={onChange} />
      <Organize
        api={api}
        save={save}
        folders={folders}
        onFolderCreated={onFolderCreated}
        onChange={onChange}
        onTrash={onTrash}
      />
      {body ? (
        <section>
          <h3 className={styles.label}>Text</h3>
          <p className={styles.text}>{body}</p>
        </section>
      ) : null}
    </aside>
  );
}

function emptyTitle(listing: Listing) {
  if (listing.scope) return "No Saves Here";
  return listing.query ? "No Matches" : "No Saves Yet";
}

function emptyDescription(listing: Listing) {
  if (listing.scope) return "Nothing in this Library is in here yet.";
  return listing.query
    ? "Nothing in this Library matches that search."
    : "Paste a link above to save it to this Library.";
}

export function RemoteLibrary({
  api,
  server,
  onDisconnect,
}: RemoteLibraryProps) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [link, setLink] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  /** The selected Saves. One shows its details; more show the edits that apply to all of them. */
  const [selection, setSelection] = useState<Array<string>>([]);
  const selectedId = selection.length === 1 ? (selection[0] ?? null) : null;
  const setSelectedId = useCallback(
    (id: string | null) => setSelection(id ? [id] : []),
    [],
  );
  /** The Save just moved to Trash, while the window still offers to bring it back. */
  const [trashed, setTrashed] = useState<ReadonlyArray<string> | null>(null);

  const [folders, setFolders] = useState<Array<RemoteFolder>>([]);
  /** Counts folder reads and changes, so an answer asked for before a newer one, or before a change here, is dropped. */
  const folderReads = useRef(0);
  const loadFolders = useCallback(async () => {
    folderReads.current += 1;
    const mine = folderReads.current;
    const result = await api.folders();
    if (result.ok && mine === folderReads.current) setFolders(result.folders);
  }, [api]);
  useEffect(() => {
    let active = true;
    folderReads.current += 1;
    const mine = folderReads.current;
    void api.folders().then((result) => {
      if (active && result.ok && mine === folderReads.current) {
        setFolders(result.folders);
      }
    });
    return () => {
      active = false;
    };
  }, [api]);
  const [tags, setTags] = useState<Array<RemoteTag>>([]);
  const [groups, setGroups] = useState<Array<RemoteTagGroup>>([]);
  /** Counts tag reads, so an answer asked for before a newer one is dropped. */
  const tagReads = useRef(0);
  const loadTags = useCallback(async () => {
    tagReads.current += 1;
    const mine = tagReads.current;
    const result = await api.tags();
    if (!result.ok || mine !== tagReads.current) return;
    setTags(result.tags);
    setGroups(result.groups);
  }, [api]);
  useEffect(() => {
    let active = true;
    tagReads.current += 1;
    const mine = tagReads.current;
    void api.tags().then((result) => {
      if (!active || !result.ok || mine !== tagReads.current) return;
      setTags(result.tags);
      setGroups(result.groups);
    });
    return () => {
      active = false;
    };
  }, [api]);
  const [views, setViews] = useState<Array<RemoteView>>([]);
  /** Counts Smart Folder reads, so an answer asked for before a newer one is dropped. */
  const viewReads = useRef(0);
  const loadViews = useCallback(async () => {
    viewReads.current += 1;
    const mine = viewReads.current;
    const result = await api.views();
    if (result.ok && mine === viewReads.current) setViews(result.views);
  }, [api]);
  useEffect(() => {
    let active = true;
    viewReads.current += 1;
    const mine = viewReads.current;
    void api.views().then((result) => {
      if (active && result.ok && mine === viewReads.current) {
        setViews(result.views);
      }
    });
    return () => {
      active = false;
    };
  }, [api]);
  const fetchPage = useCallback(
    (view: View, offset: number, limit?: number) => {
      if (view.scope) return api.browse(view.scope);
      return view.query ? api.search(view.query) : api.list(offset, limit);
    },
    [api],
  );
  const addFolder = useCallback((folder: RemoteFolder) => {
    folderReads.current += 1;
    setFolders((all) => [
      ...all.filter((entry) => entry.id !== folder.id),
      folder,
    ]);
  }, []);

  /** Counts changes this window made to the list, so an older refresh never replaces a newer edit. */
  const changes = useRef(0);
  /** Counts changes to folders, tags and tag groups made here. */
  const organized = useRef(0);
  /**
   * Saves read back by an edit that was sent before such a change finished. One may still carry
   * a tag's old name, so it never replaces what the reload after the change showed.
   */
  const outdated = useRef(new WeakSet<RemoteSave>());
  const editing = useMemo<RemoteLibraryApi>(() => {
    const marked = async (sent: ReturnType<RemoteLibraryApi["edit"]>) => {
      const before = organized.current;
      const result = await sent;
      if (result.ok && result.save && before !== organized.current) {
        outdated.current.add(result.save);
      }
      return result;
    };
    return {
      ...api,
      editTags: (input) => marked(api.editTags(input)),
      edit: (input) => marked(api.edit(input)),
    };
  }, [api]);
  const shown = useRef<Listing | null>(null);
  useEffect(() => {
    shown.current = listing;
  }, [listing]);

  /** Rereads what is on screen when the window comes forward and every few seconds, to show edits made elsewhere. */
  useEffect(() => {
    let active = true;
    let busy = false;
    const refresh = async () => {
      const current = shown.current;
      if (busy || !current || current.saves.length > REMOTE_LIBRARY_MAX_PAGE) {
        return;
      }
      busy = true;
      const before = changes.current;
      const result = await fetchPage(
        current,
        0,
        Math.max(current.saves.length, REMOTE_LIBRARY_PAGE_SIZE),
      );
      busy = false;
      if (!active || !result.ok || before !== changes.current) return;
      if (JSON.stringify(result.saves) === JSON.stringify(current.saves)) {
        return;
      }
      setListing({
        saves: result.saves,
        hasMore: result.hasMore,
        query: current.query,
        scope: current.scope,
      });
    };
    const run = () => {
      /** A hidden window asks the server for nothing. */
      if (document.visibilityState !== "visible") return;
      void refresh();
      void loadFolders();
      void loadTags();
      void loadViews();
    };
    const timer = window.setInterval(run, REFRESH_MS);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, [fetchPage, loadFolders, loadTags, loadViews]);

  const apply = useCallback(
    (
      result: Awaited<ReturnType<RemoteLibraryApi["list"]>>,
      view: View,
      append: Listing | null,
    ) => {
      setLoading(false);
      setError(result.ok ? null : result.error);
      if (!result.ok) return;
      changes.current += 1;
      setListing({
        saves: append ? [...append.saves, ...result.saves] : result.saves,
        hasMore: result.hasMore,
        query: view.query,
        scope: view.scope,
      });
    },
    [],
  );

  const load = async (view: View, append: Listing | null) => {
    setLoading(true);
    apply(await fetchPage(view, append?.saves.length ?? 0), view, append);
  };

  /** Narrows the list to a folder, a tag or a Smart Folder, or back to every Save. */
  const open = (scope: RemoteScope | null) => {
    setSelectedId(null);
    setSearch("");
    void load({ query: null, scope }, null);
  };

  /** A folder, tag, tag group or Smart Folder changed on the server, so the sidebar and the Saves are read again. */
  const reloadAfterChange = useCallback(
    async (gone?: RemoteScope) => {
      organized.current += 1;
      const current = shown.current;
      /** What was removed or renamed away can't be listed any more, so the list goes back to every Save. */
      const shownNow =
        gone && sameScope(current?.scope ?? null, gone) ? null : current;
      const view: View =
        shownNow && (shownNow.query || shownNow.scope)
          ? { query: shownNow.query, scope: shownNow.scope }
          : NEWEST;
      await Promise.all([
        loadFolders(),
        loadTags(),
        loadViews(),
        (view === NEWEST
          ? api.list(
              0,
              Math.min(
                Math.max(shownNow?.saves.length ?? 0, REMOTE_LIBRARY_PAGE_SIZE),
                REMOTE_LIBRARY_MAX_PAGE,
              ),
            )
          : fetchPage(view, 0)
        ).then((result) => apply(result, view, null)),
      ]);
    },
    [api, apply, fetchPage, loadFolders, loadTags, loadViews],
  );

  useEffect(() => {
    let active = true;
    void api.list(0).then((result) => {
      if (active) apply(result, NEWEST, null);
    });
    return () => {
      active = false;
    };
  }, [api, apply]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSelectedId(null);
    void load({ query: search.trim() || null, scope: null }, null);
  };

  const submitLink = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !link.trim()) return;
    setSaving(true);
    setSaveStatus(null);
    setTrashed(null);
    const result = await api.save(link);
    setSaving(false);
    if (!result.ok) {
      setSaveStatus(result.error);
      return;
    }
    setLink("");
    setSaveStatus(
      result.created
        ? "Saved. The server is fetching it now."
        : "Already in this Library.",
    );
    setSearch("");
    setSelectedId(result.id);
    await load(NEWEST, null);
  };

  const replaceSave = useCallback(
    (changed: RemoteSave) => {
      changes.current += 1;
      if (outdated.current.has(changed)) {
        /** Its tags and folders may carry a name that is gone, so the server is read instead. */
        void reloadAfterChange();
        return;
      }
      const before = shown.current?.saves.find(
        (save) => save.id === changed.id,
      );
      setListing((current) =>
        current
          ? {
              ...current,
              saves: current.saves.map((save) =>
                save.id === changed.id ? changed : save,
              ),
            }
          : current,
      );
      /** Only an edit to a Save's folders or tags changes what the sidebar counts. */
      if (!before || !sameNames(before.folderIds, changed.folderIds)) {
        void loadFolders();
      }
      if (!before || !sameNames(before.tags, changed.tags)) void loadTags();
    },
    [loadFolders, loadTags, reloadAfterChange],
  );

  const dropTrashed = useCallback(
    (gone: ReadonlyArray<string>) => {
      setSelectedId(null);
      setSaveStatus(null);
      setTrashed(gone);
      changes.current += 1;
      setListing((current) =>
        current
          ? {
              ...current,
              saves: current.saves.filter((save) => !gone.includes(save.id)),
            }
          : current,
      );
      /** Folder and tag counts leave out Saves in Trash. */
      void loadFolders();
      void loadTags();
    },
    [setSelectedId, loadFolders, loadTags],
  );
  const removeTrashed = useCallback(
    (gone: RemoteSave) => dropTrashed([gone.id]),
    [dropTrashed],
  );

  /** Adds to the selection with Command or Control, extends it with Shift, and otherwise selects one Save. */
  const pick = (id: string, event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey) {
      setSelection((current) =>
        current.includes(id)
          ? current.filter((entry) => entry !== id)
          : [...current, id].slice(-REMOTE_BULK_MAX),
      );
      return;
    }
    const order = (listing?.saves ?? []).map((save) => save.id);
    const from = order.indexOf(selection.at(-1) ?? "");
    const to = order.indexOf(id);
    if (event.shiftKey && from !== -1 && to !== -1) {
      const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSelection((current) =>
        [...new Set([...current, ...range])].slice(-REMOTE_BULK_MAX),
      );
      return;
    }
    setSelection([id]);
  };

  const restore = async (gone: ReadonlyArray<string>) => {
    setTrashed(null);
    const [only] = gone;
    try {
      const result =
        gone.length === 1 && only
          ? await api.edit({ kind: "restore", id: only })
          : await api.editMany({ kind: "restore", ids: [...gone] });
      if (!result.ok) {
        setSaveStatus(result.error);
        return;
      }
    } catch {
      setSaveStatus("Pond couldn't send that change. Try again.");
      return;
    }
    setSelection([...gone]);
    await load(listing ?? NEWEST, null);
  };

  const saves = listing?.saves ?? [];
  const scope = listing?.scope ?? null;
  /** A selected Save that left the list, by a refresh or an edit made elsewhere, is no longer selected. */
  const chosen = selection.filter((id) => saves.some((save) => save.id === id));
  const selected = saves.find((save) => save.id === selectedId) ?? null;
  const host = new URL(server.address).host;

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1 className={styles.name}>{server.libraryName}</h1>
          <p className={styles.meta}>
            {host} · Pond {server.version}
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void onDisconnect()}
        >
          Disconnect
        </Button>
      </header>
      <div className={styles.bar}>
        <form className={styles.search} onSubmit={submitSearch} role="search">
          <Input.Root size="sm">
            <Input.Field
              type="search"
              aria-label="Search"
              placeholder={searchText("placeholder")}
              value={search}
              onValueChange={setSearch}
            />
          </Input.Root>
        </form>
        <form className={styles.save} onSubmit={submitLink} noValidate>
          <Input.Root size="sm">
            <Input.Field
              type="url"
              aria-label="Link to Save"
              placeholder="Paste a link to save"
              autoCapitalize="none"
              spellCheck={false}
              value={link}
              onValueChange={setLink}
              disabled={saving}
            />
          </Input.Root>
          <Button type="submit" size="sm" loading={saving} disabled={saving}>
            Save
          </Button>
        </form>
      </div>
      <div className={styles.notice} role="status">
        {trashed ? (
          <>
            <span>
              {trashed.length === 1
                ? "Moved to Trash on the server."
                : `Moved ${trashed.length} Saves to Trash on the server.`}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void restore(trashed)}
            >
              Undo
            </Button>
          </>
        ) : (
          (saveStatus ??
          "Browse, search, save links and organize Saves, folders, tags and Smart Folders here.")
        )}
      </div>
      <div className={styles.body}>
        <div className={styles.sidebar}>
          <Button
            variant="bare"
            className={styles.all}
            aria-pressed={Boolean(listing && !listing.scope && !listing.query)}
            onClick={() => open(null)}
          >
            All Saves
          </Button>
          <Folders
            api={api}
            folders={folders}
            selected={scope}
            onSelect={open}
            onChanged={reloadAfterChange}
          />
          <SmartFolders
            api={api}
            views={views}
            selected={scope}
            onSelect={open}
            onChanged={reloadAfterChange}
          />
          <TagManager
            api={api}
            tags={tags}
            groups={groups}
            selected={scope}
            onSelect={open}
            onChanged={reloadAfterChange}
          />
        </div>
        <div className={styles.list}>
          {error ? (
            <Empty.Root>
              <Empty.Title>Can&apos;t Load Saves</Empty.Title>
              <Empty.Description>{error}</Empty.Description>
              <Empty.Action>
                <Button onClick={() => void load(listing ?? NEWEST, null)}>
                  Try Again
                </Button>
              </Empty.Action>
            </Empty.Root>
          ) : null}
          {!error && listing && saves.length === 0 ? (
            <Empty.Root>
              <Empty.Title>{emptyTitle(listing)}</Empty.Title>
              <Empty.Description>{emptyDescription(listing)}</Empty.Description>
            </Empty.Root>
          ) : null}
          {saves.length > 0 ? (
            <ul className={styles.grid} aria-label="Saves">
              {saves.map((save) => (
                <Card
                  key={save.id}
                  api={api}
                  save={save}
                  selected={selection.includes(save.id)}
                  onSelect={pick}
                />
              ))}
            </ul>
          ) : null}
          {listing?.hasMore && listing.scope && !error ? (
            <p className={styles.limit}>
              Showing the first {REMOTE_BROWSE_LIMIT} Saves.
            </p>
          ) : null}
          {listing?.hasMore && !listing.scope && !error ? (
            <div className={styles.more}>
              <Button
                variant="secondary"
                loading={loading}
                disabled={loading}
                onClick={() => void load(NEWEST, listing)}
              >
                Load More
              </Button>
            </div>
          ) : null}
        </div>
        {selected ? (
          <Details
            key={selected.id}
            api={editing}
            save={selected}
            folders={folders}
            onFolderCreated={addFolder}
            onChange={replaceSave}
            onTrash={removeTrashed}
          />
        ) : null}
        {chosen.length > 1 ? (
          <Selection
            api={api}
            ids={chosen}
            folders={folders}
            tagsIn={tagsIn}
            onChanged={reloadAfterChange}
            onTrashed={dropTrashed}
            onClear={() => setSelection([])}
          />
        ) : null}
      </div>
    </div>
  );
}
