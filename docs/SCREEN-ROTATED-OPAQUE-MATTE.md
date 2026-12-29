# Opaque JPEG source boundary under rotated group rendering

## Reproduced geometry sensitivity

The existing gray-material tonal estimate for one fully placed original JPEG
used three source inks (opaque black, dark gray, light gray; plus underbase
on dark cloth). The same image rotated by 11°/27°, without physical clipping,
was sometimes left with four/five reference colors and an unconfirmed count.
The proxy raster is axis-aligned and contains transparent corners. The
existing tonal context's frame-connected opaque black matte rule seeded from
the rectangular canvas edge; it lost its matte when the black original frame
no longer touched enough canvas-edge pixels. A transparent corner added by
drawing a rotated opaque rectangle is not a new artwork color.

Initially investigated a source-coordinate fallback comparing the unrotated
512 sample, an independent gray plateau sample at 768, and actual rotated
references. It returned the wanted palette, but **it is not a safe exact
alias proof**. The bright variant #BFB7B5 has 2,140 exact opaque RGB pixels in
the original JPEG, 1,248 exact 3×3 core pixels, and distinct connected
regions. It is not necessarily an interpolation artifact. Both bright
variants share luminance, and the canonical primary #BAB8B6 lies in the same
native connected luminance bands, but that alone does not distinguish an
independently authored adjacent close tint. Some alias core perimeters are
not locally intermixed within ordinary resampling support; widening the
radius to fit one print could hide a true accent. The source-only recurrent
plateau probe at 768 corroborates a plateau, not every physical ink or role.
A native dark variant without a wide core can still be an authored dot.
Consequently the many-to-one source-orientation fallback was rejected and
is **not** included in the proposed runtime.

## Geometry-metadata matte correction, same engine

Instead, supply the existing matte context a verified boundary of the actual
opaque image, not its surrounding transparent axis-aligned canvas. No source
color or mask is changed, no RGB distance merge is added, and the actual
group proxy still passes the same complete V2 regional and suitability
checks. The ordinary original result is evaluated first. A contextual retry
is only eligible for a non-photo, non-continuous, unconfirmed manual result
with complex/form-limit review codes. A new confirmed matte-context result
comes from the existing estimator/finalizer, not from forced count; a photo
or continuous-tone veto remains a veto.

The worker validates one visible original JPEG layer and matching canonical
stored source signature/dimensions; complete layer AABB matches the
production plan; the rotated rectangle is strictly contained in the actual
contour even for an old project without safe margin; the production crop
function reports no clip. Multiple layers, effects, non-JPEG, uncovered
geometry or mismatched metadata refuse. At the actual proxy's verified
render scale, interior pixel centers at least 1.5px from the rectangle
boundary must be opaque (alpha≥248), and exterior at least 1.5px away must
be transparent (alpha≤8). The source perimeter uses actual opaque-support
pixels with a four-neighbor outside that support. All four geometric edges
must be represented. At least 60% of the perimeter must be near black
(the existing threshold). Otherwise no contextual rerun.

The tonal extractor reserves only the existing alpha≥248 connected
near-black component in an analysis copy, retaining its actual dominant
source RGB and alpha-equivalent area as a counted ink. For the verified
source perimeter, the existing 12–98% matte-area condition uses opaque
support rather than padded canvas area; without metadata the original
threshold is unchanged. The worker's exact-content analysis result cache
includes the perimeter option in its options hash. Regional reconstruction
is source-pixel independent of that legacy boundary metadata. Actual
source hash, project geometry, group design key, order/price/exports and
effect settings are unchanged. Metadata is generated inside the worker, not
accepted in a customer-supplied request. No mask or price authority is
established by the rejected source-oriented model.

## Isolated candidate checks

Relative to the existing gray-corrected engine, actual fully contained
rotations of the original JPEG now produced the same source RGBs:
#000000, #4D4D4B, #BAB8B6 in all 12 combinations (rotations 11°/27°,
dark/white cloth, caps 2/6/12). Dark four forms with white underbase,
white three forms without it; cap2 returns manual/form-limit, caps6/12
return OK. Source bytes unchanged. The retained actual raster coverage
varies slightly with sampling geometry (r11: 70.04/16.77/13.19%;
r27: 70.00/16.88/13.12%), not with cap or fabric. Cold first worker
5.237s, subsequent .347–2.284s; outer six-second deadline is unchanged.
These are measured runs, not a latency guarantee or calibrated press recipe.

