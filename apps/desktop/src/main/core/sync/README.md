# `core/sync`

Top-level sync orchestration: turn "import everything I've saved through an
Account or Watch" into idempotent enqueues into the URL-first ingest pipeline,
safely and incrementally.

`syncAccount(accountId, opts)` is the Account unit of work.
`syncSource(source, opts)` coordinates every Account and Watch for one Source,
and `syncAllSources(opts)` fans out across connected Sources. They accept
`{ trigger: "manual" | "cron", maxItems?, forceFull? }`.

## How a run flows

```
syncAccount(accountId)
  → loadSyncBaseline(account, forceFull)  # full set OR bounded recent window
  → harvestSourceList / harvestTwitterBookmarks  # paced by the governor, early-stops on known ids
  → dedupe vs knownIds → fresh / recovery
  → enqueue(fresh + recovery)             # one chunked, transactional insert path
  → persistWatermark(accountId)           # only AFTER a successful enqueue
```

### Incremental cursor (watermark)

Per-Account state lives under `prefs.sync.accounts[accountId].sync`
(`SourceSyncPrefs`).

- `highWaterMark` — most recent source id we've enqueued (lists are newest-first).
- `lastFullSyncAt` — gates the expensive full-list walk vs the cheap incremental
  walk. A run is **full** on the very first sync (none recorded) or when
  `forceFull` is set; otherwise it's **incremental**.
- `knownCount` — library size at last sync (UI + sanity).
- `runningSince` — set while a run is in flight, cleared when it finishes. A value
  still present at startup means the previous run was interrupted (crash /
  force-quit); `recoverInterruptedSyncs()` clears it and records an honest
  `lastError: "interrupted"` so the UI never shows a stuck spinner. Re-running is
  safe because watermarks are only advanced after a successful enqueue.

Incremental runs load only a bounded **recent window** of known ids
(`RECENT_KNOWN_WINDOW`) instead of the whole library, and the harvesters
**early-stop** once they hit a streak of already-known ids — so a no-op sync is
cheap and a sync with N new items walks roughly N items, not the entire backlog.
A split slide adds its post's Source ID (`rawJson.split.sourceId`) to the known
ids, so the post isn't fetched again while any slide survives.

Deleting a Save keeps that Source ID known to automatic fetching. Trash still
holds the row, and permanently removing it records the Source ID in
`deleted_source_ids` and in the Library's `deleted-sources/` folder, which
every computer that opens the Library merges into its index. Scheduled fetches, Fetch New Saves, and Watches skip
those ids, so a bookmark, collection item, or watched post you deleted is not
downloaded again. Fetch Older Saves (`forceFull`) leaves them out of the known
set, and that explicit walk can import them again. A purge that releases an import-filtered Save, rolls
back a split, or rolls back an Eagle import does not record the id, because
those deletes exist so a later fetch can import the source again.

### Healing Saves from a Seed

X and Threads list walks read each post's full Capture, so their syncs carry a
Seed. `loadSyncRecovery` (`sync-recovery.ts`) finds the posts such a sync can
heal, and every one it sees in the list with a Seed is queued as recovery:

- Saves whose ingest failed, and Saves still `ingesting` with a task that
  already failed and waits to retry (`healable-saves.ts`). Enqueue replaces
  their Capture with the Seed and resets their tasks, so the next attempt skips
  the harvest that kept failing. A retrying Save that already holds a fresh
  Capture keeps its own retries, so a Save failing for another reason still
  settles.
- Posts deleted while their Save was still ingesting or failed and held no
  Capture. Their `deleted_source_ids` row has `incomplete` set: the Save never
  showed its content, so deleting it most likely cleared a broken row. The tombstone still
  bars bare imports, Watches, and Sources without Seeds. Only a sync holding a
  Seed brings the post back, and the tombstone is dropped once its Save exists
  again. Deleting a Save that held a Capture, finished or not, makes the
  tombstone complete for good, so a post whose media can never download comes
  back at most once.

**Full re-sync escape hatch:** pass `forceFull: true` (exposed over IPC via
`syncRunNow` / `syncRunAll`) to ignore the watermark and walk the whole remote
list — for drift recovery.

### Import scope

`SourceSyncPrefs.importScope` says which lists an Account imports. Omitted
means everything, so Accounts connected before scopes existed keep their
behavior. `listHarvestPlan` (`import-scope.ts`) turns the scope into the walks
a run makes: excluded lists are never requested, rather than harvested and
filtered afterward.

