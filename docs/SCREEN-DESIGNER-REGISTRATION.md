# Designer separation: approximate source/film registration

## Evidence and scope

Eight jobs and 33 actual designer reference plates were recovered from the supplied comparison HTML. Input photographs and `ref` previews are independently exported, compressed images at different scales and crops. The full-resolution PDF films could not be accessed, so this is a geometric and local color/density diagnostic, **not pixel-exact approval of the produced films**. `auto` images, names of suggested Studio inks, and its reported comparison scores are never considered reference pixels or proven real ink values. Fabric is explicit contextual metadata/hypothesis, not a measured substrate. The nine supplied originals correspond to eight jobs (one source PDF and other image sources, with an alternate input); original proxies for the eight jobs are checked below.

## Reproduction

Offline Python only, with Pillow, NumPy and SciPy installed; `pdftoppm` needed for the original source PDF. Keep *all* input/output artwork and manifests outside the repository. Prepare a private metadata JSON keyed by the exact HTML job titles, e.g.:

```json
{"Example job title":{"id":"example","fabric":"#151515","fabric_source":"assumed from job context","original":"/private/source.png"}}
```

```sh
python deploy/check-screen-designer-registration-extract.py comparison.html private-metadata.json --out-dir /tmp/designer-evidence
OPENBLAS_NUM_THREADS=1 python deploy/check-screen-designer-registration.py /tmp/designer-evidence/manifest.json --out-dir /tmp/designer-evidence
python deploy/check-screen-designer-registration-source.py /tmp/designer-evidence/manifest.json --out-dir /tmp/designer-evidence
python deploy/check-screen-designer-registration-probes.py /tmp/designer-evidence/registered.json /tmp/designer-evidence/original-proxies.json --out-dir /tmp/designer-evidence
OPENBLAS_NUM_THREADS=1 python deploy/test-screen-designer-registration.py
```

The extractor decodes the literal embedded JSON and only the source `photo` and each plate's `ref` raster; no HTML execution. It records exact SHA-256 of decoded image bytes plus explicit preview dimensions and polarity. On the available report, independent extraction reproduced all 8 source and 33 reference PNG files byte-identically.

The fitter computes visible source support using alpha, contrast to assumed fabric or edge background, and filled-hole alternatives. The target support is the union of actual plate densities above 0.1. Those are registration aids, not inferred production ink allocations. Edge evidence is the maximum of smoothed source RGB/alpha gradients and the maximum gradient over actual plates. Candidate bounding boxes propose scale and translation; coarse-to-fine bounded optimization allows only small anisotropy to account for independently rounded preview sizes. No rotation or free-form warping. It selects by a soft support overlap and gradient cosine objective with an anisotropy regularizer. A spatial quarter of the grid is withheld from score fitting, **conditional on bounding boxes initially derived from the whole preview**; this is a geometric check, not an independent training or test dataset. `x_ref=sx*x_source+tx`, likewise for y, in pixel-center coordinates. RGBA warping uses premultiplied samples.

For local comparison, 48-pixel tiles must exhibit common support and sufficient edge agreement, with local shift checks +/-3 px. Candidate mask is the eroded intersection of source support and reference union within accepted tiles, eliminating uncertain fringes. `registered.json` carries each `job.id`, `aligned_source` RGBA path, `candidate_region` (white=eligible approximate local probe), `source_support`, original `plates` paths, `reference_dimensions_wh`, transform, held-out/global diagnostics, all evaluated candidate transforms and local shift/gain diagnostics. `candidate_region` is not a trusted exact correspondence mask. `registered-native.json` adds `aligned_original_proxy`, source preview↔original proxy differences and per-plate mass coverage/edge distance. Both sets use the exact same transform; source proxy verification is not a fresh registration to films.

## Geometric results (reference preview pixel grid)

| Job | Actual refs | W×H | Support IoU whole | Support IoU held-out | Edge cosine held-out | Edge-distance p90 px held-out | Candidate px | Candidate % of support intersection |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| CS | 6 | 760×497 | .9940 | .9939 | .9492 | 1.0 | 122401 | 96.37 |
| Top Dog | 3 | 514×760 | .9585 | .9685 | .9391 | 5.385 | 50995 | 77.20 |
| Mozart | 3 | 576×760 | .8920 | .8903 | .9893 | 0.0 | 97615 | 50.04 |
| Arctida | 5 | 600×760 | .9670 | .9705 | .8621 | 1.0 | 312006 | 75.52 |
| Scotch | 3 | 612×760 | .9836 | .9826 | .9097 | 1.414 | 102557 | 90.26 |
| Mafanya | 5 | 344×666 | .9349 | .9463 | .9427 | 1.0 | 113537 | 78.99 |
| Attack | 2 | 592×760 | .8400 | .8589 | .9116 | 20.616 | 201696 | 62.74 |
| Kurchatov | 6 | 556×760 | .9529 | .9605 | .9282 | 0.0 | 255142 | 91.47 |

