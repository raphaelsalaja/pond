# Explore renderer spike

Phase 0 of #949, issue #1026. A viewport-culled renderer for Explore mode, built without `@xyflow/react`. It compares Canvas2D against WebGL2 at 5,000 and 20,000 thumbnails in Electron, under Pond's Chromium memory switches.

```sh
pnpm --filter @pond/desktop spike:explore-renderer
```

That runs every combination in about 2 minutes and prints the table below. Options: `--cards=5000,20000`, `--renderers=canvas2d,webgl`, `--budget=<MB>` (default 256), `--decoders=<n>` (default 16) and `--json=<file>`. Add `--interactive` to open one window and pan (scroll or drag) and zoom (pinch) by hand. Each run opens a 1440×900 window on the main display without focus, and quits Electron when it's done.

## Recommendation for Phase 1 (#1027)

**Use WebGL2 with tiered atlas pages.** WebGL dropped no frames at 120 Hz in any scenario at 5,000 or 20,000 cards, and the renderer process stayed within 30 MB of its baseline. Canvas2D handles panning but drops 43% of frames zooming out to the whole Library at 5,000 cards, and 19% at 20,000 with a 67 ms p99. Canvas2D also holds every decoded bitmap in the renderer process, adding 230 to 300 MB.

Phase 1 needs:

- **Level-of-detail tiers.** Size each card by its longest side in device pixels and pick the smallest of 32, 64, 128, 256 or 512 px that covers it. Below 6 CSS px, draw the card's average colour and decode nothing. Decode tiers up to 160 px from the `small` Thumbnail sidecar and larger ones from `medium`. The 512 tier is capped at `medium`'s 480 px width. A focused card larger than that belongs in the React overlay with the `large` file, as the epic says.
- **A decoded-texture budget of 256 MB:** 16 atlas pages of 2048×2048 RGBA8, each holding square slots of a single tier. Slots are reused in place by least-recent use, and a page left idle for half a second can move to another tier. At 128 MB and 64 MB, frame time is the same, but the zooms reject 700 to 10,000 finished decodes for lack of space. At 64 MB, 86% of cards were still blurry after the zoom-out at 5,000. At 256 MB, nothing was rejected.
- **16 concurrent `createImageBitmap` decodes,** nearest to the viewport centre first. With 8, about 43% of cards were still blurry at the end of the dense pan at 20,000. With 16, that fell to 1 to 2%, with no dropped frames.
- **At most 6 MB of texture uploads per frame,** so a burst of finished decodes never costs a long frame.
- **Draw from the best tier already loaded** (lower first, then higher, then the colour), and request the right tier in the background.

## Results

MacBook Pro (Mac16,6), Apple M4 Max with a 40-core GPU, 48 GB of memory, macOS 27.2.1. The renderer is ANGLE's Metal backend, on the built-in Liquid Retina XDR display at 2x and 120 Hz (8.3 ms per frame). Electron 44.4. The window is 1440×900 CSS px, with a 256 MB budget, 16 decoders and Pond's Chromium memory switches. These are the numbers from the quietest of three full runs (1-minute load average 7 to 15); the other two match within a few percent.

