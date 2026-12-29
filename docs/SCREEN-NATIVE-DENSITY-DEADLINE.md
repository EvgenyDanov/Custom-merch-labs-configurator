# Deterministic scheduling of verified native density

The customer quote worker previously used an elapsed-time limit (2200 ms)
for the small native alpha-family proof **after** ordinary inference and
generic resampling. Under concurrent test load one already-known rotated
source returned nine/ten incorrect reference rows with a numerically
confirmed form count; an isolated retry returned the expected two inks.
The source upload digest and PNG data had not changed. The estimate must
not depend on whether the same two positive source witnesses are reached
within a wall-clock sub-budget.

## Change and scope

- Try the existing bounded native alpha-family proof once, after the
  initial 512px composition and literal-source proof, before generic
  resampling. Both small and large source routes retain the previous pixel
  and operation limits (262,144/524,288 native pixels, 15,000,000 work).
- Return an explicit verified analysis only after native source digest,
  actual composed proxy reconstruction, alpha conservation, and each
  native/proxy pure contribution witness have passed. If an already
  confirmed analysis has the identical source keys and form count, return
  that analysis unchanged. Otherwise use the existing finalizer. A failed
  proof returns no replacement; generic sampling and authored checks remain.
- Skip contradictory generic resampling only on the accepted native
  evidence. The existing actual-composition subregion check remains.
  The photo/continuous/invalid/empty/technology/multiple-visible-layer
  exclusions, source identity before and after the operation, source-size
  and press-cap semantics are unchanged. The production six-second outer
  deadline still applies; a timed-out job returns no result, not a confirmed
  palette chosen merely by CPU load. No new algorithm or input threshold.

## Reproducible regression

```sh
node --import tsx --test --test-concurrency=2 \
  server/test/screenNativeDensityWorker.test.ts \
  server/test/screenNativeDiscreteDensity.test.ts \
  server/test/screenNativeLiteralWorker.test.ts \
  server/test/screenV4NativeGroup.test.ts \
  server/test/screenGrayPlateaus.test.ts
npm run typecheck
```

All 17 tests passed on an isolated candidate using the same gray-plateau
and upload changes. The small rotated 256×192 source retained two exact
source RGBs plus one underbase for press caps 2/6/12. On an instrumented
replay, both source hashes matched, all three composition reconstruction
errors were zero, both inks had 4,096 native pure pixels and over 18,000
proxy pure pixels. Replacing source bytes with an independent translucent
foreign accent produced `unexplained-visible`; no density replacement was
accepted. Clip/plan/source mutation/resource negative cases passed too.

Final concurrent small worker cold/warm durations were 4.114/1.160/0.792 s;
changed negative 2.147 s; larger discrete
cold case 5.060 s. Independent earlier concurrent test cold 3.900 s.
These are observations, not a new timing cutoff or universal guarantee.
Frozen worker SHA-256:
`14dcf03fcb51d376795a14fec1135a964c5e3a921ce0cf4dcff4f5dd55c1c96a`.

## Customer grayscale artwork control

An original opaque JPEG is ineligible for native PNG density proof.
The final gray-plateau estimate was unchanged by moving the PNG proof:
on dark and pure-black cloth all three cap settings (2/6/12) retained
source black, dark gray and light gray, plus one underbase; the cap-2
result was manual/form-limit. On white, caps 6/12 retained the same
three source colors without an underbase. Original source bytes were unchanged.

White-cloth cap 2 exposed a different, cap-specific legacy resampling
cost: a six-second timeout safely returned no result. Two isolated
retries confirmed this. A diagnostic-only 12-second run on the final
candidate returned the same three inks/manual form-limit in 10.706 s;
the pre-gray engine instead returned its older two-ink estimate in
4.355 s, and the gray-only candidate also exceeded the longer diagnostic
deadline under load. This is not an increase to the production time
limit. The additional coherent gray mode made the old generic
over-cap resampling branch eligible, while the actual source is JPEG
and bypasses native density altogether. A separate gray evidence
policy review is required; do not lower the inferred count to fit a cap.

## Narrow gray-mode resampling policy candidate

An optional internal list of actually accepted gray plateau source anchors
is carried through `tonalPlan`. Re-sampling is ineligible only when an
anchor survives as the same neutral RGB in final clusters, the model has
no complex conflict, and every review code is `form-limit`. All previous
photo/fabric/book/complex vetoes remain. This is a resampling eligibility
change, not a new inference or pricing algorithm.

Isolated candidate `screenAnalysis.ts` SHA-256:
`7d9b8c74e4be2a4249c84e5035dec9f8ef1d20b711f00bcf63edcaeae83c7611`.
Typecheck and three gray helper tests passed.
Frozen 18-gray holdout, actual512 direct and actual production worker,
caps 2/6/12: 107/107 comparable models identical, including all
reported ink RGBs, coverage, roles, confidence and codes/evidence.
One previously known ambiguous optical control timed out at cap2 in
both versions; no additional timeout. Source immutability and direct
cap invariance 18/18.

The customer white JPEG's actual cap2 result was manual, three unchanged
RGBs/coverage (70.13%, 16.67%, 13.20%), source unchanged, initial cold
3.962s. Caps 6/12 returned OK with the identical palette, .763/.695s.
A repetition concurrent with unrelated full test suites hit the existing
outer deadline (6.006s); no fabricated palette was returned. This does
not imply that any wall-clock timing is guaranteed.

After unrelated full suites completed, a second cold worker isolated
repeat succeeded: white cap2 4.310s/manual confirmed3, cap6 .426s/OK3,
cap12 .475s/OK3; exact source and identical coverage. Direct old/new
full JSON `ScreenAnalysis` on the same actual512 artifact for all
three cloth colors × caps2/6/12 was byte-identical on 8/9 checks,
and identical on 9/9 with only `resampleEligible` removed. The sole
raw difference was exactly the intended white-cap2 flag true→false.
