# Diffuse exact raster accent: ambiguity, not automatic ink reduction

A color candidate can be protected as an accent because some small local
marks are real visible pixels, without establishing that those marks are
a separately printable pigment across the whole artwork. An exact opaque
RGB palette and a zero-loss digital reconstruction may fit both a
three-ink stipple and a two-endpoint image with an intermediate raster
state. These two source histories can produce identical bytes; selecting
one physical recipe from RGB alone would be unjustified.

The existing V2 ambiguity-only path requires a plausible pair of protected
endpoints, repeated local interleaving, compact disconnected components,
spatial separation and no sampled coherent/elongated independent region.
Previously it only considered candidates classified as regions, so a
diffuse exact intermediate classified as an accent escaped the
contradiction while the exact-limited digital reconstruction certified all
three color hints.

The extension considers only a protected accent with zero core support
in an exact limited palette (<=12 visible RGB, all visible alpha 255).
It independently samples actual analysis RGB pixels of that exact accent,
not just its sparse positive labels. The actual input is the composed
analysis proxy, not necessarily native source bytes. Established region
label evidence, ordering and component work budget remain unchanged;
additional hypotheses have a separate bounded component budget. Independent
line/ridge and fractional-alpha families are not newly considered. No
palette candidate is removed, merged, replaced or made more certain;
the existing ambiguity result preserves the source hints and routes
unconfirmed physical count to review.

## Validation

Isolated base f1a0f73. Frozen 19 procedural cases (256/512/1024 px), each
white cap 6 and dark cap 2; 38+38 actual worker rows with unchanged source
and proxy hashes. Four differences only: an ambiguous exact raster and
its byte-identical alternative three-ink history, white quote suppressed
and dark exact over-cap claim suppressed (no count or color-key change).
The remaining 34 normalized decisions were unchanged, including isolated
dots, thin curve, repeated dots/stripes, off-chord three-ink stochastic,
two-ink stochastic, regular halftones, transparent density, flat logos
and photo-like controls. A different dense chromatic mixture remains
confirmed by the baseline route; no broader threshold change is implied.

Real upload/API 12+12 requests repeated only those four intended changes,
with exact original upload hashes. No other normalized output changed.
Existing unrelated baseline errors (e.g. tiny independent midpoint
under-count and monochrome photo estimate) are not fixed by this rule.
No assertion of physical color, actual screen density, or measured press
behavior is made.

Fresh-process ABBA (8 jobs per process, 32 total): each variant repeated
8/8 identical normalized outputs; only the four intended variant
changes. Existing and new focused reduction tests: 15/15 passed.