| Renderer | Cards  | Scenario  | Visible | Frame p50 (ms) | p95  | p99  | Dropped | Work p95 (ms) | Behind at end | Decoded MB | Renderer MB | GPU MB |
| -------- | -----: | --------- | ------: | -------------: | ---: | ---: | ------: | ------------: | ------------: | ---------: | ----------: | -----: |
| Canvas2D | 5,000  | pan       | 79      | 8.3            | 10.0 | 10.3 | 0%      | 0.4           | 0%            | 44         | 96          | 581    |
| Canvas2D | 5,000  | pan-dense | 956     | 8.3            | 9.8  | 10.2 | 0%      | 1.6           | 0%            | 67         | 138         | 645    |
| Canvas2D | 5,000  | zoom-out  | 5,000   | 8.4            | 33.7 | 34.9 | 42.6%   | 26.0          | 35.4%         | 115        | 208         | 807    |
| Canvas2D | 5,000  | zoom-in   | 5,000   | 8.3            | 10.2 | 16.7 | 2.9%    | 1.1           | 0%            | 142        | 242         | 569    |
| WebGL    | 5,000  | pan       | 78      | 8.3            | 10.0 | 10.3 | 0%      | 0.4           | 0%            | 68         | 48          | 674    |
| WebGL    | 5,000  | pan-dense | 956     | 8.3            | 9.9  | 10.3 | 0%      | 1.0           | 0%            | 102        | 55          | 719    |
| WebGL    | 5,000  | zoom-out  | 5,000   | 8.3            | 10.0 | 10.3 | 0%      | 2.0           | 0%            | 184        | 62          | 818    |
| WebGL    | 5,000  | zoom-in   | 5,000   | 8.3            | 10.0 | 10.3 | 0%      | 1.0           | 0%            | 218        | 63          | 850    |
| Canvas2D | 20,000 | pan       | 68      | 8.3            | 10.0 | 10.3 | 0%      | 0.4           | 2.9%          | 39         | 90          | 578    |
| Canvas2D | 20,000 | pan-dense | 1,140   | 8.3            | 9.9  | 10.3 | 0%      | 1.0           | 0.8%          | 94         | 185         | 630    |
| Canvas2D | 20,000 | zoom-out  | 20,000  | 8.3            | 16.7 | 67.0 | 19.1%   | 14.0          | 0%            | 158        | 282         | 764    |
| Canvas2D | 20,000 | zoom-in   | 20,000  | 8.3            | 10.1 | 24.7 | 5.0%    | 1.7           | 0%            | 232        | 361         | 653    |
| WebGL    | 20,000 | pan       | 68      | 8.3            | 9.9  | 10.2 | 0%      | 0.4           | 0%            | 58         | 51          | 660    |
| WebGL    | 20,000 | pan-dense | 1,143   | 8.3            | 10.0 | 10.3 | 0%      | 1.3           | 2.1%          | 141        | 65          | 754    |
| WebGL    | 20,000 | zoom-out  | 20,000  | 8.3            | 9.8  | 10.3 | 0%      | 2.8           | 0%            | 214        | 72          | 660    |
| WebGL    | 20,000 | zoom-in   | 20,000  | 8.3            | 10.0 | 10.3 | 0%      | 1.6           | 0%            | 242        | 76          | 820    |

Before any scenario ran (thumbnail pool built, first screen drawn), the renderer process used 44 to 56 MB and the GPU process 549 to 625 MB. The quadtree builds in 1.3 ms for 5,000 cards and 3.6 ms for 20,000.

### What the columns mean

- **Scenarios** follow timed camera paths, so both renderers see the same frames:
  - `pan`: four inertial flings and a steady drag, with cards about 120 CSS px long.
  - `pan-dense`: the same path with cards about 24 CSS px long, so about 1,000 textured cards are on screen.
  - `zoom-out`: from one card at 500 CSS px to the whole Library in 2.5 s, then 0.5 s at the overview.
  - `zoom-in`: back in to another card, then 1 s while its detail decodes.

  Each scenario starts once decodes for its first screen have settled.
- **Frame** is the interval between `requestAnimationFrame` timestamps. **Dropped** counts missed vsyncs (an interval of n frames drops n − 1) as a share of all vsyncs. A p95 of 10 ms with no drops is vsync jitter.
- **Work** is main-thread time per frame for culling, choosing tiers and issuing draws. It doesn't include GPU time, which shows up in Frame and Dropped instead.
- **Behind at end** is the share of cards that want a texture but are drawn from a lower tier or as a colour on the scenario's last frame. It shows how far decoding lags the camera.
- **Decoded MB** is the peak of the renderer's own accounting. For WebGL, that's the full square slots in use.
- **Renderer MB and GPU MB** are physical footprints from `footprint`, read through `scripts/benchmark/metrics.cjs` after each scenario. On Apple silicon, GPU memory is unified, so the GPU process's footprint (its IOSurfaces and Metal heaps) is the GPU memory.