All 8 provided useful candidate local regions, but the substantial p90 edge distances for Attack and Top Dog exclude any pixel-level global accuracy claims; intensity/halftone differences themselves create/remove gradients. Mozart's 50% intersection coverage likewise excludes half the overlapping support from probe comparison. Arctida is a process/hybrid example, not a preset for splatting all illustrations into CMYK. In Attack, reciprocal global edge distances reflect internal tone variation and absent/support-differing density, while nearly identity geometric transform preserves the same-frame shapes. Aggressively stretching images to maximize IoU is not justified; do not use IoU as a proxy for physical print quality.

## Independent source identity check

Originals are read locally and reduced to a bounded 2048px proxy. The original source PDF is rasterized at 2048px on its first page (no authoritative raster dimensions). Compare source preview and resampled proxy using alpha and fabric-composited RGB. ICC conversion has not been applied; the source itself is not a color-calibrated target. Proxy and preview source images agree well geometrically; the registered local color differences below warn against exact RGB boundary inference, especially on Mafanya and Kurchatov.

| Job | Source-preview vs original edge cosine | Mean alpha absolute difference (8-bit) | Mean composited max-channel difference (8-bit) | Registered candidate mean / p95 max-channel difference (8-bit) |
|---|---:|---:|---:|---:|
| CS | .9949 | .07 | 1.52 | 5.18 / 14.21 |
| Top Dog | .9980 | .47 | 1.63 | 6.00 / 14.74 |
| Mozart | .9995 | 0 | 2.71 | 2.60 / 7.97 |
| Arctida | .9980 | .08 | 3.17 | 3.01 / 8.17 |
| Scotch | .9988 | .12 | .31 | 1.45 / 4.17 |
| Mafanya | .9916 | 0 | 5.44 | 8.47 / 23.34 |
| Attack | .9978 | 0 | 2.74 | 2.52 / 5.81 |
| Kurchatov | .9828 | 0 | 5.22 | 6.61 / 22.59 |

The eroded candidate region is not intended to preserve tiny accents: for example it contains only 61.1% of the CS red plate's total preview density, while capturing 94.4–99.7% of the other CS plates. A thin red wire remains meaningful despite erosion. Top Dog red plate strong-edge distance p90 = 1px, dark-red and black ~8px; film densities are not identical source gradients. Kurchatov candidate region captures 71.2–100% mass per actual film. Keep separate whole-plate evidence for accent roles and count; do not drop a role because the local probe region excludes it.

## Structural lesson independent of registration

Actual designer forms are rarely mutually exclusive. Within reference pixels with any density >.10, the percentages with >1 form above .10 are respectively: CS 71.9%, Top Dog 84.1%, Mozart 59.5%, Arctida 87.2%, Scotch 94.5%, Mafanya 78.4%, Attack 9.2%, Kurchatov 67.5%. These are measured within each reference set in its own preview coordinates, not source correspondence metrics. Density containment (sum of pixelwise minimum / smaller plate's total density) is 96.5% for Top Dog red/dark-red; 99.7% Mozart light gray/white; 86–87% for adjacent Scotch white/gray and gray/dark gray; 94–95% between Arctida process plates. Compare with independent tonal densities or a layer-aware reconstruction, not just nearest-color hard clustering. These overlap magnitudes do not establish the order, gain, pigment reflectance, substrate color, or exact true halftone coverage of the designer's recipe.

## Verification and limits

The registration-specific synthetic tests passed 3/3: recovered known crop/scale/translation (true scale 1.12, x/y offsets -17.4/-12.1, approximately recovered 1.124 and -17.66/-12.21), refused an unrelated image and verified pixel-center scaling convention. Extraction reproduced 8+33 raster outputs byte-identically. The scripts use the supplied report, original sources and same common private manifest used in local engine diagnostics, and write outside the repo. They are research/diagnostic tooling, not runtime web endpoints or changes to the configurator. The actual user runtime and production films still need their separate verification; no print-calibration, exact pixel accuracy, proof of separability, or automatic price approval is implied by these results. Raw source work, metadata with source paths, raster masks and private manifests are never committed. For exact future validation, obtain original vector/PDF masks with page box, resolution, polarity and physical dimensions; render using a consistent ICC/profile and register using known page coordinates before any production mask comparison.
