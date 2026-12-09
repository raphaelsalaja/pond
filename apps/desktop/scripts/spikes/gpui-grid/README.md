# GPUI grid spike

Phase 2 of plan 009 ([#363](https://github.com/raphaelsalaja/pond/issues/363); the plan was removed with the other plan docs in #961 and is in git history), issue [#1041](https://github.com/raphaelsalaja/pond/issues/1041). A throwaway Rust window built with [GPUI](https://crates.io/crates/gpui) showed a Library's grid, read-only, from the Library's index database and the thumbnails already on disk, and was measured for memory, CPU and scroll frames against Pond's Electron grid on the same Library, driven the same way.

**The prototype code isn't in the repo.** This README is the record of what it found. The code (the Rust window, the runner and its Electron half) is on the branch of the closed PR [#1118](https://github.com/raphaelsalaja/pond/pull/1118): [`claude/issue-1041-07b351`](https://github.com/raphaelsalaja/pond/tree/claude/issue-1041-07b351/apps/desktop/scripts/spikes/gpui-grid).

## Rerunning it, on the #1118 branch

These commands only work on a checkout of that branch:

```sh
pnpm --filter @pond/desktop build
pnpm --filter @pond/desktop spike:gpui-grid --saves=10000
```

The runner builds a benchmark Library with `bench:libraries`' prepare step the first time, runs `cargo build --release`, then runs Electron and the GPUI binary in turn and prints the tables below. One round takes about 4 minutes. It needs macOS, Rust (`cargo`) and Xcode's Metal toolchain, because GPUI compiles its shaders at build time. Keep the display awake and unlocked while it runs: GPUI draws nothing while macOS reports its window hidden.

## Recommendation

**Don't pursue a native rewrite now.** The GPUI grid is much lighter than Electron's: on 10,000 Saves it idles at 128 MB against 320 MB for Electron's renderer and GPU processes alone, and while scrolling it peaks at 445 to 681 MB against 1.0 to 1.8 GB, with a third of the CPU and no dropped frames. That's a real result, but it's for the one screen GPUI is best at, on one fast Mac. Plan 009's Phase 3 bar for choosing a native UI isn't met:

| Plan 009 Phase 3 criterion | Result |
| --- | --- |
| Grid footprint at 50,000 Saves at least 40% below Electron's renderer + GPU, on every OS | **Met on macOS**: 158 MB against 325 MB idle (51% less) and 718 MB against 1,587 MB at the scrolling peak (55% less). Windows and Linux not measured. |
| No dropped frames where Electron drops them, on an Intel Mac | Met on an M4 Max (0 to 0.3% against 1.7 to 32%). No Intel Mac was available. |
| A screen reader path exists or is scheduled upstream | **Not met** by what Pond could ship. `gpui` 0.2.2 on crates.io (October 2025) has no AccessKit. Zed's main branch has had it since May 2026, but only for annotated elements, and isn't published. |
| Harvest has a chosen engine whose memory is counted | **Not met.** A native app still needs Chromium for Sources, at 150 to 300 MB while syncing. |

The grid is also the easiest 1% of the work. Everything else in the renderer (the Lexical editor, the Canvas, PDF, EPUB and video viewers, the Agent's chat, keyboard and focus handling) has no GPUI path. GPUI on crates.io is a year behind Zed. And Pond's main process, 106 to 128 MB here at 10,000 Saves, stays as it is under any UI.

Two cheaper things follow from the numbers:

1. **Electron's GPU process is most of the gap, and it's fixable in place.** It grows from about 150 MB at idle to 0.8 to 1.4 GB while scrolling the grid, and still holds about 400 MB ten seconds later. The renderer grows by only 40 to 320 MB. That's tile and image memory in Chromium, so a trace of the grid's GPU memory (card image sizes at 2x, raster tiles during fast scrolling, Pond's Chromium memory switches) is the next step. It's a far smaller job than a rewrite.
2. **Keep going with the Rust core (Option B).** Its numbers are in plan 009 and #777, and a native UI would need that core anyway.

Revisit a native UI if the Electron grid's GPU memory can't be brought down, and GPUI ships accessibility, a tray and a stable release on crates.io.

## Results

MacBook Pro (Mac16,6), Apple M4 Max, 48 GB, macOS 27.2.1, built-in display at 2x and 120 Hz (8.3 ms per frame). Electron 44.4.0 running Pond's production build from the #1118 branch (`main` at e5b0d0e7a plus the spike); `gpui` 0.2.2 with Rust 1.99.1, release build. Both windows are 1440×1000 points, at the same place on screen. Other sessions were benchmarking on this Mac at the same time (1-minute load average 7 to 17), so each table shows both rounds. A third pair of rounds at 10,000 Saves agreed within a few percent.

### 10,000 Saves

Ranges across two rounds; scroll rows also cover both passes at each speed.

| | Electron, whole app | Electron renderer + GPU | GPUI prototype |
| --- | ---: | ---: | ---: |
| Idle footprint | 441 MB | 319–320 MB | 127–128 MB |
| Idle CPU | 2.0–3.3% | | 0.7–0.8% |
| Peak footprint, scrolling at 2,000 px/s | 1,167–1,267 MB | 1,035–1,142 MB | 445 MB |
| CPU, 2,000 px/s | 50–60% | | 17–23% |
| Dropped frames, 2,000 px/s | 0.1–1.6% | | 0–0.2% |
| Peak footprint, scrolling at 8,000 px/s | 1,907–1,964 MB | 1,770–1,828 MB | 660–681 MB |
| CPU, 8,000 px/s | 107–125% | | 32–46% |
| Dropped frames, 8,000 px/s | 2.5–3.6%, and 16.4% in one pass with a 1 s stall | | 0% |
| Footprint 10 s after scrolling | 781–789 MB | 638–648 MB | 454–458 MB |
| Cards without a thumbnail at the deepest point | 0 | | 0 |

### 50,000 Saves

| | Electron, whole app | Electron renderer + GPU | GPUI prototype |
| --- | ---: | ---: | ---: |
| Idle footprint | 632–779 MB | 325–326 MB | 157–158 MB |
| Idle CPU | 136–154% (see below) | | 0.9% |
| Peak footprint, 2,000 px/s | 1,357–1,677 MB | 1,032–1,209 MB | 475–488 MB |
| Dropped frames, 2,000 px/s | 0.1–6.1% | | 0–0.3% |
| Peak footprint, 8,000 px/s | 1,764–1,869 MB | 1,277–1,587 MB | 704–718 MB |
| Dropped frames, 8,000 px/s | 1.7–31.9% | | 0–0.2% |
| Footprint 10 s after scrolling | 973–1,108 MB | 591–845 MB | 477–481 MB |

At 50,000 Saves Electron's main process was busy the whole time, so treat its CPU and frame numbers there as the grid under load, and compare memory only. The harness turns the menu bar icon off; after that, `queueTrayRefresh` in `src/main/window.ts` keeps calling `refresh()` on the destroyed tray about every 200 ms. Each call builds the tray menu, including a sidebar count that takes 100 to 120 ms at 50,000 Saves, before it fails with "Tray is destroyed". At 10,000 Saves the same loop costs about 2% CPU. That's a bug in Pond, not in the grid, and it's being fixed separately under [#1040](https://github.com/raphaelsalaja/pond/issues/1040).

The GPUI binary reads all 50,000 rows in 117 to 181 ms and shows the first screen with thumbnails 314 to 427 ms after launch (16 to 19 ms and about 200 ms at 10,000). Electron's cold start wasn't measured the same way, so there's no comparison.

<details>
<summary>Every pass</summary>

10,000 Saves:

| App | Round | Pass | Frame p50 (ms) | p95 | p99 | Max | Dropped | Blank at turn | CPU | Peak MB | Renderer + GPU peak MB |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| electron | 1 | idle | | | | | | | 3.3% | 441 | 320 |
| electron | 1 | 1: 2000 px/s | 8.3 | 9.6 | 16.6 | 17.5 | 1.6% | 0/25 | 60.2% | 1182 | 1050 |
| electron | 1 | 2: 2000 px/s | 8.3 | 9.2 | 16.6 | 18.6 | 1.2% | 0/25 | 52.7% | 1267 | 1142 |
| electron | 1 | 3: 8000 px/s | 8.3 | 10.2 | 16.8 | 18.2 | 3.0% | 0/30 | 116.6% | 1964 | 1828 |
| electron | 1 | 4: 8000 px/s | 8.3 | 10.2 | 16.7 | 18.6 | 2.5% | 0/25 | 107.2% | 1941 | 1807 |
| electron | 1 | after, idle | | | | | | | | 789 | 648 |
| gpui | 1 | idle | | | | | | | 0.8% | 127 | – |
| gpui | 1 | 1: 2000 px/s | 8.3 | 9.6 | 10.3 | 10.3 | 0.0% | 0/30 | 22.4% | 445 | – |
| gpui | 1 | 2: 2000 px/s | 8.3 | 8.5 | 10.3 | 25.2 | 0.2% | 0/30 | 17.4% | 445 | – |
| gpui | 1 | 3: 8000 px/s | 8.3 | 10.0 | 10.3 | 10.3 | 0.0% | 0/30 | 42.6% | 660 | – |
| gpui | 1 | 4: 8000 px/s | 8.3 | 10.3 | 10.3 | 10.3 | 0.0% | 0/30 | 41.2% | 677 | – |
| gpui | 1 | after, idle | | | | | | | | 458 | – |
| electron | 2 | idle | | | | | | | 2% | 441 | 319 |
| electron | 2 | 1: 2000 px/s | 8.3 | 9.6 | 10.1 | 18.0 | 0.1% | 0/25 | 50.7% | 1167 | 1035 |
| electron | 2 | 2: 2000 px/s | 8.3 | 9.6 | 10.3 | 16.8 | 0.1% | 0/25 | 49.9% | 1267 | 1133 |
| electron | 2 | 3: 8000 px/s | 8.3 | 10.3 | 16.7 | 25.0 | 3.6% | 0/25 | 124.9% | 1907 | 1770 |
| electron | 2 | 4: 8000 px/s | 8.3 | 16.6 | 17.2 | 999.2 | 16.4% | 0/25 | 116.2% | 1928 | 1789 |
| electron | 2 | after, idle | | | | | | | | 781 | 638 |
| gpui | 2 | idle | | | | | | | 0.7% | 128 | – |
| gpui | 2 | 1: 2000 px/s | 8.3 | 8.9 | 9.3 | 9.3 | 0.0% | 0/30 | 23.3% | 445 | – |
| gpui | 2 | 2: 2000 px/s | 8.3 | 8.7 | 9.3 | 9.3 | 0.0% | 0/30 | 18.6% | 445 | – |
| gpui | 2 | 3: 8000 px/s | 8.3 | 8.9 | 9.3 | 9.3 | 0.0% | 0/30 | 45.5% | 669 | – |
| gpui | 2 | 4: 8000 px/s | 8.3 | 9.0 | 9.3 | 9.3 | 0.0% | 0/30 | 31.7% | 681 | – |
| gpui | 2 | after, idle | | | | | | | | 454 | – |

50,000 Saves:

| App | Round | Pass | Frame p50 (ms) | p95 | p99 | Max | Dropped | Blank at turn | CPU | Peak MB | Renderer + GPU peak MB |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| electron | 1 | idle | | | | | | | 154.3% | 779 | 326 |
| electron | 1 | 1: 2000 px/s | 8.3 | 9.0 | 9.3 | 16.7 | 0.2% | 0/25 | 194.5% | 1579 | 1091 |
| electron | 1 | 2: 2000 px/s | 8.3 | 9.2 | 9.3 | 16.6 | 0.1% | 0/25 | 201.6% | 1677 | 1169 |
| electron | 1 | 3: 8000 px/s | 8.3 | 9.1 | 16.6 | 17.6 | 1.7% | 0/25 | 204% | 1797 | 1277 |
| electron | 1 | 4: 8000 px/s | 8.3 | 9.1 | 16.6 | 16.7 | 1.9% | 0/25 | 197.3% | 1784 | 1366 |
| electron | 1 | after, idle | | | | | | | | 973 | 591 |
| gpui | 1 | idle | | | | | | | 0.9% | 157 | – |
| gpui | 1 | 1: 2000 px/s | 8.3 | 9.0 | 9.3 | 9.3 | 0.0% | 0/30 | 22.7% | 475 | – |
| gpui | 1 | 2: 2000 px/s | 8.3 | 9.3 | 9.3 | 9.4 | 0.0% | 0/30 | 18.9% | 475 | – |
| gpui | 1 | 3: 8000 px/s | 8.3 | 9.3 | 9.3 | 9.3 | 0.0% | 0/30 | 34.5% | 704 | – |
| gpui | 1 | 4: 8000 px/s | 8.3 | 9.3 | 9.3 | 9.3 | 0.0% | 0/30 | 24.9% | 712 | – |
| gpui | 1 | after, idle | | | | | | | | 477 | – |
| electron | 2 | idle | | | | | | | 135.6% | 632 | 325 |
| electron | 2 | 1: 2000 px/s | 8.3 | 9.3 | 17.7 | 25.9 | 4.3% | 0/25 | 203.5% | 1357 | 1032 |
| electron | 2 | 2: 2000 px/s | 8.3 | 9.4 | 25.0 | 33.7 | 6.1% | 0/25 | 217.2% | 1541 | 1209 |
| electron | 2 | 3: 8000 px/s | 8.4 | 33.3 | 41.7 | 51.0 | 31.9% | 0/25 | 272% | 1764 | 1476 |
| electron | 2 | 4: 8000 px/s | 8.4 | 25.6 | 41.7 | 58.4 | 27.9% | 0/25 | 262% | 1869 | 1587 |
| electron | 2 | after, idle | | | | | | | | 1108 | 845 |
| gpui | 2 | idle | | | | | | | 0.9% | 158 | – |
| gpui | 2 | 1: 2000 px/s | 8.3 | 9.3 | 9.3 | 9.3 | 0.0% | 0/30 | 25.3% | 488 | – |
| gpui | 2 | 2: 2000 px/s | 8.3 | 8.7 | 9.3 | 26.9 | 0.3% | 0/30 | 19% | 488 | – |
| gpui | 2 | 3: 8000 px/s | 8.3 | 9.2 | 9.3 | 13.4 | 0.2% | 3/30 | 40.9% | 710 | – |
| gpui | 2 | 4: 8000 px/s | 8.3 | 9.3 | 9.3 | 10.3 | 0.0% | 0/30 | 23.6% | 718 | – |
| gpui | 2 | after, idle | | | | | | | | 481 | – |

</details>

### How it's measured

- **Same Library, same order.** Both apps open the same benchmark Library: 24 imported images copied to 10,000 or 50,000 Saves by `bench:libraries`' prepare step. Electron runs first in each round and writes Pond's card thumbnails, which GPUI then reads from the same cache.
- **Same layout.** Electron is switched to the uniform grid at the default zoom (`pond.view` = `grid`, `pond.gridZoom` = 130). The GPUI window copies its proportions at 1440 points: a 352-point sidebar, a 329-point inspector and five columns of square cards with a type badge, title and date. Electron shows 25 cards; GPUI counts 30 because it includes the partly visible sixth row.
- **Same window treatment.** Both windows are drawn above the current Space, full-screen ones included, and never take focus: a non-activating pop-up panel in GPUI, `setVisibleOnAllWorkspaces(…, { visibleOnFullScreen: true })` and the `pop-up-menu` level in Electron. GPUI stops drawing a window macOS reports as occluded, so a window on another Space can't be measured.
- **Same scroll path.** Each pass sets the grid's scroll offset once per frame from the elapsed time: down at the given speed for 5 seconds, then back up. In Electron that's `scrollTo({ behavior: "instant" })` inside `requestAnimationFrame`, overriding Pond's `scroll-behavior: smooth`. In GPUI it's the list's scroll handle inside `render`, with `request_animation_frame`. Passes 1 and 2 run at 2,000 px/s (about 10 rows a second); passes 3 and 4 at 8,000 px/s, a fast fling.
- **Frames** are the intervals between `requestAnimationFrame` timestamps in Electron and between `render` calls in GPUI. **Dropped** counts missed vsyncs (an interval of n vsyncs drops n − 1) as a share of all vsyncs, as in the [explore renderer spike](../explore-renderer/README.md).
- **Blank at turn** counts visible cards still without a thumbnail on the first frame after the scroll turns back.
- **CPU** is all of Electron's processes (`app.getAppMetrics`) or the GPUI process's user and system time (`getrusage`), over the pass, as a share of one core.
- **Memory** is physical footprint from `/usr/bin/footprint`, which is what Activity Monitor shows: per Electron process type through `scripts/benchmark/metrics.cjs`, and the one GPUI process. Idle is the middle of three readings after 20 s to settle and a 15 s idle window. Peak is the highest reading, taken once a second, during a pass.

## What the prototype does

[`src/main.rs`](https://github.com/raphaelsalaja/pond/blob/claude/issue-1041-07b351/apps/desktop/scripts/spikes/gpui-grid/src/main.rs) on the #1118 branch, about 700 lines:

- **Data:** opens the index database with `SQLITE_OPEN_READ_ONLY` and reads complete, undeleted Saves in Pond's default order (`saved_at` descending). Nothing is written.
- **Thumbnails:** for each card it takes Pond's cached card thumbnail (`pond-cache/thumbs/<library>/<save>/*.webp`), else the Save's thumbnail sidecar, else its cover file. It decodes on GPUI's background executor, with at most 16 decodes in flight, and skips a decode once its card is more than four rows out of view. Images keep their aspect ratio inside the square card.
- **Memory:** decoded thumbnails stay in a 128 MB least-recently-drawn cache. Evicted ones are also removed from GPUI's texture atlas with `drop_image`, because dropping the image alone leaves its texture there.
- **Grid:** `uniform_list` of rows, each with as many cards as fit. GPUI has no grid virtualizer, so the waterfall and justified layouts would need `list` with measured row heights.
- **Interaction:** hover, and click to select, which shows the Save's title and date in the inspector.

Not built: video, the other layouts, search and filters, keyboard navigation, context menus, drag, dark mode, live updates and accessibility.

### What building it showed

- `gpui` 0.2.2 from crates.io builds on Rust 1.99 with Xcode's Metal toolchain: 718 crates, about 60 s for a clean release build, 1.3 GB in `target/`, an 11 MB binary.
- The prototype is about 700 lines and took a few hours. The API used here (`uniform_list`, `img` with a decoded `RenderImage`, `drop_image`, background tasks) worked as documented. The atlas eviction above was the only surprise.
- GPUI on crates.io is a snapshot from October 2025. Zed's own code has moved on (AccessKit, native views on macOS), and using it means pinning a Zed commit.

## Limits

- **One machine.** An M4 Max at 120 Hz. Plan 009 asks for an Intel Mac, Windows and Linux; none were measured.
- **Shared load.** Other sessions ran benchmarks on this Mac at the same time. The runner records the load average with each round (in `--json`).
- **Main-thread scrolling.** Real trackpad scrolling in Chromium runs on the compositor thread, which can stay smooth while the renderer's main thread is busy. This path scrolls from `requestAnimationFrame`, so Electron's dropped frames here are main-thread frames, an upper bound on what someone scrolling with a trackpad would see. The memory and CPU numbers don't depend on this.
- **Pond against a grid.** Electron's numbers are the whole app (main process, sidebar counts, the tray, background work), while GPUI's are only the grid and its data. The renderer + GPU column is the fairer comparison for the UI alone, but GPUI's one process also holds what Electron's main process does for the grid: the database rows and thumbnail decoding.
- **Synthetic images.** 24 generated images, so every card decodes a similar small WebP. Real Libraries have more varied sizes and formats.
- **Decode budget.** GPUI's 128 MB thumbnail cache is a choice. Its footprint after scrolling (450 to 480 MB) would fall with a smaller cache, at the cost of more decoding when scrolling back.