- Instagram, Threads, X, and YouTube: Saved and Liked, each on its own walk.
  Threads reads each list by replaying the feed query its page fires
  (`THREADS_LIST_PAGES` in `harvest/threads/list.ts`). X Likes
  used to be the `syncLikes` switch; `accountImportScope` (`shared/import-scope.ts`)
  reads an old `syncLikes: false` as Bookmarks only.
  An X or Threads backfill that runs out of requests stores the list and page it
  stopped at (`saved:<cursor>`, `list-resume.ts`), and the next run continues
  there before it starts the next list.
- Reddit and TikTok: Saved and Liked come from one walk, which reads
  `ListHarvestArgs.listKinds` and skips the listing or tab you left out.
- Collections narrow the saved list: Pinterest boards, Instagram and TikTok
  collections, X bookmark folders, and YouTube playlists (Watch Later stays the
  default). Picking TikTok collections drops the Favorites tab from its single
  walk; Liked Videos still comes from that walk. A TikTok collection is read by
  id from `/api/collection/item_list/`, because its page also links videos
  outside the collection.
  `listSourceCollections` and `harvestSourceCollections`
  (`harvest-window/harvest-list.ts`) load and walk them.
- Cosmos and Are.na import every list. Are.na pages the v3 contents
  API (`per=100`, newest first) and resumes from the next page when a run
  stops before `has_more_pages` is false, so the first page is not recorded
  as a finished all-time sync.
- GitHub walks your Stars tab in the signed-in window, 30 repos a page
  (`harvest/github/list.ts`). Stars show no date, but each page's Next cursor
  holds its last star's time, so the `since` limit (`sinceDate: "saved"`) ends
  on the first page that reaches past it and may bring in up to a page of older
  stars. A walk that reads every star from the top (`complete`) takes the Saved
  label off repos you unstarred; the saves stay.
- Substack reads saved and liked posts in one walk of the signed-in reader API.
  Subscriptions are a third list kind (`subscription`): at most every six hours
  the run reads each subscribed publication's RSS feed and imports posts
  published since `lastSubscriptionCheckAt`, or the last week on the first
  pass, capped at 50 a run. Posts key by `<subdomain>.substack.com/p/<slug>`;
  a reader link that only carries an id keys by `p-<id>`, and sync keeps that
  id once it's known.
