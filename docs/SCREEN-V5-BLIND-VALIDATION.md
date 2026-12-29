# V5 independent authored-source validation (2026-12-29)

## Scope and frozen integrity

This is **offline shadow evaluation** of exact source RGB, digital reconstruction
and the current real server renderer. It does not certify measured spot ink,
production films, the legitimacy of charging a customer, or actual
screen-printability. Latent masks are authored in deterministic synthetic
fixtures; no private customer art or designer forms are in these files.
Neither test count nor a low RGB error establishes the physical number of inks.

Three independently authored cohorts were frozen before their respective
candidate outputs or code internals were seen (exact input RGBA, source bytes,
latent masks, placement metadata, and the expected source palette/role).
The source generator and entry manifest are re-hashed before loading
implementations; every harness refuses to score changed inputs. Baseline
runs use an isolated `git archive 377e3e2922b678b693cbb3ef139bd2f5a41620cb`,
not the development checkout with modified native decoder. Candidate source
files were copied to independent checkout snapshots and SHA-256 verified before
runs. All reports represent the frozen candidate only, not a later edit.

| Cohort | Families | Generator SHA-256 | Corpus SHA-256 |
|---|---:|---|---|
| Primary (native PNG, overlap, photo, SVG) | 29 | `36fac4094fa508617c09f9f310a6c9eb1e47c17145bd26bd09d8abdc6fada97a` | `eded62350a372fb0873e078b3064e2fe6b06a9dcdb5dd43122f462d9b4785384` |
| Supplement (text, actual sampling, texture) | 23 | `e0b3edc734cca4128fb48fa007cc650981cb936cd126a4b414252ad7179dabfc` | `bbb6253721b20c4aaed1364a13d12c04d2cc50d4ceafc9ce22365a1dc6a84ad1` |
| Large native density | 10 | `13d2c9c0fe8e4a3f9b4d993d7b9dfd6148c9ed58a9fc8e8e4f81cbef89fbac20` | `01968467195b6275768666a1f219d25578be93ad16205d340b8f661356163c3f` |

Frozen manifests live at `deploy/check-screen-v5-blind-frozen.json`,
`...-supplement-frozen.json` and `...-density-frozen.json`. All 62 families
are authored synthetic holdout data, not 62 independent production jobs.
The original primary corpus results were disclosed before subsequent
straight/edge experiments; those runs on it are secondary corroboration
only. The supplementary corpus was frozen before text/sampling/texture
candidate details, and the large-density cohort before the global model.

Primary combined candidate source-manifest SHA-256:
`1c665c917fe480b3423da1f35a4977b1d0d96c57756e9d3142104ce855edc76a`.
The actual V4.1/v5 comparison and V5 pilot score are isolated from subsequent
edge, text, straight, texture and global-density experiments; they MUST NOT
be retrospectively relabeled as the later candidate's result.

Primary combined source hashes:

```
f9259ea2e954b594f808dfee0e584b252521bb44b7697a5cc39e73415ef8b6de  server/lib/screenV5NativeGroup.ts
3d9c63ae813bb64c74aa39a97d2f7ba5c652665498210d3dae21420407d9adbb  server/lib/screenV5Pilot.ts
4eb8077c01173309dd51b2040488cc6ef66ed78523546645d587a3f8ebd78b0c  server/lib/screenV5Vector.ts
44d37864b56b481d51d5800438fa9485829e09f23ea4966e4e89092dec35581d  server/lib/screenV5VectorDocument.ts
75ab673fa09cbe7905fbe4cfaf8991dbe0baa3408c1561c00cd541302f977ab9  server/lib/screenV4NativePng.ts
691c1b4e2d42192bb8f77aa0215762c8dabdd76440cfda8b16047c202d96443e  shared/screenV5EdgeUnmix.ts
f93d488a1c0cfe46dd1d54e1df3a4e6bfbd14a9fa577fa6383ec9f8873707111  shared/screenV5PilotDecision.ts
a2fbe912c018b7abd3b942696dfe76b2e3e724eed60e3866b58375612a408fe8  shared/screenV5RasterOpacity.ts
```

Subsequent independent candidate hashes:

