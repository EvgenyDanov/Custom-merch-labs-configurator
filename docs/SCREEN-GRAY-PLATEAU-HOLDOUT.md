# Independent neutral plateau and tonal controls

Frozen before the neutral-plateau candidate, 18 synthetic sources.
This evaluates digital authored gray identity evidence, not measured physical
inks; source-only reconstruction remains ambiguous.

Generator SHA-256 `52edb08b7eb16615d18b401e9c20eb894e369ac8f569ed03695aacc638ad55c8`,
manifest SHA-256 `9f699394fc3955b6021556b2b0dcd6aab4029798a3d1154be7cda8d1c261d4d7`.
Run `python deploy/check-screen-gray-plateau-holdout.py --dir /tmp/gray-plateau-holdout --manifest /tmp/gray-recreated.json` and compare recreated manifest to the frozen manifest. Verify the source hash (JPEG encoding may differ between Pillow versions).

## Expected policy

8 exact authored gray (two disjoint, two adjacent, two fine, two close on
light/dark substrates), 2 lossy independent-plateau author-intent controls,
1 two-gray distressed, 1 two-gray alpha, 5 ambiguous neutral tonal/optical/
fine halftone sources, 1 black/white-on-black special. Evaluate source
identities with one-to-one maximum-channel RGB difference ≤10; intentional
gray stops should not be erased, but loss of evidence is not permission
to fabricate an automatic count. Manual/unconfirmed retained colors remain
acceptable for close and lossy sources. For ambiguous continuous sources,
do not score latent count; a single screened pigment or multiple may both
be legitimate. Compare engine eligibility, count certainty and extra ink
candidates independently. Preserve alpha/cloth white merging, cap
invariance and source immutability. Do not select or tune cases based on
the actual candidate.

## Baseline 49ebc24

Existing real-image group/worker harness, actual512 direct caps 2/6/12,
native source direct cap6, actual real worker cap6. No real reference
forms; synthetic manifest's expected-count field is diagnostic only;
score using `check-screen-gray-plateau-eval.py`, not the original
real-reference harness aggregate for ambiguous controls.

18/18 workers/native samples complete. Direct actual512 cap invariant
18/18. All authored source color identities retained in exact, lossy,
alpha and distressed controls. Six of eight exact controls automatically
price with correct confirmed digital count; two close controls keep all
three grays but remain manual/unconfirmed, while native source direct
confirms them. Lossy dark auto5, light manual4, both retain all source
colors. Distressed dark3 and alpha light2 auto. Ambiguous smooth white1
auto, smooth dark10 unconfirmed (native9 unconfirmed), optical white1
and dark3 auto, fine ordered halftone actual512 1 auto vs native/worker2
auto. No unique physical-count objective for these controls. Black/white
special3 manual confirmed; white artwork merging and fabric match remain
separate roles. Thus primary purpose of these holdouts is avoiding new
regressions; existing independently drawn broad gray sources are already
often correctly represented. Improvement on the new customer source
requires a separate direct/worker comparison, not a claim of held-out
accuracy improvement where baseline is already correct.

## Candidate frozen independent check

Two isolated candidate files: `screenGrayPlateaus.ts` SHA
`5a17d41ca8a8ae97adb176cf966af3644193e4a83b75eec3fa6453db158526f2`;
`screenAnalysis.ts` SHA
`ef95afd4f1dc523806fd1d0c2f97ed3bbc9a69bf42ccd676b672dc2edd9aeab2`.
Derived from 49ebc24, no other runtime changes.

All 54 cap6 rows (18 × actual512/native source/worker) have identical
status, count, confidence, source palette, ink roles and codes to baseline.
Direct cap2/6/12 all 18 invariant. Worker cap2/6/12 53/54 calls complete;
one ambiguous optical JPEG cap2 times out, cap6 and cap12 agree. A cold
isolated retry repeats the cap2 timeout: do not claim model cap invariance
on a missing result, and do not infer a new ink count from this timeout.
The baseline cap6 already prices the same optical source with 3 forms,
but the physical count remains ambiguous. No independently authored
gray lost/new and no change to ambiguous eligibility at cap6.

Baseline report SHA `02649086458cebe76b970e7f7798637d863470037c6374ca9affd4524e4cb1a2`;
candidate report SHA `16b7c12f2732ff69bd1feffda5a36d50264ab518e74bbf59ad6f5b9df6f01936`;
comparison SHA `037d6c2df8a3acbcca37130b75d7f5c09879207d4a9e327fa8cedb6b2ca4b8fc`.
Reports are scratch results; artwork and local paths excluded from Git.

Prior independent regression of gray-only two-file candidate: 61 synthetic
workers + 8 real designer references + 9 public PSD source proxies,
14 user art direct512, all completed, no change to palette/status/count/
roles/codes against 49ebc24. This covers broad existing routes and the new
18 controls without fitting their layouts.

Combined integration snapshot over upload changes and deterministic native
alpha fallback, `screenWorker.ts` SHA
`14dcf03fcb51d376795a14fec1135a964c5e3a921ce0cf4dcff4f5dd55c1c96a`,
same gray candidate initially: 61 synthetic worker + 14 user direct512
complete with exact count/confidence/codes/ink row equality including
coverage vs 49ebc24. Both density-alpha controls correctly remain 4 forms.
A later resampling-policy guard is a distinct frozen performance change,
verified separately; these results specifically bind the pre-guard SHA.

Final combined prior real designer8/Magic9 also complete, exact full ink
rows and source coverage versus 49ebc24. Combined total78/78 worker jobs,
zero timeout and no observed change, plus14 exact direct user art.
Aggregate reports SHA-256: old23 `0aa89ac4bb0bd02263361793469436ae932f4bf6f6e0167dad3172d04d523e9b`,
tonal19 `cd6d3d801e80ed64753f71a63e59f2313f565bd836e102985c24c82867cf0b06`,
literal19 `b0961822a7896659ad69853d09eb84406458d74ced3c941c33f72bb3763b0804`,
user14 `ee77c02051b27e958d61d9bba0d58b678376802256cfc7d9acf2427b4066f75f`,
designer8 `6ada927b184d89a68f5878a8790f9cee9bfab6d19644cf03e6d233dc50da112d`,
Magic9 `72214412cb454a022dda3eb7558e7973a0405791a4bf8338697c327ebd82f27c`.

A separate baseline 49ebc24 cold cap2 retry on the ambiguous optical JPEG
also times out 6012.6ms, then cap6 and12 return identical3 at 3611/238ms.
The initial gray candidate repeats this known limit 6009.8/3646/424ms;
this is preexisting runtime behavior, not a gray model regression.
