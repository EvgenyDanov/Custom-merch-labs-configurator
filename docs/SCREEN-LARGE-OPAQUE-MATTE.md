# Large opaque raster source-boundary invariance

## Real regression and scope

The 4 MP bound formerly used to prove an opaque rotated rectangle was also
the decoded Image cache bound. Typical production sources can legitimately
be larger (including A3 at 300dpi). On 12a06b9, the same private original
Dragon JPEG, canonical-decoded, nearest replicated 3x and re-encoded as
3840×4428 (17,003,520 px), yielded three source inks on white and four
physical forms including underbase on dark at 0°, but rotated 27° yielded
manual 5/6 candidates. Lossless RGB PNG of this *same* JPEG decoded byte
array reproduced the same error. Canonical decoded RGBA SHA256 for both:
`619c721ebd16be53fc150c2728fcb99814193707ce4d1e2f5afe1e7f7d0c0361`,
all native alpha 255. No palette intent changes with rotation.

A lossy static alpha-free WebP variant exhibited the same count instability;
its decoded bytes are not asserted equivalent to JPEG/PNG. The regenerated
WebP changed compression settings/decoded bytes after a cloud reset
(final hash `2fab7863639fb4a6db4c11dc9db9c2ef3f616817f4b64164e9ef48fb4a8a5764`).
It is a separate positive control, not a byte-equivalence claim.

## Correction

The primary actual successful draw records only decoded width and height in
a job-local map, after the strict renderer has loaded and drawn the source.
The map is not shared with optional resampling, exports or another job.
The existing 4 MP Image cache and source-identity digest are unchanged.
No native large Image is retained or decoded a second time for this proof.

For >4 MP, allow only format-intrinsic opacity within the existing 40MP,
12,000 px-side and 40MiB upload bounds. JPEG magic and bounded SOF metadata
must match both actual decoded and layer dimensions; max 4,096 markers and
1,024 total padding FF bytes prevent excessive tiny synchronous reads.
Static PNG must be genuine supported non-alpha color type 0, 2 or 3,
no tRNS or APNG. Static WebP uses the existing bounded RIFF parser and
requires one lossy VP8 frame without ALPH, VP8L, alpha flag or animation.
Neither an alpha-bearing large PNG nor VP8L can qualify even if the proxy
appears completely opaque. Small sources retain the prior exact native
alpha=255 proof. No source pixels are changed and no new palette rule,
forced automatic count, pressure-cap merge, or color-separation version
is introduced.

The existing actual rotated full-rectangle geometry, containment,
transparent fringe, dark perimeter, single visible image, source identity,
technology, non-photo and no-effect/clipping conditions all remain.
The existing V2 suitability and contextual matte analysis still determine
whether to adopt a confirmed estimate or keep manual/DTF. Existing native
literal and density proofs retain precedence. An already confirmed result
does not invoke an extra contextual retry. The metadata is not used as
direct physical evidence of separate inks.

## Frozen candidate verification

- TypeScript and 7/7 focused tests including large actual successful
  draw metadata with empty Image cache, wrong/missing dimensions,
  physical clipping, alpha-bearing PNG/tRNS/APNG, explicit alpha WebP,
  VP8L, animated, fake extension, mismatching JPEG SOF, total padding
  budget, failed draw; previous native alpha-hidden, geometry and photo
  tests remain.
- 24/24 sequential actual cold workers, 180MB configured JS heap and
  six-second outer test limit: 3 formats × 2 fabrics × (three caps 2/6/12
  at 27° plus 0° cap6). All source hashes unchanged, all visible, none
  time out. Elapsed 3.107–4.464s, not a universal latency guarantee.
  White 3 forms, dark 4 including base; cap2 sole form-limit, cap6/12 OK.
  All six rotated format/fabric groups have exactly identical full ink
  rows across caps. All eight corresponding JPEG vs RGB PNG combinations
  have exactly equal complete analysis objects, including ink coverage,
  evidence and status. At 27° both return #000000, #4d4d4b, #bab8b6
  (68.30%, 19.30%, 12.39%). WebP independently retains three source
  inks, its actual shades differ slightly due to lossy compression.
  Rotation changes observed sampling RGB slightly, not the physical count.
- Candidate-specific independent holdout is a separate check, not included
  in the above count; its result must be established before integration.

Final runtime SHA256: export.ts
`658b9f0900361f8699675e469cbb9739557b660bdee87bd0f55b491493d4f345`;
screenWorker.ts
`f840b92285378ba1ad0a341cff122b76ffcf7a19358c3b48ba699b157e340796`;
screenOpaqueMatteFrame.ts
`e33bf272550233fba5ec0448651184a36876e9d51961a6987dd071cf3be403d2`.
Focused test SHA256
`72ab5306110afea08c3a81781d9c95a5598375863062119f93c1e9e2bbf8f29c`.
Private actual aggregate SHA256
`1e10a6dd669ad57980a0cf1499c32c8b2f1eb1f2dad23aa0240ca3d0121c7960`.
No user source art is included in Git or this evidence.

## Independent frozen safety holdout

13/13 cold actual workers plus malformed RIFF rejection; all 14 normalized
results exactly unchanged versus 6e4febe, including source ink coverage,
status, count, photo/veto flags. Encoded source, bounds and metadata
unchanged, no timeouts; maximum 4.171 s. Six intrinsic-opaque controls
already had four forms and retained them. A3 graphic with true small
accents retained both accent source keys and stayed six unconfirmed
candidates; photo-like control stayed unconfirmed with photo veto. Native
alpha254, palette tRNS, VP8L soft alpha, EXIF orientation and physical
clipping retained baseline behavior. These are frozen independent synthetic
controls, not physical press calibration.
Comparison SHA256 `8310438c8ae2d66314e7e8e579a2bb1795211940ed4d64a186f8f66b178ef4a3`.