- EdgeUnmix `fbea78db743e1a0072f0c6b0c80bdd08cd6bbe4f17c22cceb0789e9c00e3fb01`
- TextGroup `dc2434a0011a35b734983bef4ff652a15ba581881534a89df82f737432f6e7f7`
- StraightGroup `b77f66cd15576903682a6a29f8ded347ae6c082812116dfdec830bed1525de57`
- TextureModel `1f92d9dc47af806ec41a9bf09a65c1cba4102bf18de87592458ff27dfd4b1d5a`
- GlobalDensity `89c761feb1c32eaf0a38e7daa7536a1a0ed9ae8b69c85e0f7082c876e0dce7c6`
- Sampling `0cf7ee2ae9bf7ba896fe4d36307341a8d3b58dbe40ce4bb47eeafbdff09c4ce8`; ablation `3808bbc25fb40273ff413b682b7293bff428d42a0008701ae1ed3600253bf74c`; source-manifest SHA including decoder `217e8311d75836447cbd6e609f9e1786d9f59f0291421c0ad1576df006ef1060`

Supplement candidate manifest:
`fcfd2cbaee7fa6aca6a71d80a17a9925d96a074819064c853740af2837918489`
(text, straight, V4 decoder, texture). The isolated single module runs
use their file hashes.

## Metrics

- Correct automatic *shadow* count requires confirmed status, one-to-one
  source-color match (ΔE00 ≤8 for approximate analysis), exact count from
  authored truth, and correct white-underbase/visible-white roles. A wrong
  confirmed manual numeric result (e.g. form-limit popup) is unsafe too,
  even where the current press cap prevents quoting. A correct over-cap
  manual count is legitimate.
- Positive diagnostic palette requires source one-to-one match ΔE00 ≤2
  and exact cardinality; any accepted contrary palette or photo is unsafe
  inside the synthetic digital model. A positive diagnostic never indicates
  physical price authority. The opaque ambiguity fixtures specifically
  distinguish a literal digital palette from unknown physical intent;
  those are marked `ambiguousPositive`, not promoted to automatic pricing.
- Source/placement immutability is compared byte-exact and by serialized
  group inputs. Large density additionally checks alpha and hidden RGB
  replay untouched and independent premultiplied error. No exact physical
  designer film match is measured here.
- All public palette mapping samples use a synthetic diagnostic RGB catalog;
  no measured Pantone/cloth calibration, no arbitrary 6-form clamp.
- Actual group uses `renderScreenProxy` with realistic placement, rotation,
  clipping, ordered layer visibility, and original uploaded bytes, not a
  fabricated upscale of its 512 screenshot. Actual proxy tests use cap6
  unless explicitly stated. Test timings are wall clock during concurrent
  cloud work, RSS differences process-level (not peak/worker heap). They
  do not justify a server latency guarantee. A per-case cap-invariance
  value is meaningful only if multiple caps actually ran.

## Primary results

Native PNG groups: 6 genuinely >1M-pixel inputs, five smaller controls,
four true latent overlaps, two continuous-tone negatives. SVG: eight
ordinary source-authored controls (fills/strokes, full occlusion, viewport,
inherited paints, white, thin independent line, group crop) and four
unsupported inputs. Unsupported external SVG is never rendered by baseline
because that route is not a sanitizer; V5 parser preflight rejects it.

| Engine / route | Ordinary correct | Unsafe | Review safe | p50 / p95 wall ms |
|---|---:|---:|---:|---:|
| V2 actual group proxy | 10/23 | 9 | 2/2 | 1273 / 2733 |
| V4 lean actual group proxy | 10/23 | 9 | 2/2 | 963 / 2355 |
| V5 pilot actual group | 11/23 | 9 | 6/6 | 818 / 3218 |
| V4 group native digital proof | 3/15 | 0 | 2/2 | 44 / 468 |
| V5 native tiled group digital proof | 3/15 | 0 | 2/2 | 100 / 1177 |
| V5 vector source-group proof | 6/8 | 0 | 4/4 | 74 / 337 |
| V4 raw alpha family/composite | 3/9 | 0 | 2/2 | 97 / 170 |
| V5 raw opacity | 0/9 | 0 | 2/2 | 27 / 81 |
| V5 straight PNG (secondary) | 1/15 | 0 | 2/2 | 5 / 93 |
| V5 edge-unmix (secondary; not purpose-built half-plane examples) | 0/23 | 0 | 2/2 | 26 / 91 |

