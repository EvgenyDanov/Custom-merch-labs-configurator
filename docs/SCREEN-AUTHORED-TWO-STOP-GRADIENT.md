# Explicit opaque two-stop gradients: original-source evidence

A source-declared two-color gradient is not a set of independently declared
intermediate fills. The earlier **single**-ink opacity-gradient route remains
unchanged. This independent, opt-in proof accepts the narrowly bounded case of
an authored SVG with exactly two distinct opaque literal RGB stops per used
gradient, at offsets 0 and 1. SVG's default sRGB interpolation is required
([SVG2 §13.9](https://www.w3.org/TR/SVG2/painting#ColorInterpolationProperty));
an explicit CSS/other color-interpolation override is not supported. Existing
bounded coordinate syntax, gradient shape types, geometry, and resource checks
are reused; no linked definitions, transforms, CSS, arbitrary gradient strokes,
third stop (even an RGB-collinear one), fractional/hidden paint state, or
arbitrary wrapper/nesting is accepted.

For each declared distinct RGB key (including other solid source fills/strokes)
we recolor **only** that key's individual literal stops/fills white, all other
keys black, without changing geometry or alpha. Shared exact RGB keys across
different gradients or solid shapes count once. A distinct literal solid
midpoint remains its own key even if exactly on the color chord.

The worker enables the new strict route only after the old authored parser
declines before rendering and the bounded source contains gradient syntax.
Native source hash, dimensions, full safe placement, and exact byte parity of
the original/canonical native rendering and actual 512/1024 production proxies
are all required. The exact existing own-transparent-trim envelope is the only
permitted nesting case: its complete original alpha bbox and exact native crop
bytes must replay independently. Existing native/512 premultiplied RGBA mask
reconstruction errors and strong visibility witnesses apply to **every**
declared key; no covered, weak or unresolved key may be dropped. The high-1024
pass is canonical renderer parity, not a second high-resolution mask replay.
The existing 5-million-render-pixel ceiling is unchanged; inability to fit the
proof in this budget is a rejection, not permission to simplify. The actual
source and placement rendering are never replaced by the recolored masks.

On success the existing source-proof finalizer provides written preliminary
pricing with the exact source palette and existing white-underbase sharing,
technology, tariff and equipment-cap rules. If the prior result already had
exactly that confirmed palette and physical row count, it is retained. A
corrected result is labeled tonal (intermediate shades are a halftone blend).
No ink-book matching or color-distance rule is changed, and actual press
densities/overprint are not claimed to be physically calibrated. No new
production separation films are emitted. This author-structure proof does not
apply to flattened PNG/JPEG or prove the hidden physical recipe of arbitrary
raster tonal corridors.

Independent synthetic controls live in
`server/test/screenOpaqueTwoStopGradient.test.ts`; the previous opacity-gradient
parser rejection tests still reject distinct RGB stops in their own route.
The former generic unsupported worker fixture now has a genuinely unsupported
third stop instead of an explicitly supported two-stop source.

Focused checks: 10/10 passed (39.56 s, sequential). Includes exact source
and actual 512/1024 proxy identity, native/512 witnesses, eligible true own
crop replay and forged crop rejection; actual upload and 12 paired quote
contexts (three unrelated sources, two cap settings, both substrates), plus
a flattened PNG negative control. TypeScript check passed. The previous
single-ink author-proof and generic unsupported worker tests also passed.
Independent blind real/procedural evaluation and broad suite remain part
of parent integration validation.
