# Local palette and edge-aware independent density research

Diagnostic research only; this does not change ink count, pricing, production masks, or establish a printable physical recipe. No textile calibration or additional runtime dependency.

## Primary-source evidence

- Chao et al., *LoCoPalettes: Local Control for Palette-based Image Editing*, CGF/EGSR 2023 ([paper](https://onlinelibrary.wiley.com/doi/full/10.1111/cgf.14892), [author code](https://github.com/tedchao/LoCoPalettes), CC-BY-4.0). Beyond RGBXY, adding selected interior vertices reduces layer support instead of globally forcing extreme colors; local palette hierarchy and superpixel merging constrain color continuation. This is additive RGB editing, not subtractive printing. Do not copy heavy semantic feature dependencies or treat the sparse layer weights as screen densities.
- Barron and Poole, *The Fast Bilateral Solver*, ECCV 2016 ([Google Research](https://research.google/pubs/the-fast-bilateral-solver/), [author code](https://github.com/poolio/bilateral_solver), MIT). Image-guided edge-aware confidence-weighted least squares recovers continuous fields without smoothing indiscriminately across boundaries. The author's Python notebook is a reference implementation, not optimized runtime code. Apply the objective to independent candidate plate fields, rather than normalizing plate weights to a simplex.
- [Hafacc Color Separation](https://github.com/hafacc/color-separation), MIT. Its author README documents alternative encoded RGB, multiplicative and spectral (Kubelka–Munk) models and reducing used layers at tolerated color error. It explicitly assumes white paper; only six inks have spectral calibration and dot gain is measured for one reference chart. Source directory could not be inspected with the web tool, so these algorithm details are README-level evidence, not an independently audited implementation. Do not adopt paper coefficients or claim textile equivalence. Alternative forward models are useful only to test robustness of a candidate, not to justify a physical or numeric quote.
- [Pigmento](https://cragl.cs.gmu.edu/pigmento/) offers a layered/mixture pigment model but [its code license](https://raw.githubusercontent.com/JianchaoTan/Pigmento-PaintingAnalysis/master/license.txt) is noncommercial; do not copy it into this project. Paint mixing is also not physically equivalent to screened textile overprinting.

## Transferable diagnostic design

Keep stable, source-only connected-region anchors. For every role separately, a provisional density hypothesis h and source-only confidence c define a graph energy:

`E(u) = Σ_i c_i (u_i−h_i)^2 + λ Σ_(i,j) w_ij (u_i−u_j)^2`.

Use local adjacency and source edge/color/texture affinity for w; set zero across explicitly protected boundaries. Use Dirichlet fixed high-confidence anchors and `[0,1]` constraints; do not impose `Σ_roles u=1`. Shared geometry, independent fields preserve constructive overlap. Unknown source interiors may inherit a role only when connected to genuine supporting evidence. The graph itself neither creates ink hypotheses nor identifies ink physics.

The local candidate generation stage (separate from this regularizer) can compare single-role and reused-pair hypotheses using multiple provisional forward models (e.g. opacity-layer composition compared to reflective attenuation), color reconstruction cost, and a role penalty. Attenuation-only models cannot brighten, and require a separate substrate/base model. No quantitative optical equivalence without measured textile swatches. Keep source-only evidence independent from reference plate sampling. Never automatically discard an ink solely because a noncalibrated multiply model can recreate its RGB.

Expected useful cases: Butterfly locally continuous blue/yellow→green region can support concurrent blue and yellow densities; an independent flat green accent with a hard source boundary and protected interior should remain distinct. Mafanya may share existing colors through connected shading, but a separate flat colored detail must not be joined through global hue alone. Preserve small high-contrast tongue/letter accents regardless of global area. Ambiguous source-only cases remain ambiguous.

Verify using exact held-out paired digital masks, role-wise density rank/error, pair overlap, protected-accent false merges, crop/resize padding stability, and intentionally RGB-identical alternative recipes. Actual plate overlap is corroborating data, not physical print certification. No physical count inferred by this regularizer.

## Offline synthetic check

`python deploy/check-screen-density-regularization.py` (NumPy/SciPy only; no runtime changes). Nine cases at 32/64/96 synthetic resolution (three seeds each). A continuous two-role density field has additive random proposal error, and an isolated flat region has the same synthetic RGB as a valid overlap region. Correct hard anchors are *assumed*, including the independent flat-region identity and trusted endpoint densities; these are synthetic conditions, not claimed auto-detected by this algorithm.

Mean two-role density MSE decreased 0.032059 → 0.000468, and >25% overlap on the intended joint region remained 100%. For the separate accent, mean false pair density is 0 with its assumed correct anchor, but 0.66 without that anchor. This ablation explicitly demonstrates that the graph cannot infer independent print ink identity just from matching RGB. The toy denoising improvement is not a measured improvement on the real artwork corpus; candidate generation, extracting reliable anchors from source, and real heldout digital evidence remain necessary.

## Combined frozen pair-field experiment: negative real result

Use `python -B deploy/check-screen-density-regularization-pair.py --manifest /private/source-derived-candidate-and-reference-manifest.json --out /tmp/combined-density-reg.json`. This imports the frozen pair-field prototype from [SCREEN-LOCAL-MIXTURE-FIELDS.md](SCREEN-LOCAL-MIXTURE-FIELDS.md), without editing it. The graph domain is each model's already accepted, connected source support. Exact source plateaus and strong low-residual/margin, cross-model-compatible witnesses are fixed at their source-only proposal values. No unsupported point is changed, no coverage is extrapolated, and no new candidate is created. The same λ and RGB affinity scale as the earlier synthetic check are fixed before actual metrics. The reference roles and arrays are consulted only after inference. Grayscale shade is left at its raw proposed value when evaluating digital reconstruction after smoothing.

The compact [aggregate](SCREEN-LOCAL-DENSITY-PAIR-AGGREGATE.json) covers nine source cases. The native Butterfly blue/yellow pair is the only matched real accepted pair. Its accepted consensus (7,733 pixels; 91.5% actual overlap precision) is intentionally unchanged. Results within each model's original support:

| Butterfly metric | encoded before→after | linear before→after |
|---|---:|---:|
| neighbor density jump p95 | .267→.241 | .292→.243 |
| source DE76 mean | 1.53→2.46 | 4.56→5.46 |
| source DE76 p95 | 2.45→6.27 | 7.66→10.78 |
| actual blue MAE | .2398→.2392 | .09783→.09783 |
| actual yellow MAE | .4074→.4093 | .2313→.2414 |
| actual blue rank | −.168→−.174 | .018→−.041 |
| actual yellow rank | .531→.525 | .761→.737 |

Smoothing improves the visual field continuity metric but **does not improve Butterfly's actual density agreement robustly**. It increases reconstruction error and can violate the original residual condition (linear p95 >8). No production or candidate-gate change is recommended. A future inverse model would have to optimize spatial consistency jointly with reconstruction constraints, allow neutral shading to be re-fit, and evaluate against independently held-out actual density/overlap. Do not select its strength based on this validation example.

The synthetic smooth constructive control improves source residual (encoded 1.35→1.10; linear 4.01→3.45), which does not transfer to the real pair result. TeamScreen's 15 witness pairs all retain zero accepted support/consensus; exact and textured independent-green controls retain no accepted hypothesis, and there is no support expansion in any case. Individual rejected model fits may still have nonzero support: they are not valid constructive hypotheses. The test deliberately preserves the same hypothesis selector and reference overlap support; no improvement in precision/recall is claimed. Bob Marley not evaluated here: no corresponding source-anchor artifact in the provided manifest. No physical-count signal, role deletion, pricing, or runtime changes.
