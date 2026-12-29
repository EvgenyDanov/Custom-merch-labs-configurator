# Literal SVG paint evidence across several grouped sources

The existing strict authored-paint route handled one SVG and all-text compositions but did not handle several separately uploaded SVGs printed in the same group. Identical pixels could therefore receive a different form estimate simply by keeping the authored files separate: a narrow independent near-color swatch merged into another ink when only the sampled composite was used.

The same existing authored evidence requirements now also cover 2–4 fully placed literal SVG layers in one print group. This does not infer a separation from visual color similarity:

- Every unique source is held to the existing strict SVG parser; bounded static finite solid paint only. Native original and canonical normalized images must agree. Each native color contribution is separately recolored and reconstructed, preserving overlap.
- The complete actual composition is rendered through the existing renderer and ordered layer stack. Its full original and normalized results must agree, and summed per-color premultiplied contributions must reconstruct the actual group. Each declared color requires a strong surviving source and composed contribution; unresolved/fully covered colors keep the existing estimate instead of guessing.
- Geometry must be finite and fully within the group's rectangle and actual safe print zone; no positive proof for cropped groups. The worker verifies every original file digest with unchanged source identity; no files are rewritten. Mixed raster/text/gradient, fractional opacity, unknown or insufficient evidence keep the prior path.
- Bounds: 4 SVG layers, 8 distinct colors, 2 MiB aggregate unique source bytes, ≤262,144 native pixels per file, ≤100k path parameters and ≤500k cumulative replayed path parameters, 5M render pixels. A complete unchanged confirmed source-color set can skip the extra rendering. Existing physical fabrication, white-underbase and cap rules remain decisive.

## Evidence

Independent 12 paired actual-worker comparisons across six authored swatch triplets and light/dark fabric: each one-SVG and multi-source proxy is byte-identical. Four groups previously returned one fewer physical form in the layered case on the same composition. The revised path preserves the same authored source keys and form count in the layered and flattened cases. The other eight previously correct pairs remain unchanged. The worker/actual pricing regression also exercises the configurable cap and shared white roles, a four-source curved-geometry case with a repeated swatch, and conservative rejection for overlap/occlusion, gradient, partial opacity, crop, dimension mismatch and resource limits.

This is source-authorship evidence within the current engine; it is not a new algorithm for ambiguous raster prints or a physical ink calibration.