```sh
npm run typecheck
node --import tsx --test server/test/screenOpaqueMatteFrame.test.ts
```

All three focused geometry/cache/suitability tests passed: actual source
perimeter/matte counted ink and unchanged source bytes, old no-safe-margin
clip, concave contour, extra layer, effects, forged support/non-JPEG
signature/non-black perimeter, ordinary exact-content cache preservation,
and a full-color photographic suitability control.

Frozen isolated runtime SHA-256:
- `shared/screenAnalysis.ts`: 7e67603d746dda8276059002ab7b4190a074134dfa26c1067c41f9d8798b3abf
- `shared/screenTonalContext.ts`: 407d56a585f9855ce0b8cb693da57fdb8bf4e93928cc8285a769e3e39f0380e2
- `server/lib/screenWorker.ts`: fdf0cdb500fe373e596bef630525106a48cd13666ffd67622788146ee1fcc11c
- `server/lib/screenOpaqueMatteFrame.ts`: d1689822cf951207df7540bde914cddaaa93908257b7834342396da8caedfd44

Independent frozen geometry validation is separate. No literal color
deduplication and no claim that adjacent source-neutral tints necessarily
use one physical pigment.

## Independent frozen placement validation

20/20 actual workers finished; no timeout (maximum 4112ms). All eight full
placements of the same original upload ID retained the same three source
colors and correct substrate-specific count (dark 4, white 3). Four rotated
cases became confirmed; 16/16 non-target cases were exactly unchanged in
normalized full ink rows, coverage, flags, status, count and default-tariff
replay. These included the clipped source, same-source unrotated placements,
close independently authored colors, thin accents, fabric compatibility,
continuous-tone photo veto and two overlapping multi-layer compositions.
Actual placement bounds and SHA-256 of source bytes were unchanged 20/20.
Cache-crossing replay reused the same source ID across placements and fabrics.
The comparison is not a calibrated physical press recipe or a customer quote.

Private aggregate hashes: geometry `55686de7` and safety `e4c04c97` (prefixes).

## Recovered integrated verification

A cloud restart interrupted the initial integrated application suite and
removed temporary fixtures/logs. The identical tracked runtime was restored
from verified Git bundles and all subsequent outputs were kept on durable
storage. Typecheck, web build and deployment smoke check passed. The full
application suite reported 909 total, 907 pass, zero failures, two skipped
optional private-fixture tests. These fixtures were restored from the
previously archived independent public Firefighter PNG and Face/Panther/
Propeller NPZ inputs (deterministic private-points generator); targeted
replay of both test files was 7/7 passed, zero skips, including the two
previously skipped tests. Thus all 909 tests were covered with no failures
across the full and targeted runs, not a single 909-pass invocation.

Reconstructed the prior regression cohorts using exactly the frozen 61
synthetic cases, recovered 14 original user-art cases, six designer
originals + two regenerated source proxies, and nine archived Magic
Buttons sources. The original temporary manifests/logs could not be
recovered, so compared **paired** baseline 7748d2e and candidate 9b59a6c
on the same recovered bytes/settings; this is not a claim of identity to the
lost historical run. 78/78 actual worker and 14/14 direct results had
zero normalized differences in complete source ink rows/coverage, flags,
status, count, mode; no timeouts, missing cases or source changes. The
reconstructed designer/Magic fabric choices and proxies are documented in
the private recovery manifest, not represented as calibrated press labels.

Verification aggregate SHA256 1f1c81dca3666ede26de857c92180cd847c2a7bb47ea89e00b0a367bb01eb247;
full application log 006eed2a1ebd11e8492071c37f4c4ad674e970afe8d46aff3fcad6bc14eaf2bc;
private-fixture targeted log 1e7ac3198f9694549efc81447f46d735cff1e0ebec6ac220fe602b3bea72d29e.
