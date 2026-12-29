# Independent neutral-tone role density diagnostics

## Evidence and scope

Public source/PSD channel samples are aligned by exact native coordinates. Four grayscale works are opaque; evaluate reference foreground only where actual reference has nontrivial channel support, and use only visible neutral source pixels. This scope is a diagnostic comparison, not a way to infer print foreground in a new job. No actual pigment RGB/ICC, screen angle, dot gain, print order, mesh or physical color calibration is established. Source material and sample point arrays must remain private. Public source provenance: Magic Buttons' official [gray works](https://magic-buttons.com/gray-works/) and [additional colors](https://magic-buttons.com/additional-colors/) demonstrations. See `SCREEN-MAGIC-BUTTONS-RESEARCH.md` for the supplied official digital references and their extraction.

The existing count/area comparison considers additional gray anchors but not actual designer film density. Reconstructed exact central area-table shares match the recorded candidate area summaries to ≤0.0005, yet role-order 8-bit density MAE is Face 79.36, Panther 63.46, Propeller 67.99, Terminator 71.42. Their rank correlations are 0.079, 0.448, 0.352, 0.023 respectively. Propeller and Terminator show .002/.007 simultaneous area-assignment overlap vs .810/.734 actual role density overlap (>10%). Backsolving these visible area contributions into sequential opacity layers (both orders) does not identify hidden underlayers and fails too. These are area-contribution estimates, not production masks.

A different model strongly fits the reference outputs: **independent per-role functions of source encoded luminance**. Fit each gray-value density using exact native samples, then evaluate on a different job. Use 3-gray-unit Gaussian smoothing weighted by support. Face→Panther mean MAE .82/255, reverse .75/255; rank corr .992–1.000. The same Middle and Gray responses transfer to Propeller (MAE .81/.76), but dark-substrate Black requires a separate attenuation (unadjusted MAE 16.81). Terminator uses a distinct custom recipe.

## Generic analytic shapes

Define t as source encoded gray (0..1), not an alpha-composited fabric color. With clamp 0..1, independent density roles:

- **Light midtone (M)**: amplitude .6947, peak .7092, rising `1-(1-t/peak)^1.9868` below peak, falling `(1-((t-peak)/(1-peak))^1.0081)^1.0072` above peak.
- **Dark gray (G)**: `.9798 * exp(-(abs(t-.3545)/width)^2.7967)`; width .2083 left, .2537 right.
- **Black (K)**: `sigmoid((.5209-t^.6379)/.0990)`, linearly endpoint-normalized to K(0)=1 and K(1)=0.
- **Dark-substrate K sensitivity**: K(t) × `[1-.5526*(1-exp(-t/.4772))]`. This adjustment is fit to Propeller spatial training blocks, not established on an independent dark-substrate work.
- **White-base illustrative W (dark recipe only)**: `.9989 * (((t+.05)/1.05)^1.8011 - b)/(1-b)` with `b=(.05/1.05)^1.8011`. Normalizing W(0)=0 is a conservative visualization convention, not a measured physical base.

Fit analytic parameters by robust least squares (`soft_l1`, weighted by fourth root of per-job occupancy per 8-bit source tone), jointly for each named role. The shape family is original generic math inferred from publicly available exemplar outputs, not proprietary code copied or reverse-engineered.

| Training → independent test | M MAE8 / rho | G MAE8 / rho | K MAE8 / rho |
|---|---:|---:|---:|
| Face → Panther | .47 / 1.000 | 1.18 / .990 | 1.03 / .998 |
| Panther → Face | .64 / 1.000 | 1.45 / 1.000 | 1.16 / 1.000 |
| Face+Panther → Propeller | .67 / 1.000 | 1.35 / .997 | 17.19 / 1.000 |

Propeller K adjustment fitted on 75% spatial tiles then evaluated on held-out 25%: MAE1.01, rho .998. Propeller W same within-job holdout MAE .33 before endpoint normalization. This adaptation is illustrative and not validated on other dark-substrate work. Terminator custom Middle tone can be represented by small Levels/strength shift of M (within-job heldout MAE .57), but custom dark/medium-gray shapes differ; do not automatically select a universal four-role recipe for it. Fitting by source coordinate strides 1/2/4/8 changes analytic responses max .49/255, mean .17/255. Actual grayscale samples were opaque; alpha behavior tested algebraically only.

## Implementation boundary

`screenTonalRoleCurves.ts` is pure TypeScript and independent from the application. It must remain diagnostic-only until an explicit integration is validated. It takes actual same-source quality evidence from the existing `assessScreenTonalQuality` path. It additionally checks source dimensions, neutral/opaque proportion, tone span/bands and explicit light/dark nearly neutral substrate. Light and dark recipes are explicit; intermediate or colored material not silently substituted. For each pixel, independently evaluate role response then multiply by source alpha × optional independently verified foreground. Never implicitly knock out an opaque black background or normalize the sum of role densities to one. Role order is known reference-channel order, not certified print order. No Pantone, physical ink count, production mask, price or special-effects eligibility is inferred.