- Tumblr, Savee, Behance, Dribbble, and Unsplash each import one list, read
  from the site's own web API with your session: Tumblr likes (`www/api/v2`),
  Savee saves and Behance appreciations (GraphQL), Dribbble likes (the
  profile's XHR pages), and Unsplash bookmarks (`/napi`). Likes and
  appreciations are stamped `liked`; saves and bookmarks stay `saved`. An
  Unsplash walk that reads every bookmark from page 1 is `complete`, so a
  removed bookmark loses its Saved label.
- Vimeo reads Likes and Watch Later on separate walks of the legacy list pages,
  then fills each page from the viewer-token API. Its resume cursor names the
  list and page (`liked:101`), so a backfill continues the walk it stopped in.
- Bluesky connects by handle, not session (`connect: "handle"` on the
  descriptor). The Account keys by your DID, and the run reads your like
  records from your own PDS, then hydrates the posts through the public
  AppView. Nothing is signed in, so `auth_required` means the Account has no
  DID yet.
- LinkedIn reads saved posts from `/my-items/saved-posts/`. The walk replays
  the page's own Voyager search request with your session's CSRF token and
  pages it by offset, so the resume cursor is the next `start`. When no request
  can be found, it reads the rendered results and clicks "Show more results"
  instead, which never marks the list `complete`. A checkpoint, a challenge,
  or status 999 stops the walk and marks the Account at risk. The list shows
  no save date, so posts carry the publish time held in their activity id.

A save harvested from chosen collections is filed into Folders named
`<Source>/<collection>` (`collection-folders.ts`). Harvesters tag each entry
with `collectionIds` as they merge collections (`addCollectionEntry`), and the
run files every harvested entry, not just new ones, so a full walk after a
scope change files saves Pond already had. Filing adds to a save's Folders and
never removes one. `SourceSyncPrefs.collectionFolders` remembers each
collection's Folder id, so renaming the Folder keeps it in use; a deleted one
is created again. `importScope.addToFolders: false` turns filing off.

A site hook can name the collections a capture was added to (Cosmos sends
the `clusterIdsToConnect` of its save request as the `url` item's
`collectionIds`). `fileCapturedCollections` (`captured-collections.ts`)
files that Save right away with the same rules, when the Source has exactly
one Account. Anything it can't file waits for the next Sync.

With no collections picked, `addToFolders: true` files every collection
(`collectionFiling` in `shared/import-scope.ts`) on X, Instagram, TikTok, and
Pinterest, where the saved list holds every collection. YouTube's default is
Watch Later, not every playlist, so it files only picked playlists. The run walks
the lists as usual, then `walkEveryCollection` lists and walks each collection
only to tag entries. Those walks never add saves to the import, because filing
only touches saves already in the Library. A failed pass becomes a gap note.

When every collection files, a save in no collection goes in the `<Source>`
Folder itself, so that Folder holds the whole saved list the way X's All
Bookmarks does, with each collection's Folder inside it. Only a save in no
Folder moves in, so a save you filed elsewhere stays put, and a save you only
liked never does. A save is in no collection only when no walk could have
missed it (`uncollectedFiling` in `every-collection.ts`): after a read of every
collection to its end, that is each such save of the Account in the Library;
after walks that stopped at saves Pond already had, only the run's new saves,
which sit above where each walk stopped. A walk that failed or ran out of time
files none. The `<Source>` Folder is the one holding the collection Folders, so
renaming it keeps it in use. Libraries synced before this filing read every
collection once on their next run (`SourceSyncPrefs.uncollectedFiledAt`), which
files the saves they're missing.

Collection walks early-stop like any other walk, so an old save moved into a
collection sits below saves Pond already has and never turns up. Once a day
(`collectionCheckDue`), a run reads every collection walk to its end instead:
picked collections on every Source that has them, and the every-collection
filing pass. The run stamps `SourceSyncPrefs.lastCollectionCheckAt` when it
finishes. A full run counts as that read. The main saved list keeps its early
stop, so the extra cost is one read of your collections a day, however often
sync runs. When picked collections are read to the end, the run loads every
known id (`loadAllKnownIds`), not the recent window, so older saves aren't
queued again. Scroll walks stop at any known id they meet, so
`buildScrollListExpression` sends them none when a walk must reach the end.

Media kinds and a `since` date are filters, not walks: list data is too patchy
to judge a post before capture, and filtering early would break early stop.
`applyImportFilter` (`pipeline/import-filter.ts`) runs in `harvest_metadata`,
marks a filtered save `skipped` with `rawJson.importFilter`, and cancels its
remaining tasks. Skipped saves stay in the sync baseline, so they aren't
fetched again. A post with no publish date is kept, and so is a post you saved
or refreshed yourself. Saving a skipped post yourself brings it back.

Lists are also checked there, for saves queued before you turned a list off.
A save on none of the scope's lists is skipped, and one that is both liked and
saved is kept. `applyListFilter` checks this before capture, so a queued like
is skipped without waiting on a rate-limited lookup. When a run finds a
list-skipped save on a list you still import, `mergeListKindsOntoExisting`
purges it and the run queues it as new.

A newly connected Account is created with `importPending: true`, and
`syncAccount` returns idle without harvesting until you pick a scope through
`accounts.setImportScope`. A save with `start: false` stores the scope and
keeps the Account pending, so choices made before Start Import persist.
Changing the scope clears `lastFullSyncAt` and
`resumeCursor`, so the next run is a full walk and early stop can't skip older
items in a newly added list. It also purges saves the old filters skipped
(`releaseFilteredSaves`), so that walk judges them again under the new scope.

## Account safety (it defers entirely to the governor)

Every platform request is gated by the rate governor (see
[`core/refresh/README.md`](../refresh/README.md) and
[`core/pipeline/rate-governor.ts`](../pipeline/rate-governor.ts)). Harvesters
back off (never escalate) on 429, persist cooldowns across restart, and hard-stop
on challenge/checkpoint. `syncAllSources` runs sources **concurrently**, but real
concurrency is bounded by the shared hidden-window pool and the per-account
governor; sources hit different domains, so parallelism across sources doesn't
raise per-account risk.

### Background cron

`registerSyncCron()` in [`main/index.ts`](../../index.ts) polls every 30m and runs
`syncAllSources({ trigger: "cron" })` when due. It is the highest account-risk
path (unattended), so it is the most conservative: pref-gated
(`prefs.sync.cron`, default every 6h), connected-only, skipped while offline /
storage-guarded / a run is in flight, with jittered start times so many installs
don't hit a platform in lockstep.

## Ingest write path (batched + non-blocking-ish)

Fresh URLs go through `enqueue` (`core/pipeline/enqueue.ts`): rows are
built then committed in **bounded chunks, one transaction per chunk**, yielding to
the event loop between chunks. SQLite is synchronous (`better-sqlite3`) and runs
on the main thread, so a single giant transaction would freeze the UI on a 50k
first sync; bounded chunks keep each blocking burst short while still being
10–100× faster than per-URL writes. (A full out-of-process `utilityProcess` DB is
a future step; the chunked/yielding path is the safe interim.)

The renderer stays in sync via the incremental `syncAction` broadcast model —
each created/updated save emits a `sync_actions` row that the renderer store
applies, so the UI never re-queries the whole library.
