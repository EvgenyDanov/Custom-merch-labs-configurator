# Technician reference forms — inference, not another engine version

The user's goal is to transfer the actual technician's decision logic into the existing automatic screen-printing estimator. This analysis uses 33 **REF** grayscale mask previews in eight jobs, not Studio auto outputs. Each source and set of plate previews was registered approximately, with held-out spatial geometry checks. Original production PDFs remain on the unavailable Windows PCs. No ICC/ink/cloth calibration is performed. Raw customer images and film masks are not stored in Git.

## Observed decision families

The aggregate mask shapes demonstrate that every pixel need not be assigned to exactly one physical ink. However, the opposite assumption (every hue may overlap) is also wrong. There are two different kinds of artwork:

- **Selective opaque spot regions**: four independent hue/material regions can be nearly exclusive; adjacent colors may be close in hue but still intentional separate paints. When an authored vector is available, source paint identities are stronger evidence than resampled histogram modes. A boundary-connected background and genuine black internal artwork can share rendered RGB but should not be treated as the same printing intent.
- **Tonal stacks**: grayscale or one/two hue families use independently varying density on multiple screens. Darker shade and black can be overprinted on a main ink. Highlight white can be physically separate under discharge. On dark plastisol it can share the underbase if it is the actual white artwork role. A few residual RGB values in a local alpha edge do not warrant a new spot ink.

We tested conditional density curves against the reference previews, with five disjoint spatial checkerboard folds per job, not random pixel splits. Fits are per-artwork and serve to understand the technician's choices — not to predict unseen jobs from already known target film masks.

| Reference family | Candidate interior pixels | >1 non-base plate support (>0.10) | Tone-only MAE | Independent hue+tone MAE | Forced dominant non-base MAE |
|---|---:|---:|---:|---:|---:|
| A: muted violet/gray + small red | 122401 | 48.8% | 32.56 | 17.56 | 18.97 |
| B: red/darkred/black | 50995 | 96.6% | 12.05 | 10.98 | 50.69 |
| C: grayscale discharge | 97615 | 68.5% | 22.56 | 22.56 | 34.58 |
| D: process-like multicolor | 312006 | 84.4% | 21.48 | 17.05 | 34.21 |
| E: gray neutral stack | 102557 | 92.3% | 10.30 | 10.30 | 42.33 |
| F: four selective chromatic material regions | 113537 | 8.3% | 68.14 | 19.30 | 13.15 |
| G: warm neutral discharge + white | 201696 | 14.9% | 4.21 | 4.23 | 9.41 |
| H: opaque vector spots + white/base, explicit K | 255142 | 9.4% | 32.51 | 12.56 | 9.02 |

Total 1,255,949 locally usable candidate pixels. MAE values are **mask density error on the 0–255 grayscale preview scale**, not paint ΔE or exact production-mask accuracy. Dominant hypothesis sets other non-base densities to zero after fitting; W0 can overlap. Source has approximate transform, lossy preview, unknown exact press curves; in particular geometry for fine edges in B/G is less certain. Within-mask shape/overlap itself does not depend on source registration. See the separate registration notes.

In B, normalized non-base density error is 47.67 vs independent 10.98: a physical underlay/overlay cannot be replaced by a mutually exclusive color partition. In E, tone alone is sufficient to explain much of the technician's two gray mask distributions. F and H behave oppositely: dominant selective region allocation has lower MAE than unconstrained independent hue+tone fitting.

## Existing-engine changes in response

- Keep the existing single catalog/physical-row finalizer. It remains independent of equipment capacity. White underbase only for appropriate plastisol; a separate discharge highlight can remain. No blanket knockout of opaque black or all pale cream.
- Fix virtual-white modeling and the proof cache across fabric and technology. Under discharge, use the actual substrate at an alpha edge instead of the fictional white base.
- In the existing tonal-plan residual route, check nearby actual supported tonal colors and alpha transitions for residual edge RGBs. Do not treat a small residual histogram cluster as a new physical paint just because it dominates the residual, and do not omit a coherent small independent accent by area. Reuse an exactly frame-evidenced matte candidate for a byte-neighbor duplicate only; do not delete the matte or independent near-black.
- Restore positively evidenced raw alpha-density inference into the current V2 estimator/finalizer, with raw opacity unchanged, all literal opaque anchors preserved, source/region evidence check, and photo/continuous-tone veto. Small exact RGBs that can have interleaved mixtures no longer bypass the existing regional proof.
- Use actual source text/SVG literal paint evidence with full composition replay when supported; close authored colors remain independent. Actual source PNG alpha-family proof is bounded (single image, original ≤262144 pixels, no photo/continuous veto, source identity, actual replay and each pure anchor visible) and only the positive alpha-family branch is used. Heavy raster models remain off the automatic quote path.
- All existing source colors, exports, snapshots, special effects and unrelated technologies preserved unless a positively accepted palette changes. The worker's original time/heap bounds remain; incomplete large-composition verification cannot produce a confirmed price.

The real production recipes (including exact nominal Pantone names, selected films, print order, screen mesh and ink density) require the original PDFs and confirmed shop notes. The inferred quantitative curve family is not a physical formula; the role inference is conservative. If several source interpretations genuinely fit, do not force a form count solely to satisfy the press.

## Reproduce

```bash
python deploy/check-screen-designer-registration-extract.py --help
python deploy/check-screen-designer-registration.py --help
OPENBLAS_NUM_THREADS=2 python deploy/check-screen-designer-inverse.py /private/registered.json --out /tmp/conditional-density.json
python deploy/test-screen-designer-inverse.py
```

This analyzer reads only explicit local corpus files, never writes customer artwork or film data, and emits aggregate conditional-density statistics. The independently frozen validation harness compares actual group renders and worker outcomes against reference notes/counts and synthetic held-out cases.
