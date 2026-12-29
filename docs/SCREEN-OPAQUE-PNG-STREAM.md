# Exact opacity witness for large alpha-bearing PNG sources

This is a narrow correction to the existing screen-print estimator, not a new color separation mode. A source must already pass the existing single-layer, unclipped, rotated opaque-dark-matte geometry and actual-render perimeter witness. A first-pass result must be unconfirmed complex, not a photographic or continuous-tone result. The normal complete estimator still has to accept the contextual result.

For static, noninterlaced 8-bit RGBA and gray+alpha PNG only, a successful primary draw establishes the decoded dimensions. The additional proof uses the native compressed bytes and checks the alpha residual of every source texel. PNG's filters operate on byte channels. By induction, all preceding alpha samples are 255 exactly if the encountered alpha residual equals the following values:

| Filter | Expected alpha residual |
| --- | --- |
| None | 255 |
| Sub | 255 at first pixel of row, otherwise 0 |
| Up | 255 in first row, otherwise 0 |
| Average | 255 at origin, 128 at other first row/column pixels, otherwise 0 |
| Paeth | 255 at origin, otherwise 0 |

RGB channels are not reconstructed. Chunk identifiers are validated in their original byte domain, all chunk CRCs and ordering are checked, and the proof requires exactly one consumed zlib stream, complete decompression and exactly the expected rows. APNG, tRNS, interlace, high-bit-depth, invalid chunk names, invalid CRCs, incomplete streams, any non-255 source alpha, and unsupported formats cannot certify this route. Ordinary intrinsic no-alpha and small native opacity paths remain in place. The regular-file/dimensions/source-identity checks surrounding the proof are unchanged.

The added proof is capped at 26 million pixels (a 38 × 48 cm, 300 dpi source is about 25.44 million), the existing 40 MiB upload cap, 16,384 chunks and bounded 64 KiB buffers. It yields to a one-second proof deadline and an earlier 3-second worker checkpoint; the existing six-second worker deadline is unchanged. Timeout is *absence of proof*, not a success or a statement that the source is transparent. Under load it may preserve the previous unconfirmed result, so automatic availability is not claimed to be timing-invariant. No partial result is used.

Evidence before integration: the same decoded RGB content in an approximately 17 MP opaque RGB vs RGBA PNG gives identical color analysis (three confirmed visible inks in the test on white); the old RGBA route was manual with five references. A single native alpha254 at the last pixel preserves the baseline manual result. Two checks each of 4488 × 5669, ~18.44 MB nontrivial synthetic texture with opaque alpha/one hidden alpha254 completed in 606–756ms, with exact expected outcomes. This is proof timing on one environment, not a speed guarantee. On a separately frozen nine-job actual-worker corpus, all previous normalized results were identical, sources/geometry unchanged, and no deadline was exceeded; includes opaque RGB/RGBA controls, hidden alpha254, photo and clip. Two malformed parser-only inputs rejected; all 11 parser checks matched after strict chunk-byte hardening.

This path never proves a physical pigment count on its own and never alters original image bytes, fabric colors, underbase policy, effects, Pantone decisions or design keys. The full existing reconstruction and suitability gates retain authority.
