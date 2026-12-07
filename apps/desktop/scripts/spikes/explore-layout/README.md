# Explore layout spike

Phase 0 of the Explore mode epic (#949), issue #1025. It answers two questions on a real Library: do 2D neighbourhoods follow topic and look, or Source? And which vectors should Explore lay out?

**Result:** build Phase 1 on a fused, modality-mean-centred vector, with collision relaxation at 0.8 cards of median spacing. The layout is good enough to build on. Three conditions come with it, under [What Phase 1 needs](#what-phase-1-needs).

## Run it

```sh
cp "<Library index>.db" /tmp/explore-spike/index.db  # a copy, never the live file
node apps/desktop/scripts/spikes/explore-layout/index.mjs --db=/tmp/explore-spike/index.db --out=/tmp/explore-spike/out
```

It needs Node 22.5 or later (`node:sqlite`), opens the copy read-only, refuses a path inside Pond's app data or a `.pond` bundle, and refuses an `--out` inside the repository. It adds no dependencies. A run on 6,437 Saves takes about 45 seconds on one core.

It writes:

- `metrics.json`: aggregate numbers only.
- `maps/<variant>-by-source.png`: every card coloured by Source.
- `maps/<variant>-by-look.png`: every card drawn as its blurhash.
- `maps/<variant>-close-up.png`: a 100 × 100 card window at reading zoom.
- `clusters-<variant>.md`: k-means clusters with Source mix and sample titles.
- `index.html`: all maps side by side.

The maps and cluster notes show the Library's own content, so they stay on the machine that ran them. This write-up carries numbers only.

## Method

1. **Vectors:** read `saves.embedding` and `saves.clip_embedding`, the columns that `save_text_vec` and `save_clip_vec` are backfilled from. Keep only EmbeddingGemma rows (`:document:768:` and `:media:768:`). L2-normalize each.
2. **Variants:** text only, clip only, naive concatenation `[text, clip]`, fused `normalize(text + clip)`, fused after subtracting each modality's Library-wide mean, and that fused vector with a shrunk per-Source mean also removed. The first six run on the same 2,785 Saves that have both vectors. Two more run on all 6,437 Saves with any vector, using the one vector a Save has when the other is missing.
3. **Projection:** PCA to 50 dimensions, exact 15-NN, then a small UMAP (fuzzy graph and SGD with negative sampling, `min_dist` 0.1, 300 epochs, PCA init, seed 1). Everything is deterministic.
4. **Collision relaxation:** scale so the median nearest-neighbour distance is 0.8 card widths, then push overlapping 1 × 1 cards apart along the shorter axis, with a 0.1 gap, for up to 400 passes.
5. **Scoring on the relaxed layout:** for each Save's 15 nearest cards, count how often they share its **Source**, share a user **folder**, overlap in **suggested tags** (Jaccard), and differ in **average colour** (CIELAB ΔE of the blurhash DC term). Each is compared with chance, which is random pairs or the label's base rate. k-means (k = n / 70) gives clusters, and a cluster counts as Source-dominated when one Source holds 80% or more of it.

Suggested tags come from the text embedding, so they favour the text variant. Folders are the only labels the user wrote, and only 60 of the 2,785 Saves (172 of 6,437) have one. Average colour is the only label independent of both models.

## Coverage

| Library | Saves |
| --- | ---: |
| Saves | 23,362 |
| Rows in `save_text_vec` | 4,216 |
| Rows in `save_clip_vec` | 8,226 |
| EmbeddingGemma text vector | 3,039 |
| EmbeddingGemma media vector | 6,183 |
| Both | 2,785 (11.9%) |
| Text only | 254 (1.1%) |
| Media only | 3,398 (14.5%) |
| Neither | 16,925 (72.4%) |

- **Old-model rows in the vector tables:** `save_text_vec` still holds 1,176 `all-mpnet-base-v2` vectors and `save_clip_vec` holds 2,043 `siglip2` vectors. Both models are also 768-d, so `vec_meta` doesn't drop them, and `backfillVecBatch` copies `saves.embedding` without checking `embedding_model`. A k-NN over either table mixes two embedding spaces. Explore must filter by model version, and Related Saves probably should too.
- **Media vectors span two preprocessing versions:** 3,952 are on v4 and 2,231 on v5. v5 only changes video batching, so the spike treats both as one space.
- **Modality means are large:** the mean text vector has norm 0.80 and the mean media vector 0.81, and the two means have cosine 0.94. Most of every vector is a shared offset, which is why centring matters once modalities mix.

## Results

All numbers are on the relaxed layout. Lift is observed ÷ chance, so 1.0 means no effect. For colour ΔE, lower means neighbours look alike.

### Same 2,785 Saves, every variant

| Variant | Same Source (chance 0.31) | Same folder (chance 0.65) | Tag Jaccard (chance 0.198) | Colour ΔE (chance 34.9) | Keeps own 15-NN | Keeps text 15-NN | Keeps media 15-NN | Source-dominated clusters |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Text only | 0.90 | 0.95 | 0.318 | 25.9 | 0.33 | 0.33 | 0.14 | 33 / 40 |
| Media only | 0.78 | 0.93 | 0.296 | **23.2** | 0.36 | 0.15 | 0.36 | 25 / 40 |
| Naive concatenation | 0.90 | 0.92 | 0.322 | 23.3 | 0.37 | 0.24 | 0.28 | 32 / 40 |
| Fused, not centred | 0.86 | 0.92 | 0.323 | 23.9 | 0.35 | 0.24 | 0.26 | 29 / 40 |
| **Fused, mean-centred** | 0.85 | 0.92 | **0.327** | 23.9 | **0.38** | 0.24 | 0.28 | 32 / 40 |
| Fused, mean- and Source-centred | **0.74** | 0.93 | 0.314 | 24.2 | 0.36 | 0.22 | 0.26 | **21 / 40** |

### All 6,437 Saves with a vector

| Variant | Same Source (chance 0.27) | Same folder (chance 0.23) | Tag Jaccard (chance 0.197) | Colour ΔE (chance 35.3) | Media-only Saves next to media-only | Text-only Saves next to text-only |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fused, not centred | 0.77 | 0.73 | 0.316 | 24.0 | 0.85 (chance 0.53, lift 1.62) | 0.40 (chance 0.04, lift 10.3) |
| **Fused, mean-centred** | 0.75 | 0.72 | **0.338** | 24.2 | **0.67 (lift 1.27)** | 0.38 (lift 9.6) |

### Placing a Save that lacks a vector

The test hid 20% of the fused layout (577 Saves). Each one was placed at the mean position of its 10 nearest laid-out Saves in the vector it still had, then measured against where the full layout put it. The median nearest-neighbour distance is 1.35 cards.

| Placed from | Median shift | 90th percentile | Keeps 15 nearest cards |
| --- | ---: | ---: | ---: |
| Both vectors | 6.5 cards (4.8 spacings) | 29.7 | 0.37 |
| Media vector only | 8.8 cards (6.5 spacings) | 35.3 | 0.28 |
| Text vector only | 11.8 cards (8.7 spacings) | 43.2 | 0.23 |
| No vector (random spot) | 112 cards (83 spacings) | 243 | 0.01 |

### Collision relaxation

Fused, 2,785 Saves. The script default is 0.8.

| Median spacing | Overlaps left | Mean shift | Neighbours kept through relaxation | Cards ÷ bounding box |
| ---: | ---: | ---: | ---: | ---: |
| 0.5 cards | 0 (62 on 6,437 Saves) | 0.93 cards | 0.78 | 5.5% |
| **0.8 cards** | **0** | **0.39 cards** | **0.92** | 2.2% |
| 1.1 cards | 0 | 0.23 cards | 0.96 | 1.2% |

Before relaxation, 2,500 to 2,800 card pairs overlapped in every variant.

### Reading the clusters

I read five sample titles from each of the 40 fused clusters. 17 clusters hold only Saves titled by a filename, such as screenshots and numbered image series, so titles can't judge them. Their blurhash maps are uniform in colour. Of the other 23:

- 14 have one clear subject.
- 9 are loose grab-bags of short-form video and memes.
- 5 mix three or more Sources on one subject.

One clear cluster groups replies by the account they mention rather than by subject, which is a text artefact.

## Findings

1. **Source lift comes from the vectors, not the projection.** Same-Source lift in the 768-d k-NN graph matches lift in 2D for every variant: fused 2.70 vs 2.70, text 2.85 vs 2.87, media 2.50 vs 2.47. UMAP and relaxation don't create Source islands.
2. **Most of that lift is real content.** In this Library each Source mostly holds different material, such as the user's own screenshots versus short-form video. Topic and look scores stay well above chance in every variant: tag Jaccard 1.5–1.7×, folder agreement 3.1× on all Saves, and colour ΔE 0.66–0.74× chance.
3. **Part of the lift is a removable offset.** Subtracting a shrunk per-Source mean cuts Source-dominated clusters from 32 to 21 of 40 and same-Source neighbours from 0.85 to 0.74. Folder, tag and colour scores barely move (0.93, 0.314, 24.2 against 0.92, 0.327, 23.9).
4. **Text alone groups by Source most, and media alone by look most.** Text is the most Source-bound variant (33 of 40 clusters). Media gives the most colour-coherent neighbourhoods (ΔE 23.2) and the fewest Source-dominated clusters among the single vectors.
5. **Fused, mean-centred is the best single choice.** It keeps its own neighbourhoods best (0.38), has the best tag agreement, and keeps text and media neighbourhoods as well as naive concatenation does, at half the dimensions (768 instead of 1,536). Without centring, fusing changes little on the both-vector subset.
6. **Centring matters when modalities mix.** On all 6,437 Saves, centring cuts the media-only island from lift 1.62 to 1.27 and raises tag agreement from 0.316 to 0.338.
7. **Text-only Saves form an island whatever the vector.** Their lift is about 10× in both union runs. They are mostly text posts with no media, so the island is partly real.
8. **Filename-only text is noise.** Local images whose only text is a filename get a text vector built from that filename, and they cluster by filename pattern.
9. **Collision relaxation is cheap and safe at 0.8 cards.** No overlaps remain, cards move 0.4 card widths on average, and 92% of 2D neighbourhoods survive. The cost is whitespace: cards cover about 2% of the bounding box. UMAP also flings a few disconnected components far out.

## Recommendation

- **Vectors:** fused, modality-mean-centred EmbeddingGemma, from version-matched rows only. Store the two modality means per layout version so a layout can be reproduced and new arrivals use the same centring.
- **Source centring:** try a shrunk per-Source centring in Phase 1, behind a flag. It loosens Source regions without hurting topic or look, but it's a judgement on how much Source structure the map should keep.
- **Text from a filename:** don't let a text vector built only from a filename drive placement. Use the media vector for those Saves.
- **Saves with one vector:** lay out the Saves that have both vectors. Place each one-vector Save at the k-NN barycentre of its nearest laid-out Saves in the vector it has, then relax it locally. That lands 6.5 to 8.7 neighbour spacings from its full-information spot, against 83 for a random spot. It also avoids the text-only island a joint layout makes, and it is the same path the epic plans for incremental arrivals.
- **Saves with no vector:** keep them off the map, in an explicit "Indexing" shelf. A random or Source-and-date fallback position is 83 spacings off on average, which would teach false spatial memory.

## What Phase 1 needs

1. **Coverage:** only 27.6% of this Library can be placed today and 11.9% has both vectors. Phase 1 needs enrichment to reach the rest before Explore feels like the whole Library. Until then the map would show a quarter of it.
2. **Version filter:** Explore must read only rows whose `embedding_model` and `clip_model` match the current EmbeddingGemma versions. Old-model rows should leave the vector tables.
3. **Island packing:** disconnected UMAP components should be packed toward the main mass after relaxation, so the overview doesn't spend most of its area on whitespace.

## Not covered

- Renderer frame budget with 5,000+ thumbnails, the other Phase 0 question. That is #1026.
- Stability under incremental arrivals and Procrustes alignment across model versions.
- Real thumbnails. The spike draws blurhashes so it never reads the Library's files.
- A user-labelled topic ground truth. Folders cover too few Saves to be more than a check.
