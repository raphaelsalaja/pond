# Contributing

## General

- **Node** 24 and **pnpm** 11.27.0 (see `.nvmrc` and `package.json`).
- **Style**: [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) handles formatting; `pnpm lint` runs [Oxlint](https://oxc.rs/docs/guide/usage/linter) with [`@cloudflare/oxlint-config`](https://github.com/cloudflare/oxlint-config) and the [Landmines](https://github.com/interfere-inc/landmines) recommended test rules, and checks formatting.
- **Commits**: [Conventional Commits](https://www.conventionalcommits.org/) enforced by commitlint + husky.
- **Checks**: run `pnpm check` and `pnpm build` before opening a PR. CI also verifies generated files, and it runs the build, tests, and desktop smoke test on Ubuntu x64 and ARM, Windows, and macOS.
- **PRs**: Keep scope focused; link issues when relevant. Lay out the body and proof as [pull requests](PULL_REQUESTS.md) describes.

## Engineering standards

Read [Code standards](#code-standards) below for naming, interfaces, React, types, and tests. Read [desktop architecture](../apps/desktop/ARCHITECTURE.md) when adding a feature or changing ownership or process interfaces. Both human and automated contributors use these documents.

Turborepo owns the build, typecheck, test, generation-check, and repository verification graphs. A transit task makes source-first package changes invalidate consuming apps without serializing unrelated work. Package-level `turbo.json` files define framework inputs and reusable outputs.

`pnpm check` runs Oxlint, Oxfmt, Knip, architecture checks, non-mutating generated-file checks, type checks, and offline tests in one cacheable graph. `pnpm architecture:check` runs the focused architecture task. `pnpm build` verifies production bundles and performance budgets. `pnpm lint:fix` applies safe fixes explicitly; `pnpm format` formats files. Pre-commit checks never rewrite your working tree.

Run `pnpm generate` only when you intend to update tracked generated files. Run `pnpm generate:check` to verify them without writing. CI runs both the non-mutating checks and a generated diff gate.

CI caches Turborepo task results, so lint, typecheck, and test tasks whose inputs haven't changed replay instead of running. Jobs that build and launch the app skip that cache. CI, release, and package workflows share task results through Vercel Remote Cache: configure a Turborepo CLI OIDC policy for the repository and set the `TURBO_TEAM` GitHub Actions variable. Without the variable, and for fork pull requests, CI falls back to the GitHub Actions cache. Task hashes include `RUNNER_OS` and `RUNNER_ARCH`, so one platform never replays another's result. The Cache Cleanup workflow deletes a pull request's caches when it closes and superseded caches on `main`, which keeps the GitHub Actions cache under its 10 GB limit.

CI installs set `POND_SKIP_DOCK_ICONS=1`, so the desktop postinstall skips the Dock icons that `pnpm build` writes again.

Use `pnpm knip` when removing unused code or dependencies. Check worker, HTML, generated, and dynamic entrypoints before accepting a deletion.

`ELECTRON_RUN_AS_NODE=1 pnpm --filter @pond/desktop exec electron node_modules/vitest/vitest.mjs run src/main/db.test.ts src/main/core/vec-index.test.ts src/main/core/pipeline/task-recovery.test.ts src/main/core/pipeline/enqueue-scheduling.test.ts src/main/core/refresh/archive-backfill.test.ts src/main/core/session-downloads.test.ts src/main/core/sync/collection-folders.test.ts src/main/core/sync/sync-recovery.test.ts src/main/core/prefs-downloads.test.ts src/main/core/prefs-library-downloads.test.ts src/main/core/scan.test.ts` runs the native database, download recovery, download settings, and scan checks with Electron’s ABI. CI runs this separately from the Node test suite.

After building the desktop, `pnpm --filter @pond/desktop exec electron scripts/smoke-desktop.cjs` verifies visible startup and preload queries using a temporary isolated library. It requires a desktop session. `pnpm --filter @pond/desktop smoke:memory` launches the same way, records per-process memory with the window open, after seeding synthetic Saves, and after closing the window, then fails when a ceiling in `apps/desktop/scripts/memory-budgets.json` is exceeded ([details](../apps/desktop/PERFORMANCE.md#whole-app-memory-budgets)). `pnpm --filter @pond/desktop smoke:mcp` checks that two `--mcp` processes answer tool calls without opening the app's Chromium profile. `pnpm --filter @pond/desktop smoke:exit` checks that Pond exits when Chromium's shutdown hangs or the first window's renderer dies. `pnpm --filter @pond/desktop exec electron scripts/smoke-agent-stream.cjs` verifies reply streaming, completion, and cancellation through the real isolated preload bridge with offline fixtures and no provider credentials. `pnpm --filter @pond/desktop exec electron scripts/smoke-agent-operations.cjs` checks capability registration, persisted review, replay prevention, and Undo using a temporary isolated Library.

The desktop package also retains focused manual checks outside `pnpm check`. Run `pnpm --filter @pond/desktop smoke:folder-tags` for folder rules, Undo, import recovery, and transfers. Run `pnpm --filter @pond/desktop smoke:library-trust` for backup manifests and detection of password-protected folders in imported Eagle metadata. These checks require a built desktop and a desktop session. Run `pnpm --filter @pond/desktop smoke:sensitive-content` to download the pinned on-device model, verify its checksum, and exercise one inference without Electron. Run `pnpm --filter @pond/desktop smoke:source-drift` to check, without signing in, that Cosmos, Instagram, Threads, Pinterest, TikTok, and YouTube still serve the fields Pond's harvesters read. It needs network access.

Use temporary libraries and fixtures in tests. Never require a contributor's personal library, source accounts, or API keys for a PR check. Keep live source tests separate.

### PR proof

`scripts/capture-proof.cjs` records framed screenshots and clips for a PR. It runs the built app offscreen against a temporary Library seeded with image Saves and folders, then writes 2240×1400 PNGs, 1120×700 60 fps MP4s and a `manifest.json` to `--out`. Build once, then run a scenario from the repository root:

```bash
pnpm --filter @pond/desktop build
pnpm --filter @pond/desktop exec electron scripts/capture-proof.cjs --scenario=$PWD/apps/desktop/scripts/proof-scenarios/library.cjs --out=$PWD/.artifacts/proof
```

A scenario exports `async function run(ctx)`; `proof-scenarios/library.cjs` shows `ctx.shot`, `ctx.record`, `ctx.key` and `ctx.waitFor`, and `capture-proof.cjs` defines the rest. Options are `--theme=light|dark`, `--size=1440x1000`, `--crop=x,y,width`, `--wallpaper=<path>` and `--radius=22`. Wrap the build and capture in `until mkdir /tmp/pond-capture.lock 2>/dev/null; do sleep 15; done` and `rmdir /tmp/pond-capture.lock` (also on failure) so only one capture runs per machine. Write to `.artifacts/proof/<branch>/` and name shots `NN-state-theme`. Upload the files with `gh image <files>` from [gh-image](https://github.com/drogers0/gh-image) and lay them out as [pull requests](PULL_REQUESTS.md#proof) describes. Don't commit them; `.artifacts/` is ignored.

## Code standards

These standards apply to hand-written repository code. Generated output follows its generator; fix the generator when output violates a rule. Check in the corresponding output when the required generation tools are available. Oxfmt owns formatting and Oxlint owns linting, including the type-aware rules in `@cloudflare/oxlint-config`. Both are required checks. Rules listed in `baseline` in `oxlint.config.ts` are off until the codebase passes them; re-enable one per commit with its fixes.

### Naming and files

Use Pond's domain names from [domain language](../AGENTS.md#domain-language). Files and directories use kebab-case; components and types use PascalCase; functions and values use camelCase. Name an operation for what it does: `createTag`, `loadNextPage`, `cancelSync`.

Keep names required by tooling: TanStack route filenames such as `__root.tsx` and `$saveId.tsx`, Next.js `page.tsx` and `layout.tsx`, WXT entrypoints, configuration files, generated `routeTree.gen.ts`, and generated icon component names. Existing shared UI package entrypoints remain stable public imports.

A styled component owns a folder with `index.tsx` and `styles.module.css`. Colocate its tests in that folder. CSS-less helpers and domain modules use descriptive kebab-case filenames. A directory groups a cohesive module, and `index.ts` exposes its deliberate public interface. Export the operations callers need, not internal helpers. Avoid broad feature barrels that eagerly import optional UI or workers.

### Ownership and dependencies

Each feature owns its UI, hooks, state, operations, and tests. Application composition wires features together. Shared modules contain reusable infrastructure and primitives and must not import feature implementations. Main and renderer implementations must not import one another; exchange domain contracts through preload and shared schemas. An entrypoint composes dependencies; lower-level code does not import it to obtain runtime services.

Use direct imports from an owning module’s exported entry when crossing a feature boundary. The architecture check detects runtime cycles, process violations, renderer shared-code violations, and imports below another feature's root entries. Review what each feature entry exports for ownership as part of the PR.

A module's public interface is the information callers need to use it correctly. Keep that interface smaller than the implementation it hides. Add an adapter when there is a real external dependency to replace, not in anticipation of hypothetical implementations. Keep persistence, Electron, network, and UI effects outside pure domain transformations.

### Types and external input

Use the type supplied by the owner of a value. Derive types from schemas rather than copying their definitions. Parse external input at its I/O boundary, then pass domain values into the application. Preserve existing serialized formats and supported input behavior unless the change explicitly migrates them.

The custom lint rules prohibit module mocking, runtime `typeof`, broad `object`/`unknown` contracts, chained assertions, and widening a known value only to assert it back. A necessary assertion must have a local `/** SAFETY: … */` comment stating the verified invariant. Do not use a cast, suppression, or a weaker rule to conceal a mismatch. Discriminated unions describe states that have different valid data.

Name input types for their domain meaning. Use parameter objects when their named fields make a call clearer; the broad TypeScript `object` type is not a domain contract. Keep error results meaningful and preserve failure propagation. Optional data and failed operations are different states.

### React and UI

Use function components with explicit props. Keep domain mutations in operations and transport in adapters. Derive values during rendering instead of maintaining duplicate state. Effects synchronize with external systems and clean up subscriptions, timers, and resources. State updates use current-state callbacks when they depend on previous state.

Reuse the shared UI package and theme tokens. Preserve keyboard access, labels, focus behavior, loading and empty states, and reduced-motion behavior. Follow [design principles](../apps/desktop/src/renderer/src/PRINCIPLES.md). Keep lazy imports for optional viewers, galleries, and inference workers. File organization must not change when code is loaded.

### Shared UI components

A component in `packages/ui` ships when it meets every item on this list:

- `examples.tsx` exports its `ComponentDocs`: summary, parts, keyboard map, accessibility notes, and one example per state. Register it in `packages/ui/src/docs.ts`. The website's `/design` route renders it from there.
- Every example renders with an accessible name for each control. `conformance.browser.test.tsx` runs axe on each example in the light and dark themes.
- Each example has a light and dark screenshot baseline. Baselines come from Linux, so update them with the `Visual Baselines` workflow and commit the files it produces.
- Interactive components have an `index.browser.test.tsx` that drives the WAI-ARIA keyboard pattern in a real browser: reaching the control with Tab, its keys, disabled states, and focus return after a popup closes.
- Transitions and animations respect `prefers-reduced-motion`.
- Icon-only controls require an accessible name in their props.
- Every component folder has a `package.json` subpath.

Keyboard, focus, and popup behavior comes from Base UI. Behavior Base UI lacks, such as reorder, resize, trees, and roving grids, comes from UI SDK inside `packages/ui`. Apps import neither library directly.

### Tests

Test observable behavior through the same interface used by callers. A component may expose typed data, commands, or child slots so its behavior can be tested separately from application composition. Keep the real UI and browser interactions in those tests. Inject external dependencies and use faithful test implementations, temporary directories, and deterministic fixtures. Do not use Vitest/Jest module mocks or replace an imported implementation globally. A fake must model the contract's success, failure, and cleanup behavior; it must not merely mirror the implementation under test.

Cover regressions with a failing scenario before the fix when practical. Structural moves reuse existing behavioral tests; do not add assertions that simply repeat filenames or implementation statements. Architecture checks enforce import rules separately. Offline tests gate PRs. Live source checks remain opt-in or scheduled.

### Comments and reviews

Explain a constraint, invariant, or tradeoff that the code cannot express. Keep safety comments adjacent to assertions. Remove comments made obsolete by a refactor. Document changes to module ownership or external contracts in the architecture reference.

Keep file moves and semantic refactors separately reviewable. A PR describes the problem, resulting behavior, validation, and compatibility impact. Existing libraries, preferences, source identifiers, and extension protocols are preserved unless an explicit migration is part of the change.

## Windows development

Pond builds and runs on Windows 10 and 11 (x64). In addition to Node 24 and pnpm 11.27.0:

- Install the **Visual Studio C++ Build Tools** (the "Desktop development with C++" workload, which includes MSVC and the Windows SDK). `pnpm dist:win` compiles the native messaging host, `pond-native-host.exe`, with `cl` and finds it through Visual Studio's `vswhere`. Set `CC` to use a different MSVC-compatible compiler.
- Install Python 3, which `node-gyp` uses if a native module has to be rebuilt.
- Enable long paths before cloning, because the repository has paths deeper than the 260-character Windows limit: `git config --global core.longpaths true` (or `git clone -c core.longpaths=true`). Also turn on long path support in Windows if installs fail with path-length errors.
- Some tests create symbolic links. Without Developer Mode or the symlink privilege they skip those cases instead of failing.

`pnpm dev`, `pnpm check`, and `pnpm build` work as on macOS and Linux. To produce the installer:

```bash
pnpm dist:win
```

This builds the desktop app and extension, compiles the native host, and writes `Pond-X.Y.Z-x64.exe` and `latest.yml` to `apps/desktop/dist/`. Local builds are unsigned, so SmartScreen may warn when you run them. Windows on Arm is not supported yet.

After `pnpm build`, run the end-to-end smoke test from a normal desktop session (it opens a window and uses a temporary isolated library):

```bash
pnpm --filter @pond/desktop smoke:desktop
```

Pull requests that touch the desktop app, extension, or packages also run [`package.yml`](workflows/package.yml), which builds unsigned test installers. Reviewers can download `Pond-windows-x64` (the installer and `latest.yml`), `Pond-linux-x64` (the x64 AppImage, deb, and `latest-linux.yml`), `Pond-linux-arm64` (the arm64 AppImage, deb, and `latest-linux-arm64.yml`), and `Pond-macos` (Apple Silicon and Intel disk images) from the workflow run's artifacts; they are kept for 7 days and cannot auto-update. The same workflow can be started manually with `workflow_dispatch`.

Keep platform-specific code behind `process.platform` checks and add tests that pass the platform in as a parameter, so every platform's behavior is covered on every CI runner.

## Linux development

Pond builds and runs on 64-bit Linux (x64 and ARM, such as Asahi Linux on Apple Silicon) with a desktop session. In addition to Node 24 and pnpm 11.27.0:

- Install a C compiler and `make` (`build-essential` on Debian and Ubuntu, `base-devel` on Arch). `pnpm dist:linux` compiles the native messaging host, `pond-native-host`, with `cc`; set `CC` to use a different compiler. Without a compiler, install still succeeds but the browser extension cannot reach Pond.
- Install [`fc-cache`](https://wiki.archlinux.org/title/font_configuration) (part of `fontconfig`) so activated fonts appear in other apps without a sign-out.
- Packaging needs `fakeroot` and the Debian tools (`dpkg`, `fakeroot` on Debian and Ubuntu).
- A headless machine can run the smoke test under `xvfb-run -a pnpm --filter @pond/desktop smoke:desktop`.

`pnpm dev`, `pnpm check`, and `pnpm build` work as on macOS. To produce the AppImage and deb:

```bash
pnpm dist:linux
```

This builds the desktop app and extension, compiles the native host, and writes `Pond-X.Y.Z-<arch>.AppImage`, `Pond-X.Y.Z-<arch>.deb`, and `latest-linux.yml` (`latest-linux-arm64.yml` on arm64) to `apps/desktop/dist/`, where `<arch>` is the host architecture. The native dependencies (better-sqlite3, sqlite-vec, sharp, onnxruntime, ffmpeg-static) all ship linux-arm64 builds, so the same steps work on 64-bit ARM. Cross-arch packaging isn't supported. Build on the architecture you're packaging for.

Pond keeps per-user files in the XDG directories: configuration in `$XDG_CONFIG_HOME/pond`, the native-host socket in `$XDG_RUNTIME_DIR/pond` when the session sets it (otherwise `$XDG_CONFIG_HOME/pond`), the copied native host in `$XDG_DATA_HOME/Pond/bin`, logs in Electron's logs directory, and the autostart entry at `$XDG_CONFIG_HOME/autostart/pond.desktop`.

## Add a source

A source is a site Pond can capture saves from. Add its shared descriptor and
main-process extractor, then update the registries and tests listed below.
The descriptor supplies common facts; total TypeScript records catch missing
registrations.

The model is borrowed from [yt-dlp](https://github.com/yt-dlp/yt-dlp): a
source's URL matching, auth, and extraction logic live together, and embedded
tests travel with the code.

### Workflow

```bash
# Add the descriptor, extractor, and registry entries described below.
pnpm test              # offline tests
pnpm typecheck         # fix every error the compiler points at
```

### 1. The descriptor (cross-runtime, the single source of truth)

`packages/schema/src/sources/registry.ts` holds one `SOURCE_DESCRIPTORS` entry
per external source:

```ts
{
  id: "vimeo",                 // stable id; also the value stored in the DB
  label: "Vimeo",              // human-facing name
  hosts: ["vimeo.com"],        // apex hosts (matched directly or as a suffix)
  urlPatterns: [/.../],        // patterns identifying a saveable item URL
  // Optional — only if the source can sync a saved list. Omit for
  // capture-only sources (defaults to no list sync).
  sync: { strategy: "scroll" }, // "cursor" | "scroll" | "full" | "none"
  // What its Saves hold, so its download settings page shows only what applies.
  downloads: {
    images: false,             // Captures carry images (posters don't count)
    multiple: false,           // one post can hold several images or videos
    video: { path: "yt-dlp", extras: ["chapters", "subtitles"] },
  },
}
```

Adding an entry automatically widens the `Source` union (`@pond/schema/db`) and
re-derives `sourceLabel` / `isSource` / `hostToSource` (`@pond/schema/sources`).
The descriptor is the **only** place these cross-runtime facts are defined.

#### Download settings

`downloads` decides which settings the source's page under Settings, Sources
shows. Set it from what the harvest stores and how ingest downloads it:

- `video.path` is `"direct"` when the Capture links the video file and the blob
  fetch downloads it, `"yt-dlp"` when yt-dlp downloads from the Save's link, and
  `"direct-or-yt-dlp"` when both happen. Quality, codec, container, and file
  detail settings only reach yt-dlp downloads.
- `video.extras` lists the yt-dlp extras the platform serves: `"chapters"`,
  `"subtitles"`, and `"sponsorblock"` (YouTube only).
- Omit `video` when Saves never hold a video. A source with no images, no
  multi-media posts, and no video gets no settings page.

Update `SOURCE_CONTROLS` in
`apps/desktop/src/renderer/src/features/settings/lib/download-sources.test.ts`
to match.

#### Sync + rate limiting (account safety)

If the source can sync a user's saved list, declare `sync` on the descriptor.
`strategy` tells the sync engine how the list is walked so it can **stop early**
once it reaches items you already have:

- `cursor` — API pagination with a cursor (newest-first); early-stops on known ids.
- `scroll` — DOM infinite-scroll (newest-first); early-stops on known ids.
- `full` — no reliable ordering; must walk everything (use sparingly).
- `none` — no list sync (the default; capture-only).

You almost never need to set `rate`. Every source inherits a conservative,
account-safe profile (`DEFAULT_RATE_PROFILE`: ~1 request / 1.5s, ≤60/min, paced
2× slower on the first full sync). The rate **governor**
(`apps/desktop/src/main/core/pipeline/rate-governor.ts`) enforces this for both
list harvest and pipeline ingest, respects platform rate-limit headers, and
persists cooldowns across restarts. Only override `rate` (e.g.
`rate: { minDelayMs: 2500, maxPerWindow: 30 }`) when a platform is unusually
strict — and always err slower. The governing rule is **it is always better to
sync slowly than to risk a user's account.** Use `syncConfigFor(id)` to read the
resolved config; never read `descriptor.sync` directly.

### 2. The extractor (main-process, where the logic lives)

`apps/desktop/src/main/core/pipeline/extractors/sources/<id>.ts` implements the
`Extractor` interface. It co-locates everything specific to the source:

- `validUrl` — read from `descriptorFor("<id>").urlPatterns`
- `cookieDomain` — the leading-dot cookie domain that gates scraping
- `authCookies(name)` — which cookie name(s) prove a signed-in session
- `handleFromPath(segments)` — optional, parse an account handle from a profile
  URL (only for sources with account/list sync)
- `probeExpression` — optional, in-page JS that returns the signed-in handle
- `tests` — embedded test cases (yt-dlp `_TESTS` style)
- `suitable(url)` and `extract(input)` — the matcher and the extraction itself

### 3. Register it (one typed line)

Add the instance to `EXTRACTORS` in
`apps/desktop/src/main/core/pipeline/extractors/index.ts`. The record is
`satisfies Record<ExternalSource, Extractor>`, so a missing source is a compile
error.

### 4. Fill the compiler-forced registries

Because several registries are total `Record<Source, …>`, the compiler will
list exactly what's missing after you add the source. Fill each:

| File                                                             | What to add                                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `apps/desktop/src/renderer/src/features/sources/lib/registry.ts` | `SOURCE_LOGOS` — a brand icon (add the SVG to `@pond/icons` first)                          |
| `apps/desktop/src/main/core/pipeline/specs.ts`                   | `CAPTURE_EXPECTATIONS` — required/recommended capture fields                                |
| `apps/desktop/src/main/core/refresh/harvest/index.ts`            | `REGISTRY` — a `Harvester` (copy the throwing `local` entry if the source has no list sync) |
| `apps/desktop/src/main/core/refresh/harvest-window/pool.ts`      | `PER_SOURCE_CAP` — concurrent harvest-window cap                                            |
| `apps/desktop/src/main/core/sync/index.ts`                       | `SYNC_WATCHDOG_MS` — per-source sync watchdog timeout                                       |

### 5. Tests

Offline tests (`pnpm test`) run a generic harness over every extractor's
embedded `tests`: URL routing, `source_id` parsing, and `handleFromPath`
parsing, plus registry/descriptor totality. They gate PR CI.

### 6. Docs

Add the source to the wiki's
[Supported Sources](https://github.com/raphaelsalaja/pond/wiki/Supported-Sources)
page: what it imports, how it connects, and any limits.

### 7. Optional extras

- **List sync / harvest**: a real `core/refresh/harvest/<id>/` adapter if the
  source supports syncing a user's saved list. Set `sync: { strategy }` on the
  descriptor (see "Sync + rate limiting" above) so the engine early-stops and
  the governor paces requests safely.
- **Extension capture**: entrypoints under `apps/extension/sources/` if the
  browser extension should capture this source directly.

> **A note on responsibility.** Pond's source adapters run entirely through the
> user's own authenticated browser session on their own machine — there are no
> Pond-operated scraping servers and no credentials leave the device. The rate
> governor exists to respect each platform's limits. When adding a source, keep
> the conservative pacing and remember that users are responsible for their own
> use under each platform's terms of service. See the
> [README "Your accounts, your responsibility"](../README.md#your-accounts-your-responsibility)
> note for the user-facing version of this boundary, and
> [`core/sync/README.md`](../apps/desktop/src/main/core/sync/README.md) +
> [`core/refresh/README.md`](../apps/desktop/src/main/core/refresh/README.md) for
> how the governor, watermark cursors, and ingest path fit together.
