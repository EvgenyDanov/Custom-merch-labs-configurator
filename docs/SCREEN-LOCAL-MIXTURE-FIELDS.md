# Local constructive mixture fields (diagnostic, not a production solver)

The prior independent third-provider test showed a concrete failure: frozen conventional chromatic filters predict zero overlap in Butterfly's source-green region, though the professional actual blue/yellow plates overlap there [SCREEN-CHROMATIC-THIRD-PROVIDER.md](SCREEN-CHROMATIC-THIRD-PROVIDER.md). This experiment tests whether a local *constructive* model explains source pixels without selecting reference ink hues, plate count, or mask support before prediction.

## Method

The existing source extractor supplies protected source candidates, not reference names. Consider bounded broad chromatic pairs with sufficiently separated hue directions. Source-only endpoints are RGB witnesses within ΔE76≤7 of their candidate color; the potential intermediate region lies in the source hue arc, with visible alpha, chroma and lightness. Require a connected source corridor that touches both endpoint witnesses. This is not a physical hue count and does not delete any original source candidates.

Compare two continuous digital approximations using the same source anchors:

`RGB = (1-u*(1-A)) * (1-v*(1-B)) * s`

The grid covers independent area-like values u,v∈[0,1] and neutral brightness s∈[.1,1]. It is evaluated once in encoded RGB and once in linear RGB, converting to Lab for digital reconstruction error. The baseline uses the identical grids and neutral shading, but forces either u or v to zero. This is a geometric RGB product approximation, not measured optical density, calibrated ink, actual halftone coverage or an ICC press prediction. A physical density interpretation requires measured substrate/ink models.

Within the connected intermediate region, each dual fit must improve the single fit by at least 5 ΔE76, have residual ≤8, and both u,v>.25. Compare support across both spaces, its width via distance transform, exact source plateaus, nearby endpoint geometry, and variation/disagreement of independently inferred fields. A nearest grid is used for bounded offline analysis and cannot decide production intent.

Reference planes are loaded only afterward for evaluation, including their declared hue names/colors for matching evaluation labels. A match with a different endpoint direction is not accepted. The architecture leaves every protected source identity intact, including tiny accents and exact plateaus. `physical_form_count=null`; `automatic_removal_allowed=false`.

## Independent and contrasting evidence (512-long-side source grid)

| Source case | Source candidate pair | Mean single→dual DE76 encoded | Mean single→dual DE76 linear | Consensus fraction / thick fraction |
|---|---|---:|---:|---:|
| Butterfly native layer | blue/yellow | 27.5→1.8 | 31.6→6.1 | .570 / .141 |
| TeamScreen native source, 15 pairs | yellow/blue material shades | 76–77→69–74 | 76–77→69–75 | all 0 / 0 |
| User material artwork with red/green/brown | green/red-orange | 30.3→26.5 | 33.8→32.2 | .024 / 0 |
| Same artwork second pair | green/tan | 24.7→21.2 | 25.8→24.1 | .060 / 0 |
| Synthetic smooth overlap | blue/yellow | 37.3→1.4 | 40.5→4.0 | .926 / .903 |
| Synthetic independent exact plates | blue/yellow | 43.7→1.3 | 46.6→9.9 | .006 / 0 |
| Synthetic independently textured green, strongest broad pair | blue/yellow | 38.6→3.5 | 41.2→10.9 | .095 / .046 |

Butterfly source-derived anchor colors (rather than declared professional ink RGB) are blue #19a8e4 and yellow #f3ce05. Its connected broad intermediate target contains 13,555 source points; the actual blue+yellow density>10% overlap is .733 across this broad hue corridor, **not** the narrower original green band (which has >98% actual overlap). The source-only dual-space consensus captures .570 of the broad source target. **91.5% precision** on supported consensus points against independently provided actual native reference masks. The encoded-domain support recalls .89 of actual target-overlap points, linear-domain .73. Raw unconstrained inferred both-positive density values without digital residual or locality are much less reliable.

TeamScreen is a valuable opposing reference: 15 source-derived yellow/purple-blue pair combinations produce huge dual residuals; all fail source-supported consensus, consistent with zero actual sampled pair overlap. Raw dual-fit both-positive fractions are near 1.0, showing why accepting nearest valid grid density without residual checking is unsafe. Avatar's protected-source hue candidates have no sufficiently separated supported pair; pickle and distressed Soviet lettering controls also have no eligible broad pairs. These jobs are negative controls for this mechanism, not proof of their physical form count. User material artwork uses source-raster evidence only; approximate technician previews are not treated as exact registered native planes.

## Irreducible source ambiguity

A test constructs one smooth digital blue/yellow multiplicative coverage field. A second hypothetical artwork uses identical rendered RGB bytes and identical source-derived candidate metadata, with independently authored green-gradient material in the overlap region rather than two simultaneous pigments. The same source-only method necessarily yields identical predicted fields and support for both, despite differing stipulated physical masks. This is a mathematical counterexample to universal source-only certainty. Exact plateaus and thick gradients are useful empirical cues, not enough to determine designer intent in all files.

Three new synthetic checks pass: broad constructive positive, byte-identical opposing intent, and an independent exact-plateau image with tiny red/blue accents. The latter remains source-identical and no candidate is removed. Earlier negative controls with independently textured green likewise retain their source identity even when RGB can be approximately reconstructed from blue and yellow.

This prototype shows materially better evidence for **a possible local overlap recipe** than global hue masks, but not a safe automatic ink-count rule. To use it in the existing engine later, require independent role/recipe evidence and calibrated or explicitly authorized tolerance, never count clamps or deletion of protected source spots. No runtime or price behavior changes.

## Reproduction

```sh
python -B deploy/test-screen-local-mixture-fields.py
python -B deploy/check-screen-local-mixture-fields.py \
  --manifest /private/source-derived-candidate-and-reference-manifest.json \
  --out /tmp/local-mixture-fields.json
```

Every manifest job has an explicit local NPZ with source `rgb`, `alpha`, optional `source_roi` and independently derived source candidate JSON from the existing region extractor. Reference metadata/NPZ planes are optional and used only after pair prediction. No artwork pixels or masks are emitted. Public provenance is from the prior documented Magic Buttons, T-Seps and PhotoshopSilkScreen studies; private user-art aggregate omits source filenames and raw values. See compact aggregate for numerical outcomes.

Frozen prior to the independent constructive-overlap corpus: candidate SHA256 `6ee085270c5836470e754af81b51558b2714811a739790bfa31ffc63fac9139e`. Conservative local hypothesis gate requires connected target fraction≥.5, exact plateau fraction≤.1, cross-space consensus support fraction≥.4, thick cross-space support fraction≥.1. It is not an ink-removal gate. It was fixed only after the above development cases, before seeing independent holdout layouts. Source anchor provenance is the existing region extractor's protected source-region RGB, not the reference channels. Degenerate explicit API anchor pairs outside the existing 60–178° eligibility are rejected. Evaluation label matching is restricted to ≤25° Lab hue distance; mismatched green source endpoint cannot be silently named yellow in the professional reference. This reporting correction does not change source-field prediction.