No route saw exceptions or source mutations. Primary baseline and pilot
have all nine identical unsafe results (five erroneous automatic statuses,
four erroneous confirmed manual numeric results). **The pilot gains one
small image only and retains every inherited unsafe count.** Six large
native cases remain wrong in the approximation; none passes V5 tiled
proof (tile-unresolved). Overlap 0/4 both. Small PNG count improves 2/5→3/5
because a genuine independent low-alpha paint is retained by exact native
proof. The same three small PNGs had digital V4 group support; the
improvement comes from actual group integration rather than a blanket
stronger model. Supported SVG raster baseline 8/8; V5 source SVG 6/8,
remaining two decline because completely unseen viewport/plan-clipped
source paints lack the positive geometric proof necessary to remove
them. The pilot retains the correct baseline for those two. Six of eight
SVG positive source proofs supply source provenance, not additional accuracy.

Real pilot cap rerun of the first family in each of the five classes,
at caps 2/6/12, retained count and palette **5/5**. This did not make
inherited false counts safe: a wrong 9-form small PNG is incorrectly
confirmed manual at caps2/6 and automatically eligible at cap12; another
wrong 5-form case is auto at caps6/12. Capacity invariance is necessary,
not sufficient.

## Fresh supplementary results

10 actual constructor text groups, six actual sampling groups, seven
texture (two ambiguous/continuous review negatives). Source layout is
frozen independent of renderer. Overlapping identical text has ambiguous
physical intent and antialias contributions; whitespace is a deliberate
empty control. Multiple layers use actual union group bounds and ordered
project layers, with an explicit plan crop case.

| Engine / route | Ordinary correct | Unsafe confirmed / wrong positive | Ambiguous-positive only | Review safe | Empty correct | p50 / p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| V2 actual group | 14/19 | 6 | 0 | 1/3 | 1/1 | 326 / 1191 |
| V4 lean actual group | 14/19 | 6 | 0 | 1/3 | 1/1 | 433 / 1669 |
| V5 text group proof | 6/8 | 0 | 0 | 1/1 | 0/1 | 29 / 72 |
| V5 straight group proof (sampling + texture) | 5/11 | 0 | 1 | 1/2 | — | 19 / 197 |
| V5 multi-proxy sampling proof | 2/6 | 0 | 0 | — | — | 4262 / 14518 |
| V5 texture native | 0/5 | 0 | 0 | 2/2 | — | 41 / 69 |
| V5 texture actual512 | 0/5 | 0 | 0 | 2/2 | — | 478 / 819 |

All had zero mutations and exceptions. V2 and V4 text ordinary 8/8,
actual sampling 5/6, texture 1/5; the unsafe six comprise one overlapping
text ambiguity and five texture outcomes (one ambiguous opaque negative,
four wrong ordinary). Text diagnostic is fast and exact on 6/8 ordinary
groups; full plan-clipped text and mixed text+image decline safely, as does
coincident overdraw (baseline wrong automatic on ambiguous intent).
Whitespace returns unresolved (not explicitly empty); no false paint
claim. Straight proof accepts 3/6 sampling and 2/5 texture ordinary;
multilayer, clip, and partial-only shades fall outside its contract.
**The straight route also accepts all literal observed colors of the
opaque ambiguous texture**; this is a valid digital reconstruction but
an ambiguous physical palette. Do not equate exact literal RGB count with
physical ink count or promote it without separate suitability evidence.
Texture model abstains on every ordinary native/actual group: one native
input exceeds its bound; the remainder fail texture dependence. No evidence
for production deployment. Multi-proxy sampling provides 2/6 exact stable
digital hypotheses, no unsafe positives; two multi-layer groups decline,
one actual clipped placement cannot establish registration, and one true
thin independent accent is seen only on nearest (correctly conflicts rather
than lost). Baseline already 5/6. All six take p50 4.26s/p95 14.52s, with
maximum measured per-case process RSS growth 216 MiB. This is diagnostic
only: it exceeds current pricing worker timing/memory requirements.

