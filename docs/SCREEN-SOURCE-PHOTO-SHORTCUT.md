# Source-only positive photographic verdict without unnecessary reconstruction

Existing price API has a hard six-second worker deadline. A provided
complex 2048×2048 RGBA original (first of two source variants) at full
344.8mm square, dark fabric, cap6, representative diagnostic ink book,
reproduced a cold hard timeout at 6007ms. A longer diagnostic completed at
~6766ms with a legitimate photo-review status (33 source reference rows,
no confirmed physical form count). The second supplied source variant
completed in ~3439ms with complex-only unconfirmed 11 source reference
rows. The original constructor displayed a higher DPI; chat-provided
bytes are the exact inputs tested, production ink book/load may differ.
No physical film count certified.

Phase profiling first variant: render ~127ms, legacy ~818ms, region
extraction ~729ms, initial reconstruction ~1325ms, suitability ~552ms,
worker startup variable. No optional 1024/native/authored work in this
case. Existing first photo shortcut only handled region overflow.

General exact optimization: `sourceAgreement.exactLimited` requires at
most 12 distinct alpha>=96 source RGBs. A source scan witnessing 13
proves it false, so the only reconstruction-dependent early graphic
shortcut cannot apply. In the existing legacy-photo path with reference
inks, if source-only suitability is already `photo`, the final
`photoReview` uses the exact same legacy source rows independently of
regional model, and full reconstruction is unnecessary. For source-only
negative results, a call-local resolver maps already computed immutable
source metrics to the actual later reconstruction; never cache a partial
stage. Exact-literal, source-only tone/graphic and all downstream branches
are preserved. Diagnostics still run full reconstruction. No new photo
heuristic, no changed thresholds, no arbitrary worker deadline increase.

Measured two cold candidate runs 3172/3679 ms on first source (baseline
cold timeout and longer 4657–6766 ms; workload dependent). Exact full
analysis JSON identical to baseline when completed, first and second
source variants; second remains complex unconfirmed. Ten independent
frozen control results byte-identical across literal/close swatches,
white sharing, thin accent, distress, density, over-cap, photo and
continuous examples. Three new deterministic focused tests passed,
including independent nonoverflow true-photo, negative model-dependent
resolver and exact-literal guard. Actual negative legacy-photo example
not found in sampled blind images; resolver tested directly under
accepted/rejected/inadequate model. Source image hashes unchanged.

Runtime SHA256 screenAnalysisV2.ts
`42dbf5be97c661d645fd44270c05a8adb734d967f6db0e3443792b6e9d24f85b`;
screenV2Suitability.ts
`ec1c3df62e609ca808a00a4d9b5575dca0cd20d1a690561427eb65158d119f50`;
focused test `04f6e9948501546f22a31229211ac2b5154b42c7f0fa4e53cdf9c8caa24b521c`.
No user source artwork included in repository.