Output optional bounded `Uint8Array` role masks are illustrative densities only. `illustrativeMeanDensity` and `illustrativeSupportOver10` measure source-support-normalized digital densities; they are not actual ink consumption. Output `physicalInkCountCertified:false`, `productionPlateCertified:false`, `roleOrderIsPressOrder:false`. The caller must not relabel or price based on them.

## Reproduction

The standalone analysis expects local authorized NPZ caches named `Face-sample.npz`, `Panther-sample.npz`, `Propeller-sample.npz`, `Terminator-sample.npz`. Their arrays are `rgb` float source RGB (0..1, H×W×3), `alpha` (0..1, H×W), `masks` actual density channels (0..1, H×W×N), `names` channel names (first Background), `active` actual-reference foreground boolean (H×W). The script uses prescribed public job groups for interpretable cross-job testing, but paths are supplied at invocation. Output JSON contains aggregate curve parameters/knots, scalar statistics and sample counts, no artwork or per-pixel source/mask arrays. The private fixture script exports native stride-four heldout source/mask values exclusively for optional local testing; never commit its output.

```sh
python deploy/check-screen-tonal-role-curves.py --samples-dir /private/authorized-samples --out /tmp/tonal-role-coefficients-aggregate.json
python deploy/check-screen-tonal-role-private-points.py --samples-dir /private/authorized-samples --out /tmp/tonal-role-private-points.json
TONAL_ROLE_PRIVATE_CASES=/tmp/tonal-role-private-points.json node --import tsx --test server/test/screenTonalRoleCurves.test.ts
```

Four prototype tests pass (monotonic W/K, independent humps/overlap; role order, no implicit knockout and alpha × verified foreground; strict gate rejects wrong source and authored alpha; known PSD role-shape regression on private native points at stride4 in held-out spatial quarter). Actual point MAE8:
- Face M .691, G 1.482, K 1.039
- Panther M .402, G 1.193, K .931
- Propeller W .747, M .774, G 1.292, K 1.019

This final prototype regression uses combined Face/Panther fits (not independent training for those same two); independent cross-job results are the table above. Propeller K/W adapted in spatial train, normalized W endpoint differs intentionally. Strict TypeScript compilation matches repo settings. Raw images/actual density arrays and point fixture excluded from Git.

Use the optional diagnostic in the actual 512 group harness:

```bash
node --import tsx deploy/check-screen-designer-engine.mts \
 --manifest=deploy/check-screen-designer-engine-frozen.json \
 --real=/private/manifest9.json --real-only --samples=actual512 \
 --tonal-quality --tonal-role-curves --out=/tmp/role-diagnostic.json
```

This flag reports role densities and overlap after the **same source's**
positive quality gate. It does not change the default quote, source ink IDs,
effects, calculated tariff, DTF suggestions, user artwork, ZIP or production
films.

## Cross-transfer to three private technician jobs (approximate REF)

Only previously authorized reference visualizations and registered source
proxies were used, not exact PDFs/production films. Hold out spatial tiles
before adapting each role's Levels/strength on the remaining tiles. Digital
MAE measured on 0–255 density; it is not ΔE or physical print accuracy.

| Job / role | Fixed public reference MAE | Adapted Levels, heldout MAE |
|---|---:|---:|
| Scotch W0 | 45.08 | 8.15 |
| Scotch CG7 | 51.02 | 15.33 |
| Scotch CG12 | 68.35 | 9.08 |
| Mozart CG9–10 | 80.92 | 17.95 |
| Mozart CG3 | 30.23 | 17.51 |
| Mozart finishing W | 43.98 | 27.12 |
| Attack warm 2314 | 18.55 | 8.27 |
| Attack finishing W | 11.82 | 2.40 |

Scotch: strong heldout support registration IoU .982; 102,454 supported
pixels. Mozart: IoU .890, 97,615 pixels. Attack: IoU .970, 217,657 pixels,
but large residual heldout edges (p90 21.6 px), so do not equate this with
pixel-exact film registration. Current public recipe is **not** a universal
automatic film scheme. The shape roles transfer better than fixed values.
For discharge, dark textile and warm chroma/tone behave differently; keep
own technology-specific constraints.

Within-job spatial holdout comparison for selective highlight with
source-only luminance versus luminance/local contrast/texture (same bounded
model): Mozart finishing W 17.68→11.11, Scotch W0 4.92→4.03, Attack finishing W
1.79→1.29. This is a useful candidate feature, not proof of unseen-job
generalization. It suggests that actual highlight placement has local
structure beyond a single global luminance-curve recipe.
