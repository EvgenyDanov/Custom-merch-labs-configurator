# Opaque JPEG, PNG and static WebP source-frame invariance

## Reproduction

A fully opaque 1280×1476 original was decoded by the application's canonical
canvas decoder, then re-encoded as opaque PNG and lossless static WebP. All
three **decoded RGBA arrays** were byte-identical (SHA256
`a918ab363b21ded085587ea2fdf63053662bfa828cf0cb1ef01531e584e73724`), alpha
255 for every pixel. Actual 512px rendered group hashes were also identical
for each of the same three placements, independent of stored format. On
09586c5 the new matte-context retry was scoped only to JPEG: all 6 JPEG and
4 unrotated PNG/WebP worker calls returned black and two gray materials
(white 3 forms, dark 4 including base), but 8 rotated PNG/WebP calls stayed
unconfirmed with extra near-gray candidates. This is format-dependent
inference, not different pixels or a newly authored shade.

## Narrow correction

Extend the existing opaque-rectangle metadata proof to genuine static PNG
and WebP with **every native decoded alpha equal to 255**. It is not enough
for the low-resolution actual proxy to hide a tiny partial-alpha texel.
The original worker-inferred geometry, full containment, effects,
source dimensions (max 4MP), area, dark frame and non-photo/continuous
eligibility checks remain. Native checks occur only after cheap actual
geometry and dark perimeter checks. Existing `nativeLiteralProof` and
`nativeAlphaProof` remain in their normal downstream order. No special
format-specific palette merging, count clamp, alpha modification,
underbase change or new version of the engine.

Canonical upload filename/magic and same decoded renderer Image are
required. No-follow regular file, existing source byte ceiling, matching
preflight dimensions, read bounds, stat identity before/after, and existing
outer worker source-identity check. PNG chunks are bounded, reject APNG,
unsupported higher precision and unknown critical chunks, require IHDR,
IDAT, exact terminal IEND. This is a conservative static-container check on
an already successfully decoded image, not a second full PNG decompressor
or CRC validator. WebP uses the existing static RIFF/frame upload parser,
including animation and multiple-frame rejection. Native alpha is checked
1:1 in bounded canvas strips. JPEG uses its original signature route.

## Verification

- 5/5 focused tests pass including hidden native alpha=254 texel even when
  512 proxy opacity is unchanged, explicitly opaque alpha-bearing PNG and
  WebP, fake extension, animation/APNG, malformed chunk bounds, clipping,
  concavity, extra layers/effects, cache and photographic veto.
- 54/54 actual worker calculations, three exact decoded encodings × three
  placements 0/11/27 × two fabrics × caps 2/6/12. All 18 cross-format
  placement/fabric/cap groups exactly equal in full normalized ink rows,
  coverage, count, status, flags and evidence. White three forms, dark four;
  cap2 stays manual/form-limit, caps6 and12 accepted. Source bytes unchanged,
  max observed worker elapsed 2.916s (not a latency guarantee).
- Independent cold-separated holdout, eight pairs / 16 actual workers,
  all 16 normalized outputs exactly unchanged vs 09586c5. Includes close
  opaque swatches, small accents, hidden hole/soft alpha, continuous photo,
  physical clipping, actual multilayer. One pre-existing opaque 15px accent
  case remains manual (not newly confirmed). Seven pairs with identical
  actual proxies exact PNG/WebP; one soft-alpha pair has ±1 decoded RGB
  difference (same count/status, unchanged baseline). Source/native/actual
  digests/geometry unchanged, max 3.178s, no timeouts. Source pixels are not
  posted to or shipped with this documentation.

Private aggregate fingerprints: 54 worker matrix `efd9430a…`, frozen safety
comparison `2031b264…`. Runtime SHA256
`6e2c4a9a826cccaf55eec300e1b54200891fdde9fe6b4cdcc78111b51154fb48`,
test `ab54962fbef3d034fc4896d4410049860730c442b3023f456c7e8b32088e11c2`.

## Final integrated regression

Typecheck, web build, deployment smoke check and full test suite including
both restored private reference fixture tests: **911/911 passes, no
failures or skips** (283943.4 ms). All 78 actual workers from the previously
recovered cohorts and 14 direct user images again matched the prior matte
checkpoint's full normalized source results on the same persisted bytes
and settings. No source modifications, missing cases or timeouts. This
compares the same reconstructed prior corpus, not the original lost
pre-restart manifests, and is not physical plate calibration.

Full-suite log SHA256 `9d708e893141b6a2e4f017e1e3a69a6469779e587063c6b3ffb35b5693011aae`;
paired-regression aggregate SHA256 `9a3d9a5ecebc55bf6cbf4f9ab28aab240de08f07fe9be16f7ea51e0342880573`.
