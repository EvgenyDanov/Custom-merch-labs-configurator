# Deterministic bounded authored-source proof

The existing positive text/small-vector proof ran after generic analysis and
returned the proxy-derived prior when wall-clock progress exceeded 1800 ms.
This could falsely approve a cheaper palette instead of checking actual
independent authored paints. Under concurrent test load, a three-color SVG
lost its second close brown paint, yielding two physical forms and status OK
even with a two-form equipment limit.

Reproduced deterministically on 524c5dd without actual processor contention:
the ordinary existing worker test passed; a test-only wrapper advances the
monotonic clock by 2000 ms between the first and second time sample for a
specific job category. It registers before the actual worker message
handler, waits for import readiness, and changes no worker inputs, timer,
renderer, source bytes, environment feature flag or result.

- SVG: old confirmed #7f4617 / #ffffff, omitted actual #804718. Two physical
  forms, status OK instead of form-limit.
- Text: old confirmed #804718 / #ffffff, omitted actual #7f4617. Two physical
  forms on dark fabric.

Minimal fix removes the elapsed-time guard and now-unused start timestamp.
It does not reorder the proof, weaken photo/continuous/invalid/technology
vetoes, source identity, actual visibility/replay, or the existing limits:
1..8 text layers, 8 colors, 4M render work, no higher retry, single SVG
native dimensions <=262144 pixels, 5M render work, existing bounded safe SVG
parser. The outer six-second worker timeout/termination still governs the
whole job; no partial cheaper price can result merely from the elapsed
clock suppressing this route. Unsupported/incomplete evidence still falls
back under the existing rules. No new separation algorithm/version.

Final TypeScript PASS, all 3/3 focused suites pass (normal, SVG clock jump,
text clock jump; each five actual worker jobs with corresponding direct
references). All three authored colors survive, white underbase is not
double-counted, cap2 remains form-limit, existing confirmed source
palette and unsupported gradient stay identical to direct baseline when
applicable. Whole-suite subtest times 8.23s / 6.52s / 6.29s, not single
worker latency; no physical-count guarantee for arbitrary SVG/raster.

Runtime SHA256 ea020841e297a4f3dd7099beff6ae57cda283010fe13beb4f72234a0c5f4ca0c.
Test SHA256 b2d001ff1624b120bf840b3b5e50418ddcd997dfe6b0361284e8d2da7a7f85fb.
Wrapper SHA256 e8708c968de8162d461c9e5bd32d99f81d5d5c2af61e380bb3d67895972ae4d1.
