# Neutral overlapping role adaptation — source-only experiment

No production files were changed. This experiment uses analytical abstract role curves derived from local public PSD samples, not vendor code. It does not infer a physically unique ink palette, actual ink opacity, dot gain, or printing order. The private technologist plates are approximate REF preview registrations, not exact approved masks.

## Reproduction

```sh
python -m pip install numpy scipy Pillow
# Explicitly local sample paths; output JSON is diagnostic and may be large.
OPENBLAS_NUM_THREADS=2 OMP_NUM_THREADS=2 python deploy/check-screen-neutral-overlap-adaptation.py \
  --magic-dir /path/to/local/public-samples \
  --private-registration /path/to/local/registered.json --out /tmp/neutral-adaptation.json
python deploy/check-screen-neutral-overlap-sensitivity.py \
  --magic-dir /path/to/local/public-samples \
  --private-registration /path/to/local/registered.json --input /tmp/neutral-adaptation.json --out /tmp/neutral-summary.json
python deploy/check-screen-neutral-overlap-sensitivity.py \
  --magic-dir /path/to/local/public-samples \
  --private-registration /path/to/local/registered.json --prior-sensitivity --out /tmp/neutral-prior.json
python deploy/test-screen-neutral-overlap-adaptation.py
```

Inputs are externally provided local public aligned sample NPZ files and optional private registered REF manifest created by existing registration tooling; no sample raster is in this repository. The private reference plates are used only for evaluation; source inference uses uncropped source-preview field, raw RGB and alpha. Public source/actual plates are native sample-aligned. Four source spatial folds; private heldout coordinates mapped to the REF registration, with selected safe interior and sigma-1.2 low-pass used for evaluation only. Public fixed role curves trained previously across Face/Panther, White from Propeller, Highlight from Terminator: private jobs are unseen at template acquisition; public jobs are not a blind template-validation corpus. The fixed baseline uses the known author recipe count only as an evaluation oracle, not inferred input.

The model considers bounded virtual neutral recipes by technique. Each role has fixed illustrative virtual gray reflectance and independent density curve. Adjust input black/white points, gamma and strength by source-only weighted reconstruction, sparse/near-solid dot-loss risk, fixed per-form cost and mild prior cost. Independent sequential area coverage is an approximation, not measured ink chemistry. Reference mask assignment is optimistically matched after inference using minimal MAE plus zero for missing or extra roles; no reference density enters candidate fitting. Source eligibility excludes simple alpha and opaque gradients, flat and binary halftone. Warm Attack is specifically a luma-only exploratory test outside neutral applicability, not recommended production recipe.

## Results

| job | selected count across folds | author | heldout source MAE8 | heldout mask MAE8 | fixed public role mask MAE8 |
|---|---:|---:|---:|---:|---:|
| Face | 3/3/3/3 | 3 | 1.11 | 73.42 | 1.03 |
| Panther | 3/3/3/3 | 3 | 1.65 | 32.67 | .86 |
| Propeller | 3/3/3/3 | 4 | .83 | 46.54 | 4.88 |
| Terminator | 3/3/3/3 | 4 | .93 | 39.48 | 39.57 |
| Mozart | 3/3/3/3 | 3 | 2.21 | 39.89 | 52.23 |
| Scotch | 3/3/3/3 | 3 | .97 | 52.20 | 56.53 |
| Attack (ineligible neutral) | 3/3/3/3 | 2 | 1.43 | 16.13 | 32.57 |

Cost-only sensitivity of already fitted alternatives: fixed illustrative per-form cost .25–2 yields stable 3 for Face/Panther/Propeller (including wrong artist count on Propeller), variable 2–3 for Terminator/Mozart, 2–4 for Scotch and 2–3 for Attack. Risk sensitivity recalculated for density cutoff .07/.10/.14 and nominal gain 1/1.25, reported in `SCREEN-NEUTRAL-OVERLAP-ADAPTATION-AGGREGATE.json`; recipe fits were not reoptimized under those alternate risk scenarios. Source-only strong prior sensitivity (known count as oracle, virtual ink anchors fit from source, constrained mild Levels) still leaves large private mask errors; This is not proof of actual film recipe. Synthetic gate rejects 8/8 simple authored-source controls, admits broad structured source where physical count is unknown. Five invariant tests pass.

## Decision

Source reconstruction is insufficient to identify independent overlapping film densities. The reference channels themselves do not exactly reconstruct the source under an idealized opacity model (actual masks plus best virtual LS inks give 5.76–15.13 MAE8 on public jobs), so fitting the forward model aggressively can distort a known valid designer curve. Do not deploy this optimizer for automatic price / mask generation. Existing quality recommendation and role shape library may inform provisional choices; measured reflectance, press TVI and print order or a known manufacturing recipe would constrain such adaptation. Preserve independent real accents and explicit white/black roles, and do not infer arbitrary black knockout.