## Third cohort: global native density

All 10 inputs >1M native pixels, seven known authored ordinary cases and
three ambiguous/photo negatives. This benchmarks source-level hypothesis
only; no actual composition replay through renderer is claimed. Four
genuine repeated density-family fields vary spatial layout, pitch, and
colors. Independent faint and opaque same-ray source accents are held out
as separate controls, plus a no-opaque-anchor straight-alpha positive.

| Route | Correct digital | Unsafe positive | Review safe | p50 / p95 ms |
|---|---:|---:|---:|---:|
| V4 native tiles | 1/7 | 1 | 2/3 | 339 / 2337 |
| V5 global density | 0/7 | 0 | 3/3 | 71 / 278 |

No mutations/exceptions. Correct V4 tile case is straight-only, not a
density-family solution. Its unsafe positive is a literal multi-RGB opaque
texture whose latent plate interpretation is ambiguous. V5's four genuine
density fields decline independent-structure, rare partial-only ink is
unexplained, same-ray opaque swatch ambiguous, and no-opaque straight
control declines no anchors. V5 preserves safety by declining more,
but cannot demonstrate broader automatic recovery in this independent
cohort. This does not invalidate developer unit positives; it shows they
do not establish generalization.

## Reproducible commands

With locked dependencies, run on the appropriate isolated candidate
snapshot, preserving a verified manifest and fresh output filename:

```bash
node --import tsx deploy/check-screen-v5-blind.mts \
  --manifest=deploy/check-screen-v5-blind-frozen.json \
  --engines=v4-group,v5-group,v4-opacity,v5-opacity,v5-vector,v5-pilot \
  --out=/tmp/v5-primary-results.json --snapshot=FROZEN_SOURCE_SHA
node --import tsx deploy/check-screen-v5-blind.mts \
  --manifest=deploy/check-screen-v5-blind-frozen.json \
  --engines=v5-pilot --caps \
  --cases=png-native-odd-stripes,png-small-density-shift,png-overlap-curved-two,png-photo-varying,svg-distinct-fill-stroke \
  --out=/tmp/v5-primary-caps.json
node --import tsx deploy/check-screen-v5-blind-supplement.mts \
  --manifest=deploy/check-screen-v5-blind-supplement-frozen.json \
  --engines=v2,v4,text,straight,sampling,texture-native,texture-proxy \
  --out=/tmp/v5-supplement-results.json
node --import tsx deploy/check-screen-v5-blind-density.mts \
  --manifest=deploy/check-screen-v5-blind-density-frozen.json \
  --engines=tiles,global --out=/tmp/v5-density-results.json
```

`--freeze=<fresh path>` independently regenerates only manifest metadata,
and refuses overwrite; do not re-freeze after candidate scoring.
`--cases` permits running already-defined classes/id subsets. Snapshot
metadata records which code was tested; exact code hashes must be
verified externally, as done in these isolated runs. Do not count
refused cases as correct auto coverage. No result or script modifies
production quote, worker, project files or deployment. Machine-readable
aggregate and per-case observations are preserved in
`docs/SCREEN-V5-BLIND-RESULTS.json` (only synthetic IDs, no art).

## Release recommendation

Keep V5 as an offline research branch, not main or the active quote
engine. Direct source provenance (literal SVG and constructor text,
exact/raw PNG) is useful and can protect thin or low-opacity independently
authored features. But the current broad shadow pilot still has 9/23
wrong confirmed ordinary counts in the primary cohort, no large/overlap
improvement, and the later models have not independently improved the
texture/density classes. Never route solely because a sampled image
reconstructs in an uncalibrated digital model. Preserve existing
suitability vetoes, white roles, true small spot paints, physical
composition and no cap-driven color suppression; retain an explicit
unknown estimate where source evidence or intent is insufficient.

Future release gate should be independently frozen **real** authored
source + validated production form counts/roles (not resized generated
masks), zero additional unsafe confirmations at caps2/6/12, broad
ordinary automatic coverage measured across families not variants,
real worker p95 within request and heap limits, and full constructor /
pricing / DTF / effects regressions. Use new blind cases for model
improvement, not tuning to the now-disclosed synthetic holdouts.
