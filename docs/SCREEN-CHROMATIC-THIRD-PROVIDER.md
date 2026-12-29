# Independent third-provider chromatic filter transfer

This is a held-out test of the existing frozen research coefficients from `chromatic-filter-coefficients-aggregate.json` against two independently supplied professional working RGB+spot PSD studies from [PhotoshopSilkScreen](https://photoshopsilkscreen.com/files). Exact native source-layer provenance, source ICC, and explicitly selected numbered routes are documented in [SCREEN-PHOTOSHOP-SILKSCREEN-STUDIES.md](SCREEN-PHOTOSHOP-SILKSCREEN-STUDIES.md). Neither work was in the six-work/two-provider coefficient-fit cohort. The frozen soft-hue coefficients were loaded untouched; the comparison HSV regression was refitted solely on that original cohort, with the original sampling and weighting. No regression, basis update or threshold tuning used the third-provider plates.

The declared spot display RGB/HSB or actual literal hue name (yellow in Butterfly's unsupported CMYK display metadata) defines each color direction independently of its held-out mask. This evaluates only the six named chromatic roles: Butterfly light blue and yellow; Bob Marley yellow, red, green and light brown. White base, white highlight and substrate/black references are not fitted. The main scope is deterministic ~16k source-visible points per work (alpha>.95 and explicit ROI); the reference-active scope is separately reported and is not a source classifier. Density and MAE are numerical 0–255 proxies, not actual printed color differences.

## Native working RGB results

| Work / model | Visible MAE8 / AP | Active MAE8 / AP | Predicted >10% chromatic overlap (active) |
|---|---:|---:|---:|
| Bob Marley HSV | 21.16 / .713 | 47.60 / .714 | .594 |
| Bob Marley frozen soft hue | 9.74 / .795 | 32.88 / .796 | .593 |
| Bob Marley soft hue, winner-only | 5.99 / .870 | 20.13 / .882 | 0 |
| Bob Marley actual overlap | | | .035 |
| Butterfly HSV | 20.21 / .778 | 29.72 / .836 | 0 |
| Butterfly frozen soft hue | 36.90 / .647 | 40.93 / .720 | 0 |
| Butterfly soft hue, winner-only | 36.57 / .606 | 40.88 / .678 | 0 |
| Butterfly actual overlap | | | .091 |

Bob's RGB profile correction to sRGB does not materially change this finding: soft hue visible 9.59/.797; active32.90/.798. The approximately registered original JPEG proxy performs substantially worse (soft hue visible14.59/.526, active43.23/.619); it may differ in geometry and prepress color from the working layer. Do not mix it into the exact native cohort. Butterfly's independent supplied original proxy performs nearly identically to working RGB.

**Role failure, not just hue error:** Bob's soft-hue red/green/yellow masks have active AP .997/.997/.972; the light-brown facial-tonal role is only .218 (active MAE67.21/255), although the reference uses a distinct non-neutral ink. A conventional chromatic direction basis alone is a poor approximation of that tone/material role. Relative density overlap is strongly inflated even where individual chromatic AP is good.

**Constructive hue failure:** Butterfly's original green band, source-defined hue70–160°, RGB chroma>.12 and max>.2, has 598 deterministic native active sample points. Actual blue and yellow both>.10 at 98.7% of these. Frozen soft hue, HSV and winner-only all predict **zero** overlap, soft-hue green-band density MAE239.66/255. The earlier full-resolution independent estimate is 98.34%; minor difference reflects deterministic subsampling. This is a genuine missing mixture recipe, not a result of winner normalization. Our source-only digital mixture hypothesis [SCREEN-SOURCE-FAMILY-DIAGNOSTICS.md](SCREEN-SOURCE-FAMILY-DIAGNOSTICS.md) may detect the pair, but does not yet have strong enough local evidence to drop green automatically. A physical combination layer must explicitly model overlapping pigment roles; adding ever wider hue gates risks further false overlaps in Bob-like art.

The previously fixed exact source plateau adaptation does not substantially improve this holdout: Butterfly >1200 visible points have source plateau witness, none conflict with actual positive target; no false-positive above .1 removed. Bob native has no qualifying exact plateau, approximate JPEG has nine (all benign). This negative result prevents treating the exact-flat heuristic as an adequate role selector.

These opposite failure modes establish a useful constraint: neither independent global hue masks nor forced exclusive colors are a valid default for all art. Preserve the current production engine and candidate identities; evaluate localized chromatic, tonal-material, and constructive-mixture hypotheses independently, and test a route decision without reference-supplied count or color metadata before changing real pricing. No physical count, printability, press calibration, or prices are inferred here.

## Reproduction

The aggregate stores only numerical metrics and declared channel metadata, no source RGB pixels or masks. The private NPZ samples and original six-job manifest remain outside version control.

```sh
python -B deploy/check-screen-chromatic-holdout.py \
  --train-manifest /private/original-six-job-manifest.json \
  --metadata /private/layered-studies-aggregate.json \
  --samples-dir /private/third-provider-samples \
  --out /tmp/third-provider-result.json
```

The diagnostic checks the original training cohort ids and channel metadata against frozen provenance and excludes both heldout jobs and their provider from the baseline training. The complete result includes per-channel metrics for all models; the checked-in aggregate is a rounded compact summary.
