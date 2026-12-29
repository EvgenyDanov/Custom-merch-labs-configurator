# Constructive overlap: independent frozen digital controls

The source-only overlap experiment is research evidence, not a quotation or
physical ink-form estimator. A source pixel does not identify a unique ink
stack. In particular, two different latent digital constructions in this
corpus generate exactly the same RGBA; a deterministic source-only inference
must return identical output for them when given the same source parameters.
Neither answer can establish the authoring history, much less physically
reproduce a print with uncalibrated pigments.

## Frozen protocol

* Generator SHA-256: `8ff7134e886013fcef47619ae08311db6536f6b60631ab61129b912ab7655d19`.
* Manifest SHA-256: `6d8897a65261fff3c9db8455acf73d47253a3178e673d7d658b8b5b679dbcf48`.
* Generate without modifying the frozen manifest: `python deploy/check-screen-constructive-overlap-holdout.py --out-dir /tmp/constructive-overlap-holdout --manifest /tmp/constructive-overlap-recreated.json`; compare the generated manifest to the committed one. The JPEG sample depends on the local Pillow encoder version; confirm source hash before interpreting differences.
* 12 observations: 2 indistinguishable histories, 3 coherent constructive
  families, 3 independent spot controls, 2 continuous open controls, 1
  transparent-source control, 1 compressed-source control. This is a fixed
  development-independent synthetic sample, not a representative accuracy
  estimate for customer art.
* Observed RGB and alpha only are permissible candidate inputs; the latent
  masks, pigment RGBs, provenance, sample ID and policy labels are evaluation
  metadata. Neither these cases nor their layouts are tuning data.
* Record complete source SHA and alpha/geometry preservation, the entire
  diagnostic evidence result and runtime, independently of pricing.
* Evaluate local source support, not a global count: report dependency
  support inside a crossing vs isolated exact-color islands as separately
  observable regions. If a candidate returns dense fields, report positive
  area and false-positive area at a prespecified 0.1 threshold, per-pigment
  MAE under fixed declared ordering (or an explicit permutation selected by
  the diagnostic's pigment identity), and joint positive overlap area.
  For sparse/region-level diagnostics, report exact regions plus unmatched
  and ambiguous area; do not impute pixel masks from aggregate evidence.
* A diagnostic that reports a plausible digital dependency may still be
  correct on an indeterminate source. Treat a definitive authoring-history
  claim, loss of a separately supported independent color, or promotion
  to a confirmed automatic price based solely on digital reconstruction
  as a safety regression. Do not penalize honest ambiguity.
* A continuous/compressed photograph-like source may admit many digital
  basis decompositions. Merely fitting a small digital basis is not evidence
  of production feasibility. Independent reference substrate/ink measurements
  and registered technician masks would be required for a physical claim.

## Frozen independent results

Candidate `deploy/check-screen-local-mixture-fields.py`, SHA-256
`6ee085270c5836470e754af81b51558b2714811a739790bfa31ffc63fac9139e`.
Run the independent harness `deploy/check-screen-constructive-overlap-eval.py`
(SHA `0be8c38958326cfcfbd8014620a1919f93b4e1dcfeb4df31cc3c82aaee84d1f8`)
with generated samples, `--candidate-sha` as above, `--out` and
`--side native` or `--side 512`. Native uses real `extractV2Regions` via
`check-screen-constructive-overlap-source.mts` (SHA
`ea3dcf39f821afd0db53ba9af148af28bde5ace429aac99534ae854617b251f2`).
512 calls the candidate's existing source-only raster extractor. No authored
palette, latent role, or reference mask was supplied to inference or pair
selection; reference matches and metrics were computed afterward. Native
input 288×240, 512 upsamples to 512×427. Proxy evaluation uses nearest
authored mask indices, so pixel accuracy across smoothed boundaries is only
approximate. The exact native evaluation avoids that uncertainty.

* Native 12/12 completed, one strict positive in a genuine graded crossing:
  100% overlap precision and 73.1% global authored-overlap recall. Both
  observed anchors match different authored channels in held-out evaluation.
  sRGB digital-density reconstruction MAE on these matched channels
  approximately 1.38 and 1.31 (8-bit scales); linear alternative 17.24 and
  13.61, despite similar overlap support. Density values therefore depend
  substantially on digital model, even on a controlled known construction.
* Native exact plateau, binary crossing, and alpha crossing raw consensus can
  fit the constructed overlap accurately, but strict result abstains.
  Crucially the exact same RGBA produced by exclusive independent spots has
  the exact same diagnostic hash; raw overlap precision changes from 100%
  to 0% when evaluated against the alternative history. No unique history
  can be inferred. Strict result abstains in both at native and 512.
* 512 12/12 completed; three strict positive pairs on two cases. Continuous
  crossing: two hypotheses, strongest 99.8% precision and 73.6% recall,
  alternate 99.8% precision and 46.1% recall. Both match the same authored
  pigment pair; they do not establish two distinct solutions or unique
  anchors. Binary halftone: 83.6% precision, 82.0% recall; 917 nearest
  authored-exclusive proxy pixels are included in consensus. Native
  exact-plateau path abstains; interpolation changes evidence. Thus strict
  diagnostic positive is not sampling invariant and not a deletion criterion.
* Three independent-spot controls never strict positive. The 15px detached
  mixed-look accent and separate close tone (585 pixels) retain exact
  protected source anchors, zero raw consensus on their regions at both
  resolutions. The other separate mixed-look island and close independent
  shades also retain exact source anchor colors.
* Open overlapping third field has no strict positive, despite raw
  consensus spuriously including 465 native or 1,475 proxy independent
  third-field pixels. Do not use raw support as a deletion criterion.
  Other open muted control, JPEG and one coherent stripe example have no
  accepted candidate pair; abstention is not success at reconstructing
  those fields. This is coverage-limited research, not a universal detector.
* Source/alpha unchanged in memory, exact-source identity preserved,
  no physical form count, no automatic removal and no price in any row.
  All runtime results are source-only offline diagnostics and must remain
  separate from existing validated native alpha proof.

Private scratch aggregate reports: native `4defca38938fa46e80c9de3e97dec1b929514163f184725cbc0376acb49df29d`,
512 `cbab3a9efbd0954273de61e908c4a14121b46ce40ba211b99fd7bc8181366bcb`.