### Why Canvas2D falls behind

Panning holds 120 Hz with either renderer: even 1,000 `drawImage` calls take under 2 ms of work. During the zoom-out at 5,000, about 2,900 textured cards are on screen and every frame asks for a new scale and tier. At that point Canvas2D spends 26 to 33 ms per frame on the main thread, because Chromium uploads each new ImageBitmap inside `drawImage`. Raising Skia's resource cache from Pond's 96 MB to 512 MB made no difference, so the cache size isn't the cause. WebGL uploads only what decoding finished, at most 6 MB per frame, then draws everything in one instanced call per atlas page (at most 17 draw calls).

Canvas2D also has to keep every decoded bitmap alive in the renderer process to draw it again. WebGL closes each bitmap after uploading it, so the decoded pixels exist only once, in the GPU process.

## How the spike is built

| File                  | Role                                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `run.mjs`             | Runs one Electron process per renderer and size, and prints the table                                                        |
| `main.cjs`            | Electron main: Pond's Chromium switches, a sandboxed window and memory after each scenario                                   |
| `page/layout.mjs`     | Clusters of 20 to 900 cards, shelf-packed with two empty cells between neighbourhoods                                        |
| `page/quadtree.mjs`   | Static quadtree with tight bounds; a node wholly inside the view is copied out without testing each card                     |
| `page/thumbnails.mjs` | 384 synthetic JPEGs at Pond's `small` (160 px) and `medium` (480 px) widths, LOD tiers and the decode queue                  |
| `page/canvas2d.mjs`   | `drawImage` per card from an LRU ImageBitmap cache under the budget, and colour swatches batched into one path per colour    |
| `page/webgl.mjs`      | 2048² atlas pages of single-tier square slots with clock eviction, per-frame upload cap and instanced draws sorted by page   |

The thumbnails are generated (gradients, shapes, text-like bars and grain) in ten aspect ratios, from 9:19.5 to 21:9. Each card keeps its thumbnail's ratio, and nothing is cropped to a square. They're JPEGs at quality 0.82, about 18 MB for the whole pool, so decode times are close to real Thumbnails.

The spike adds no dependencies and doesn't change app code.

## Limits

- **One machine.** An M4 Max is fast. The gap between Canvas2D and WebGL is likely wider on a base M1 or an Intel Mac, and Phase 1 should check the WebGL path on the lowest Mac Pond supports.
- **Shared load.** Other benchmarks ran on this Mac at the same time. The runner records the load average with each run (in `--json`). The table comes from the quietest run, and runs at load 50 to 80 changed no conclusion.
- **No disk reads.** Thumbnails decode from in-memory Blobs, so Pond's protocol and disk reads aren't included. Phase 1 decodes will take longer, which is another reason for 16 decoders and drawing from the nearest loaded tier.
- **Absolute GPU numbers.** The GPU process was already at 550 to 620 MB before any card was decoded. That's whole-window compositing at 2x, not Explore. Compare Phase 1 with Pond's own GPU footprint (`bench:libraries`), and treat the growth over that baseline, about the atlas budget, as Explore's cost.
- **Plain cards.** Cards here have no rounded corners, shadows, titles or hover state. In WebGL, corners and shadows cost a few lines of fragment shader. In Canvas2D they need a clip path per card, which would widen the gap. Titles at mid zoom need a glyph atlas or a few DOM labels, and Phase 1 should decide which.
- **Wasted slot space.** Square slots waste the unused part of each slot on non-square thumbnails, about a third on average. Shelf-packing by tier would recover that in Phase 1 if 256 MB proves tight.
