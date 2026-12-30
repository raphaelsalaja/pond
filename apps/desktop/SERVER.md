# Headless server

Pond can run with no window and serve one Library's API over HTTP, so a server or VPS can hold the Library and other computers reach it. It is the same Pond process and the same `/api/v2` API the desktop app serves on `127.0.0.1`, started with `--server`. The desktop app stays local-only unless you start it this way.

## Start it

Pass `--server` to the Pond executable:

```sh
# macOS
/Applications/Pond.app/Contents/MacOS/Pond --server --library ~/Pond/"My Pond.pond"

# Linux (deb); an AppImage takes the same flags
pond --server --library ~/Pond/"My Pond.pond"

# From a checkout, after `pnpm build` in apps/desktop
pnpm exec electron . --server --library /srv/pond/library.pond
```

On first start it prints where it serves and where the token is:

```text
Pond server is serving /srv/pond/library.pond
API: http://127.0.0.1:41620/api/v2/
Token: created in /home/pond/.config/Pond/server-token
Scheduled fetching: on, following the Library's schedule
Library: Open in Pond server · This Mac fetches · 2 Saves waiting
Local edits: listening on /Users/you/Library/Application Support/Pond/native.sock
```

The `Library:` line is the Library's status when the server came up: who has it open on this computer, whether this computer fetches for it, and how many Saves are waiting. A waiting Save is a link or file another device left in the Library's `requests` folder, or a Save this computer began and hasn't finished fetching. The server makes and finishes them once it is up.

Stop it with Ctrl-C or `SIGTERM`; it flushes the Library the way quitting the app does.

A Linux machine with no display needs a virtual one, since Pond captures web pages in hidden windows: `xvfb-run -a pond --server …`.

