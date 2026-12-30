import type { ApiSaveText } from "@pond/schema/api";
import { Button, Chip, Dialog, Empty, Input } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  REMOTE_LIBRARY_MAX_PAGE,
  REMOTE_BROWSE_LIMIT,
  REMOTE_BULK_MAX,
  REMOTE_LIBRARY_PAGE_SIZE,
  REMOTE_SAVE_TITLE_MAX,
} from "@shared/remote-library-contracts";
import type {
  RemoteFolder,
  RemoteLibraryApi,
  RemotePlace,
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
/** A Smart Folder's list is reread on every fourth refresh, once a minute, and when the window comes forward. */
const SLOW_REFRESH_EVERY = 4;

/** Said when what the list was narrowed to was removed on the server by someone else. */
const LOST_SCOPE: Record<"folder" | "tag" | "view", string> = {
  folder: "That folder is no longer on the server. Showing all Saves.",
  tag: "That tag is no longer on the server. Showing all Saves.",
  view: "That Smart Folder is no longer on the server. Showing all Saves.",
};

/** The Library's fixed lists, as the sidebar names them, with what each says when it holds nothing. */
const PLACES: ReadonlyArray<{
  place: RemotePlace;
  label: string;
  emptyTitle: string;
  emptyDescription: string;
}> = [
  {
    place: "inbox",
    label: "Inbox",
    emptyTitle: "Inbox Is Empty",
    emptyDescription: "Saves that need review on the server show up here.",
  },
  {
    place: "uncategorized",
    label: "Uncategorized",
    emptyTitle: "No Uncategorized Saves",
    emptyDescription: "Every Save in this Library is in a folder.",
  },
  {
    place: "untagged",
    label: "Untagged",
    emptyTitle: "No Untagged Saves",
    emptyDescription: "Every Save in this Library has a tag.",
  },
  {
    place: "trash",
    label: "Trash",
    emptyTitle: "Trash Is Empty",
    emptyDescription: "Saves moved to Trash on the server show up here.",
  },
];

function placeOf(listing: Listing) {
  const scope = listing.scope;
  return scope?.kind === "place"
    ? PLACES.find((entry) => entry.place === scope.place)
    : undefined;
}

/** What to say after Saves come back from Trash. */
function backFromTrashNote(asked: number, missing: number) {
  return (
    restoredNote(asked, missing) ??
    (asked === 1
      ? "1 Save is back in the Library."
      : `${asked} Saves are back in the Library.`)
  );
}

/** A menu or dialog that is open, not one already closing; keys meant for it aren't the list's. */
const OPEN_LAYER = ["menu", "dialog", "alertdialog"]
  .map((role) => `[role="${role}"]:not([data-closed])`)
  .join(", ");

/** Said when a click would select more Saves than one edit can change. */
const SELECTION_FULL = `You can select up to ${REMOTE_BULK_MAX} Saves at once.`;

/** What to say after Undo, when some of the Saves were deleted for good on the server meanwhile. */
function restoredNote(asked: number, missing: number) {
  if (missing === 0) return null;
  if (missing === asked) {
    return asked === 1
      ? "That Save was deleted for good on the server and can't come back."
      : "Those Saves were deleted for good on the server and can't come back.";
  }
  const back = asked - missing;
  return `${back === 1 ? "1 Save is" : `${back} Saves are`} back. ${
    missing === 1 ? "1 was" : `${missing} were`
  } deleted for good on the server.`;
}

/** Whether a folder is `ancestor` or sits anywhere under it. */
function isUnder(
  folders: ReadonlyArray<RemoteFolder>,
  id: string,
  ancestor: string,
) {
  const seen = new Set<string>();
  for (
    let at: string | null = id;
    at && !seen.has(at);
    at = folders.find((folder) => folder.id === at)?.parentId ?? null
  ) {
    if (at === ancestor) return true;
    seen.add(at);
  }
  return false;
}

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
  onRestore,
  restoring,
}: {
  api: RemoteLibraryApi;
  save: RemoteSave;
  onChange: (save: RemoteSave) => void;
  onTrash: (save: RemoteSave) => void;
  /** Brings a Save in Trash back to the Library. */
  onRestore: (save: RemoteSave) => void;
  restoring: boolean;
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
  /** Asks for a name and sends it. A refusal is thrown, so the dialog stays open and shows the reason. */
  const rename = () =>
    Dialog.prompt({
      title: "Rename Save",
      placeholder: "Name",
      initialValue: save.title?.trim() ?? "",
      confirmLabel: "Rename",
      confirmVariant: "primary",
      emptyError: "Enter a name.",
      onConfirm: async (typed) => {
        const title = typed.trim();
        /** Said here too, so a long name is refused in the dialog and never cut short. */
        if (title.length > REMOTE_SAVE_TITLE_MAX) {
          throw new Error(
            `A name holds up to ${REMOTE_SAVE_TITLE_MAX} characters.`,
          );
        }
        if (title === save.title) return;
        const result = await api.edit({ kind: "title", id: save.id, title });
        if (!result.ok) throw new Error(result.error);
        onChange(result.save ?? { ...save, title });
      },
    });
  const host = hostOf(save.url);
  const body = [text?.caption, text?.ocr, text?.transcript]
    .filter(Boolean)
    .join("\n\n");

  return (
    <aside className={styles.details} aria-label="Save Details">
      {src ? <img src={src} alt="" className={styles["detail-image"]} /> : null}
      <div className={styles["detail-head"]}>
        <h2 className={styles["detail-title"]}>{saveTitle(save)}</h2>
        {save.deletedAt === null ? (
          <Button size="sm" variant="ghost" onClick={rename}>
            Rename
          </Button>
        ) : null}
      </div>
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
      {save.deletedAt === null ? (
        <>
          <Tags api={api} save={save} onChange={onChange} />
          <Organize
            api={api}
            save={save}
            folders={folders}
            onFolderCreated={onFolderCreated}
            onChange={onChange}
            onTrash={onTrash}
          />
        </>
      ) : (
        <>
          <p className={styles.text}>
            In Trash on the server. Restore it to edit it.
          </p>
          <Button
            size="sm"
            variant="secondary"
            loading={restoring}
            disabled={restoring}
            onClick={() => onRestore(save)}
          >
            Restore from Trash
          </Button>
        </>
      )}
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
  const place = placeOf(listing);
  if (place) return place.emptyTitle;
  if (listing.scope) return "No Saves Here";
  return listing.query ? "No Matches" : "No Saves Yet";
}

function emptyDescription(listing: Listing) {
  const place = placeOf(listing);
  if (place) return place.emptyDescription;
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
  /** The Saves picked. Ones that have since left the list stay here unseen: `chosen` is what is selected. */
  const [selection, setSelection] = useState<Array<string>>([]);
  /**
   * Where a Shift-click extends from: the Save last clicked without Shift, and what was selected
   * then. Each Shift-click selects that plus the range from the Save, so a second one turns the
   * range round the Save instead of adding to the first range.
   */
  const [anchor, setAnchor] = useState<{
    id: string;
    base: ReadonlyArray<string>;
  } | null>(null);
  const setSelectedId = useCallback((id: string | null) => {
    setSelection(id ? [id] : []);
    setAnchor(id ? { id, base: [id] } : null);
  }, []);
  /** The Saves this window just moved to Trash, while it still offers to bring them back. */
  const [trashed, setTrashed] = useState<ReadonlyArray<string> | null>(null);
  const [restoring, setRestoring] = useState(false);

  const [folders, setFolders] = useState<Array<RemoteFolder>>([]);
  /** Counts folder reads and changes, so an answer asked for before a newer one, or before a change here, is dropped. */
  const folderReads = useRef(0);
  const loadFolders = useCallback(async () => {
    folderReads.current += 1;
    const mine = folderReads.current;
    const result = await api.folders();
    if (!result.ok || mine !== folderReads.current) return null;
    setFolders(result.folders);
    return result.folders;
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
    if (!result.ok || mine !== tagReads.current) return null;
    setTags(result.tags);
    setGroups(result.groups);
    return result.tags;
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
    if (!result.ok || mine !== viewReads.current) return null;
    setViews(result.views);
    return result.views;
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
  /**
   * An edit to several Saves counts as a change from the moment it is sent, so a single-Save
   * edit still in flight is read again instead of putting its older copy over the list.
   */
  const bulk = useMemo<RemoteLibraryApi>(
    () => ({
      ...api,
      editMany(input) {
        organized.current += 1;
        return api.editMany(input);
      },
    }),
    [api],
  );
  const shown = useRef<Listing | null>(null);
  useEffect(() => {
    shown.current = listing;
  }, [listing]);
  /** The folders as last read, to tell which ones sat under a folder that was just removed. */
  const known = useRef<ReadonlyArray<RemoteFolder>>([]);
  useEffect(() => {
    known.current = folders;
  }, [folders]);

  /** Counts list requests, so an answer to an older one never replaces a newer list. */
  const requests = useRef(0);
  /** The list that couldn't be loaded, which Try Again asks for again. */
  const [failed, setFailed] = useState<View | null>(null);

  const apply = useCallback(
    (
      result: Awaited<ReturnType<RemoteLibraryApi["list"]>>,
      view: View,
      append: Listing | null,
    ) => {
      setLoading(false);
      setError(result.ok ? null : result.error);
      setFailed(result.ok ? null : view);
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

  const load = useCallback(
    async (view: View, append: Listing | null) => {
      requests.current += 1;
      const mine = requests.current;
      setLoading(true);
      const result = await fetchPage(view, append?.saves.length ?? 0);
      /** A folder clicked after this one was asked for wins, however late this answer is. */
      if (mine === requests.current) apply(result, view, append);
    },
    [apply, fetchPage],
  );

  /** Rereads what is on screen when the window comes forward and every few seconds, to show edits made elsewhere. */
  useEffect(() => {
    let active = true;
    let busy = false;
    let ticks = 0;
    const refresh = async (everything: boolean) => {
      const current = shown.current;
      if (busy || !current || current.saves.length > REMOTE_LIBRARY_MAX_PAGE) {
        return;
      }
      /** A Smart Folder or a fixed list costs the server a query over up to 500 Saves each time, so it is read less often. */
      const costly =
        current.scope?.kind === "view" || current.scope?.kind === "place";
      if (costly && !everything) return;
      busy = true;
      const before = changes.current;
      const asked = requests.current;
      const result = await fetchPage(
        current,
        0,
        Math.max(current.saves.length, REMOTE_LIBRARY_PAGE_SIZE),
      );
      busy = false;
      if (
        !active ||
        !result.ok ||
        before !== changes.current ||
        asked !== requests.current
      ) {
        return;
      }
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
    /** A folder, tag or Smart Folder removed elsewhere can't be listed any more, so the list goes back to every Save and says why. */
    const leaveLostScope = async () => {
      const [folderList, tagList, viewList] = await Promise.all([
        loadFolders(),
        loadTags(),
        loadViews(),
      ]);
      const scope = shown.current?.scope;
      /** The Library's fixed lists are always there. */
      if (!active || !scope || scope.kind === "place") return;
      const lost =
        scope.kind === "folder"
          ? folderList && !folderList.some((entry) => entry.id === scope.id)
          : scope.kind === "tag"
            ? tagList && !tagList.some((entry) => entry.name === scope.name)
            : viewList && !viewList.some((entry) => entry.id === scope.id);
      if (!lost) return;
      setSelectedId(null);
      setSaveStatus(LOST_SCOPE[scope.kind]);
      void load(NEWEST, null);
    };
    const run = (everything: boolean) => {
      /** A hidden window asks the server for nothing. */
      if (document.visibilityState !== "visible") return;
      void refresh(everything);
      void leaveLostScope();
    };
    const timer = window.setInterval(() => {
      ticks += 1;
      run(ticks % SLOW_REFRESH_EVERY === 0);
    }, REFRESH_MS);
    const comeForward = () => run(true);
    window.addEventListener("focus", comeForward);
    document.addEventListener("visibilitychange", comeForward);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", comeForward);
      document.removeEventListener("visibilitychange", comeForward);
    };
  }, [fetchPage, load, loadFolders, loadTags, loadViews, setSelectedId]);

  /** Narrows the list to a folder, a tag or a Smart Folder, or back to every Save. */
  const open = (scope: RemoteScope | null) => {
    setSelectedId(null);
    setSaveStatus(null);
    setSearch("");
    void load({ query: null, scope }, null);
  };

  /** A folder, tag, tag group or Smart Folder changed on the server, so the sidebar and the Saves are read again. */
  const reloadAfterChange = useCallback(
    async (gone?: RemoteScope) => {
      organized.current += 1;
      requests.current += 1;
      const mine = requests.current;
      const current = shown.current;
      const scope = current?.scope ?? null;
      /** What was removed or renamed away can't be listed any more, and neither can a folder under a removed one. */
      const left =
        gone &&
        (sameScope(scope, gone) ||
          (gone.kind === "folder" &&
            scope?.kind === "folder" &&
            isUnder(known.current, scope.id, gone.id)));
      const shownNow = left ? null : current;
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
        ).then((result) => {
          if (mine === requests.current) apply(result, view, null);
        }),
      ]);
    },
    [api, apply, fetchPage, loadFolders, loadTags, loadViews],
  );

  useEffect(() => {
    let active = true;
    const asked = requests.current;
    void api.list(0).then((result) => {
      if (active && asked === requests.current) apply(result, NEWEST, null);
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
    (gone: ReadonlyArray<string>, behind = false) => {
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
      /** Some of the Saves were already in Trash, so the list is behind the server and is read again. */
      if (behind) {
        void reloadAfterChange();
        return;
      }
      /** Folder and tag counts leave out Saves in Trash. */
      void loadFolders();
      void loadTags();
    },
    [setSelectedId, loadFolders, loadTags, reloadAfterChange],
  );
  /** Several Saves changed on the server, so the sidebar and the Saves are read again. */
  const changedMany = useCallback(
    async (message: string) => {
      setSaveStatus(message);
      await reloadAfterChange();
    },
    [reloadAfterChange],
  );
  const removeTrashed = useCallback(
    (gone: RemoteSave) => dropTrashed([gone.id]),
    [dropTrashed],
  );

  const saves = listing?.saves ?? [];
  const scope = listing?.scope ?? null;
  /** A picked Save that left the list, by a refresh or an edit made elsewhere, is no longer selected. */
  const chosen = selection.filter((id) => saves.some((save) => save.id === id));
  const selectedId = chosen.length === 1 ? (chosen[0] ?? null) : null;
  const selected = saves.find((save) => save.id === selectedId) ?? null;
  const inTrash = scope?.kind === "place" && scope.place === "trash";

  /** Adds to the selection with Command or Control, extends it with Shift, and otherwise selects one Save. */
  const pick = (id: string, event: MouseEvent) => {
    setSaveStatus(null);
    if (event.metaKey || event.ctrlKey) {
      if (!chosen.includes(id) && chosen.length >= REMOTE_BULK_MAX) {
        setSaveStatus(SELECTION_FULL);
        return;
      }
      const next = chosen.includes(id)
        ? chosen.filter((entry) => entry !== id)
        : [...chosen, id];
      setSelection(next);
      setAnchor({ id, base: next });
      return;
    }
    const order = saves.map((save) => save.id);
    /** If the Save clicked last has left the list, the range starts at the last one still selected. */
    const start =
      anchor && order.includes(anchor.id)
        ? anchor
        : { id: chosen.at(-1) ?? "", base: chosen };
    const from = order.indexOf(start.id);
    const to = order.indexOf(id);
    if (event.shiftKey && from !== -1 && to !== -1) {
      /** The range runs from the anchor to the click, so a full selection keeps the Saves nearest the anchor. */
      const range =
        from <= to
          ? order.slice(from, to + 1)
          : order.slice(to, from + 1).toReversed();
      const picked = [
        ...new Set([
          ...start.base.filter((entry) => order.includes(entry)),
          ...range,
        ]),
      ];
      if (picked.length > REMOTE_BULK_MAX) setSaveStatus(SELECTION_FULL);
      setSelection(picked.slice(0, REMOTE_BULK_MAX));
      setAnchor(start);
      return;
    }
    setSelection([id]);
    setAnchor({ id, base: [id] });
  };

  const clearSelection = useCallback(() => {
    setSelection([]);
    setAnchor(null);
    setSaveStatus(null);
  }, []);

  /** Selects every listed Save, up to as many as one edit can change. */
  const hasMore = Boolean(listing?.hasMore);
  const listed = listing?.saves;
  const selectAll = useCallback(() => {
    const ids = (listed ?? []).map((save) => save.id);
    if (ids.length === 0) return;
    setSelection(ids.slice(0, REMOTE_BULK_MAX));
    setAnchor(null);
    setSaveStatus(
      ids.length > REMOTE_BULK_MAX
        ? SELECTION_FULL
        : hasMore
          ? `Selected the ${ids.length} Saves listed. The server has more.`
          : null,
    );
  }, [hasMore, listed]);

  /** Command or Control with A selects every listed Save, unless a field is being typed in or a menu or dialog is open. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "a" || event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (document.querySelector(OPEN_LAYER)) return;
      if (document.activeElement?.matches("input, textarea")) return;
      event.preventDefault();
      selectAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectAll]);

  /** Escape clears the selection, unless a menu or dialog is open or a field is being typed in. */
  const hasSelection = chosen.length > 0;
  useEffect(() => {
    if (!hasSelection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(OPEN_LAYER)) return;
      if (document.activeElement?.matches("input, textarea")) return;
      clearSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearSelection, hasSelection]);

  /** The Save panels go away after Trash and take focus with them, so focus goes to Undo. */
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (trashed) notice.current?.querySelector("button")?.focus();
  }, [trashed]);

  /**
   * Brings back what this window moved to Trash. Undo stays until the server has done it, so a
   * timeout or a refusal never strands the Saves in Trash.
   */
  const restore = async (gone: ReadonlyArray<string>) => {
    if (restoring) return;
    setRestoring(true);
    try {
      const result = await api.editMany({ kind: "restore", ids: [...gone] });
      if (!result.ok) {
        setSaveStatus(result.error);
        return;
      }
      setTrashed(null);
      setSaveStatus(restoredNote(gone.length, result.missing));
    } catch {
      setSaveStatus("Pond couldn't send that change. Try again.");
      return;
    } finally {
      setRestoring(false);
    }
    setSelection([...gone]);
    setAnchor(null);
    await load(listing ?? NEWEST, null);
  };

  /** Brings Saves shown in Trash back to the Library; they leave the list. */
  const [unTrashing, setUnTrashing] = useState(false);
  const restoreFromTrash = async (ids: ReadonlyArray<string>) => {
    if (unTrashing) return;
    setUnTrashing(true);
    try {
      const result = await bulk.editMany({ kind: "restore", ids: [...ids] });
      if (!result.ok) {
        setSaveStatus(result.error);
        void reloadAfterChange();
        return;
      }
      clearSelection();
      /**
       * Undo goes with it: beside "is back in the Library" it would read as undoing the restore,
       * and whatever else that Undo held is still listed here to restore.
       */
      setTrashed(null);
      setSaveStatus(backFromTrashNote(ids.length, result.missing));
      await reloadAfterChange();
    } catch {
      setSaveStatus("Pond couldn't send that change. Try again.");
    } finally {
      setUnTrashing(false);
    }
  };

  /** A refused edit may have been refused because the window is behind the server, so it reads again. */
  const refused = useCallback(
    (message: string) => {
      setSaveStatus(message);
      void reloadAfterChange();
    },
    [reloadAfterChange],
  );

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
      <div className={styles.notice} role="status" ref={notice}>
        {trashed ? (
          <>
            <span>
              {saveStatus ??
                (trashed.length === 1
                  ? "Moved to Trash on the server."
                  : `Moved ${trashed.length} Saves to Trash on the server.`)}
            </span>
            <Button
              size="sm"
              variant="secondary"
              loading={restoring}
              disabled={restoring}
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
          <nav className={styles.places} aria-label="Library">
            <Button
              variant="bare"
              className={styles.all}
              aria-pressed={Boolean(
                listing && !listing.scope && !listing.query,
              )}
              onClick={() => open(null)}
            >
              All Saves
            </Button>
            {PLACES.map(({ place, label }) => (
              <Button
                key={place}
                variant="bare"
                className={styles.all}
                aria-pressed={sameScope(scope, { kind: "place", place })}
                onClick={() => open({ kind: "place", place })}
              >
                {label}
              </Button>
            ))}
          </nav>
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
            folders={folders}
            tags={tags}
            groups={groups}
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
                <Button
                  onClick={() => void load(failed ?? listing ?? NEWEST, null)}
                >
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
                  selected={chosen.includes(save.id)}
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
            onRestore={(save) => void restoreFromTrash([save.id])}
            restoring={unTrashing}
          />
        ) : null}
        {chosen.length > 1 && inTrash ? (
          <aside className={styles.details} aria-label="Selected Saves">
            <h2 className={styles["detail-title"]}>
              {chosen.length} Saves Selected
            </h2>
            <p className={styles.text}>In Trash on the server.</p>
            <Button
              size="sm"
              variant="secondary"
              loading={unTrashing}
              disabled={unTrashing}
              onClick={() => void restoreFromTrash(chosen)}
            >
              Restore from Trash
            </Button>
            <Button size="sm" variant="ghost" onClick={clearSelection}>
              Clear
            </Button>
          </aside>
        ) : null}
        {chosen.length > 1 && !inTrash ? (
          <Selection
            api={bulk}
            ids={chosen}
            saves={saves.filter((save) => chosen.includes(save.id))}
            onSelectAll={
              chosen.length < Math.min(saves.length, REMOTE_BULK_MAX)
                ? selectAll
                : undefined
            }
            folders={folders}
            tagsIn={tagsIn}
            onChanged={changedMany}
            onRefused={refused}
            onTrashed={dropTrashed}
            onClear={clearSelection}
          />
        ) : null}
      </div>
    </div>
  );
}