| Flag                    | Default         | What it does                                                                                                        |
| ----------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `--library <path>`      | current Library | The Library folder to open. Pond creates it if it doesn't exist, and remembers it the way File > Open Library does. |
| `--host <address>`      | `127.0.0.1`     | The address to listen on. Anything other than loopback has to be asked for here.                                    |
| `--port <number>`       | `41620`         | The port to listen on.                                                                                              |
| `--allow-host <name>`   | none            | A host name or address clients use to reach the server. Repeat it for each. Required with `0.0.0.0` or `::`.        |
| `--allow-origin <url>`  | none            | A browser origin allowed to call the server, such as `https://pond.example.com`. Repeat it for each.               |
| `--no-fetch`            | fetches         | Leaves scheduled fetching to another computer. See [Scheduled fetching](#scheduled-fetching).                       |

## Token

Every route except `/api/v2/app/info` needs the server token as a bearer token:

```sh
curl -H "Authorization: Bearer $(cat ~/.config/Pond/server-token)" \
  http://127.0.0.1:41620/api/v2/saves/get
```

The server token is its own secret. The browser extension's ingest token, the desktop app's Local API Token and scoped tokens don't open the server.

- Set `POND_SERVER_TOKEN` (at least 32 characters) to choose the token yourself.
- Otherwise Pond creates one on first start in `server-token` in its app data folder, readable only by its user, and reuses it after. Delete the file and restart to replace it.

## What it serves

The routes are the [Local API](https://github.com/raphaelsalaja/pond/wiki/Local-API-Reference) the desktop app serves. These cover the Library's Saves:

| Route                               | What it does                                                        |
| ----------------------------------- | ------------------------------------------------------------------- |
| `GET /api/v2/saves/get`             | Lists Saves, newest first, with `limit` and `offset`.               |
| `GET /api/v2/saves/info?id=`        | Reads one Save.                                                     |
| `GET /api/v2/saves/text?id=`        | Reads a Save's text: note, caption, OCR and transcript.             |
| `GET /api/v2/saves/thumb?id=&size=` | A Save's preview image.                                             |
| `GET /api/v2/saves/file?id=&index=` | One of a Save's files.                                              |
| `POST /api/v2/enqueue`              | Creates a Save from `{ "url": "…" }`; the server fetches it.        |
| `GET /api/v2/saves/status?ids=`     | How far the server has got fetching each Save.                      |
| `POST /api/v2/library/query`        | Filters and searches the Library.                                   |
| `GET /api/v2/library/info`          | The open Library, including its `libraryId`.                        |

Edits (tags, folders, trash, notes) use the same `POST /api/v2/saves/*` routes as the Local API. `POST /api/v2/saves/title` renames one Save from `{ "id": "…", "title": "…" }`, a name of 1 to 200 characters, and keeps that name over ones the server fetches later. Requests that pass a `libraryId` are refused with `library_mismatch` if it isn't the served Library's. The server stays on the Library it started with: `/api/v2/library/switch` and `/api/v2/library/recent` aren't served.

`GET` or `POST /api/v2/saves/get` also takes `folderId` (Saves filed directly in that folder) or `tag` (Saves with that tag, spelled as stored), and lists them whatever their status; the answer's `meta` names the `folderId` or `tag` it was narrowed to.

`/api/v2/operations` answers a short, fixed list on a server: today `folders.create`, `folders.rename`, `folders.move`, `folders.delete`, `tags.create`, `tags.rename`, `tags.merge`, `tags.delete`, `tags.convertToGroup`, and `tagGroups.list`, `create`, `rename`, `merge`, `delete`, `addTags` and `removeTag`, and `savedViews.create`, `rename`, `setRules` and `delete` for Smart Folders. `savedViews.setRules` replaces one Smart Folder's rules from `{ "id": "…", "query": … }` and changes nothing else about it; `savedViews.update`, which can also move, sort and reorder, is not on the list. None deletes a Save or a file for good. `folders.delete` removes the folder and its subfolders for good and keeps their Saves, unless `trashContainedSaves` is true, which moves them to Trash. Removing a tag, or converting it to a group, takes it off every Save and keeps the Saves. Preview it with `POST /api/v2/operations/preview`, then run it with the token the preview returns. Settings, other Libraries and permanent deletes are never on the list.

## Scheduled fetching

A server left running fetches for its Library the way the app does, with no window:

- It follows the Library's schedule in **Settings > Schedule**, fetches at start when **Fetch on Launch** is on, and goes on with a list it left unfinished.
- It pauses fetching at the Library's storage cap and keeps its video downloader up to date.
- The line `Scheduled fetching:` at start says whether it is on and, if not, what turned it off.
- It fetches through the proxy saved in **Settings > General** in its app data, as the app does.

What it can fetch depends on the Source:

| Fetch                                                                                    | Needs                                                                                              |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| RSS feeds, Are.na channels, Pinterest feeds, YouTube and TikTok channels, mymind         | Nothing else. These run with no window at all.                                                     |
| Sources you sign in to, such as X bookmarks or Instagram saved posts, and profile pages | A hidden window, and a sign-in kept in the server's app data. Linux with no display needs `xvfb`. |

A signed-in Source is skipped until this computer has its sign-in. The server can't show a sign-in window, so sign in with Pond on that computer, using the same app data, before you start the server.

When several computers open one Library, choose which of them fetches, so a Source isn't fetched twice:

- On a computer with the app, turn off **Fetch on this Mac** (**Fetch on this computer** elsewhere) in **Settings > Schedule**. A server that shares that app data follows the same switch.
- On a server with its own data folder, start it with `--no-fetch`.

## Upkeep

The server also does the upkeep the app does while it's open: it empties Trash after the days set in **Settings > Trash**, returns snoozed Saves to the Inbox, stops Share Links that have expired, and trims its web and thumbnail caches. `--no-fetch` doesn't turn these off.

## Agents and the browser extension on the same computer

The app listens on a socket only its own user can open, and agents and the browser extension reach it there without a token. A server listens on the same socket, and says so in the `Local edits:` line. It opens no extra port, and the server token is not involved.

**Agents.** A `Pond --mcp` server sends its edits for the Library to the server, which makes them. The server answers:

- the operations it serves at `/api/v2/operations`;
- the Save edits it makes at `/api/v2/saves/…`: adding or removing tags, a rating, a favorite, a note, Trash and restore, and filing Saves in a Folder.

Each one still needs Edit Library to be on for that Library on this computer. Anything else is refused with `library_held` and a message that names the server; stop the server to run it. Saving a link or a file goes through the Library's `requests` folder, which the server empties as requests arrive.

**The browser extension.** A save from the extension goes straight to the server and is fetched like any other Save. A save made while no Pond was running waits in a folder, and the server takes those when it starts and as they arrive. Signing in to a Source from the extension still needs the app. Saves made in Safari wait for the app.

A server with its own data folder (`POND_SANDBOX`) listens on a socket in that folder, so agents and the extension that use the app's data folder don't reach it, and the extension's saves wait for the app.

## Reaching it from another computer

The server speaks plain HTTP, so don't expose its port to the internet directly. Either:

- **Private network:** listen on the machine's private address, such as a Tailscale or WireGuard one, and name it:
  ```sh
  pond --server --host 100.64.0.2 --library /srv/pond/library.pond
  ```
- **HTTPS proxy:** keep the server on `127.0.0.1` and put Caddy or nginx in front of it, then name the public host so the server answers to it:
  ```sh
  pond --server --allow-host pond.example.com --library /srv/pond/library.pond
  ```

The server answers only to loopback names and the hosts you name, so a web page can't rebind its own name to your server. It refuses any request that carries a browser `Origin` unless you named that origin with `--allow-origin`.

## Connect from the desktop app

Pond on another computer can browse the server's Library, save links to it and organize its Saves:

1. Choose **Library > Connect to Server**.
2. Enter the server's address and its token. A bare address such as `100.64.0.2` uses `http://` and port `41620`; `https://pond.example.com` goes through your proxy on its own port.
3. Choose **Connect**.

The Remote Library window lists the server's Saves, newest first, searches them, shows each Save's preview, note and text, and saves any link you paste. The server fetches the link itself. Select a Save to tag it, rate it, mark it as a favorite, file it in folders or a new folder, write its note, rename it, or move it to Trash. A name holds up to 200 characters; a server from before this route says to update Pond on it. The Folders sidebar makes folders and subfolders, renames them, moves one into another folder or to the top level, moves it up or down among its siblings, and removes them after asking. A moved folder keeps its subfolders and Saves. Removing a folder removes its subfolders and keeps the Saves; the window never moves them to Trash, because it could not bring them back. Under it, Tags makes a tag no Save has yet, renames a tag, merges it into another tag you pick, adds it to a group you pick or a new one, converts it to a group, or removes it from every Save, and Tag Groups makes, renames, merges and removes groups. Merging, converting and removing a tag ask first: each changes every Save with the tag and the window cannot undo them. Merging a group into another asks first too, because the window cannot split them again. Renaming a tag to a name another tag has is asked as a merge. The server keeps only letters, numbers, spaces and `/ : . -` in a tag name, and the window shows the name as stored. Select a folder, a tag or a Smart Folder in the sidebar to see its Saves, up to 500; **All Saves** shows everything again. **Inbox**, **Uncategorized**, **Untagged** and **Trash** list what the Library window lists under those names, finished Saves only outside Trash. A Save in Trash can be restored from there, one or several at a time, and can't be edited or deleted for good from this window. Command-click, Control-click or Shift-click Saves to select several, up to 500, or press Command-A or Control-A to select every Save listed, then tag, rate, favorite, file or trash them in one edit; Escape clears the selection. The selection shows the tags and folders its Saves have; removing one from all of them asks first, since this window can't undo it. Undo brings back the Saves that edit moved to Trash, and stays until the server has done it. A folder's or a tag's menu makes a Smart Folder that keeps showing what is in it. **New Smart Folder** makes one from rules, with the fields and comparisons the Library window offers and the server's folders and tags as choices; **Edit Rules** changes them. Smart Folders also renames and removes them. The dialog doesn't count matches first: open the Smart Folder to see what it holds. Changes made elsewhere show up when the window comes forward, and every 15 seconds while it is visible; tag groups changed elsewhere can take up to a minute. A folder or a tag lists every Save in it, still fetching or failed included, as its count does; a Smart Folder lists finished Saves only. Each shows up to 500 Saves. A Smart Folder is reread once a minute and when the window comes forward. If what is shown is removed on the server, the list goes back to all Saves and says so.

Pond keeps the address and token in its encrypted secrets file, not in a Library's settings, and reconnects the next time you open the window. **Disconnect** forgets them. Your own Library stays open in its window as before.

Smart Folders with other filters, tag and folder colors, and editing Notes and files stay on the server: use Pond there, or the API above, to change them. The window needs the server to be reachable; it keeps no copy for offline use.

## Beside the desktop app

The server is Pond itself, so it can't run while Pond is open with the same app data. To run both on one computer, give the server its own data folder:

```sh
POND_SANDBOX=~/pond-server pond --server --library ~/Pond/"My Pond.pond"
```

Both can open the same Library folder. Each keeps its own index, which it rebuilds from the folder, the way two computers share a synced Library.
