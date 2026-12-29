# Real source geometry regression (7748d2e)

Private opaque customer JPEG, unchanged file SHA
1ac949c415830bff1869a8055dddc5f09a93eb04f896364be3603d727ac6259a.
No source artwork or private path in Git. These are digital source
identities observed and confirmed by the user, not measured physical
pigment calibration. Same original source rendered through canonical
planScreenGroups, actual512 direct diagnostic and actual quote worker
(cap6). Full placements center of 400×400mm piece, 5mm safe margin.

Independent nearest-source sampling counts broad RGB plateau witnesses
(opaque α≥250, max-channel difference ≤12 to each of K, #4d4d4b and
#bab8b6). On full placements K 71.25–71.47%, dark-gray 5.84–5.89%,
light-gray 11.26–11.31%, independent of rotation. These are observable
plateau areas, NOT ink density/coverage/film.

| Placement | Dark fabric | White fabric |
|---|---:|---:|
| 100mm r0 | 4 confirmed | 3 confirmed |
| 200mm r11 | 5 unconfirmed | 4 unconfirmed |
| 300mm r0 | 4 confirmed | 3 confirmed |
| 300mm r27 | 6 unconfirmed | 5 unconfirmed |

Expected full source colors K #000000, dark #4d4d4b, light #bab8b6,
one white underbase on dark. At rotation 11° both substrate cases
produce #000000, #4e4e4c, #b8b8b6, #bfb7b5; at 27° additionally
#101010. ΔE00 #b8b8b6 to light 1.08, #bfb7b5 to light 2.99,
#101010 to K 2.73; dark #4e4e4c to intended dark 0.34.
Rotated cases are safely manual complex, not falsely confirmed.
Unrotated source color/coverage identical at 100mm and 300mm
(K70.13/dark16.67/light13.20%). Rotated dark r11 reported
74.80/10.41/13.07/0.27; dark r27 split K66.59+9.69, dark9.23,
light12.80+0.28. Source-sensitive plateau detector currently has
geometry-dependent candidate duplication rather than artwork mutation.
Coverage estimates are not strictly comparable to plateau fractions.

One physically clipped case dark fabric, 300mm r0, center x35,
margin10; raw horizontal extent −95.08 to165.08, planned extent
10 to165.08. All three broad source plateaus remain visible
(K66.67%, dark8.73%, light10.91%). Worker correctly confirmed4
and returned #000000, #4d4d4a and #b9b8b6 (ΔE00 0/0.63/0.54).
This clip does not establish how a fully removed anchor should behave.

Three controls, full center200mm rotation11°, dark:
* Existing user distressed Soyuz source, confirmed4 (underbase +
  #003521, #9e1003, #9e946f).
* Prior frozen authored translucent wordmark, confirmed3 (underbase +
  #2a7eb9, #d45442). No physical count inferred beyond digital authoring.
* Prior frozen native density-alpha-0, confirmed4 (underbase +
  #1a708f, #c55e31, #f1d5a7).

All 12 actual worker jobs completed (no timeout), actual512 diagnostic
and source file immutable; no photo flags on these cases. No runtime
edits or per-image thresholds.

Private aggregate report SHA
7705ec8e4bcd4e125fc7002a1ff6bca72c9db5c30c6e3ee19110352e76ab2dd0;
private geometry manifest SHA
76db17c7ba99db4a8ee5454e34dc9926f9eb0d3fd1afaff0af412f58dfce52f1.

## Additional independent source-oriented safety controls

Frozen before candidate: 7 primary plus one two-layer distinct-source
supplement; primary manifest SHA
c95e77d40213df756f0bf1547ede62a4df714c8e81e0fa32a332df551d8c553b;
supplement SHA
23365e766dec25503f7ff354a0bf6864a6e1abec665a5db5493127c756a37c2b.
Generated source images reuse original frozen literal-native and gray
plateau fixtures. Strictly no protected artwork or private paths stored
in the committed manifests. These are geometry stress tests not new
price/ink-count ground truth for rendered photographic controls.

7748d2e baseline 8/8 complete, no timeout. Existing independent close
source colors4, neutral close4, thin accent5, and physically clipped
anchor-removal3 retained. Opaque fabric-match black/white/red stays
manual3 with fabric validation. Continuous low-chroma photo-like source
remains manual28 unconfirmed with photo veto. One overlapping two-layer
same-family composition remains manual4 unconfirmed; overlapping distinct
two-layer actual composition confirmed6 with both palette sources and
merged white underbase. Canonical planner produces two members in both
multilayer controls. Source files remain immutable. A source-oriented
single-image fallback must not override actual composition in these
excluded cases; no arbitrary source-only count or forced photo price.

Baseline aggregate report SHA
8fd8d7ada894913ca4fae1cd68719570c63f113032c0426952c18d171ed9c893;
local geometry harness SHA
fb3f3b51435da32b51563200fd79c29647f9440bd842fcaa88433416f812156d.

## Frozen opaque matte-frame correction: independent outcome

The rejected source-oriented palette deduplication prototype is NOT the
tested candidate. The accepted research candidate consists of exactly
these four runtime files:

* shared/screenAnalysis.ts
  7e67603d746dda8276059002ab7b4190a074134dfa26c1067c41f9d8798b3abf
* shared/screenTonalContext.ts
  407d56a585f9855ce0b8cb693da57fdb8bf4e93928cc8285a769e3e39f0380e2
* server/lib/screenWorker.ts
  fdf0cdb500fe373e596bef630525106a48cd13666ffd67622788146ee1fcc11c
* server/lib/screenOpaqueMatteFrame.ts
  d1689822cf951207df7540bde914cddaaa93908257b7834342396da8caedfd44

Isolated checkout derives from 7748d2e; no other runtime changes.
All 20 independent worker calls at cap6 completed, maximum 4112ms.
Full Dragon 8/8 now confirmed, always dark4/white3 with exactly
#000000, #4d4d4b, #bab8b6. Rotation11 coverage K70.04/dark16.77/
light13.19 and r27 K70.00/dark16.88/light13.12 vs r0
70.13/16.67/13.20. No artificial same-hue merging. The actual
rotated physical group bounding boxes and source hashes remain
unchanged. Only four desired rotated results change.

All sixteen other worker rows (4 unrotated Dragon; existing clip,
Soyuz, wordmark, density-alpha0; safety8) exact normalized result
equality: status, count, source keys, complete ink role/coverage
rows, review codes, raw and effective certainty flags and mode.
Same illustrative default screen tariff replay at quantity55,
with actual canonical group dimensions and automatic status gate.
This replay verifies unchanged pricing input and tariff outcome,
not a real customer quote with their configured book. Physically
rotated larger format can legitimately cost more, even though
ink count is unchanged.

Cache crossing: original baseline repeated with each Dragon
placement using the same single upload filename derived from the
source SHA, one persistent worker, distinct geometry plans and
both substrates (rather than distinct temporary filenames). All
twelve baseline replay rows match original worker output exactly.
Candidate tested with same upload reuse; all nine Dragon
placements/substrates, including the physically clipped case,
use identical source upload key with expected independent
geometry outcomes. All source bytes unchanged; all twenty
planned physical bounds match baseline exactly. No observed
reuse contamination.

Raw aggregate report SHA values and normalized comparison SHA:

* Dragon matrix: a574fd90a8dfdb85acdf2eae0e06e80b11e6d0944116a57e89c57af92d090af0,
  55686de7199c4e5e50068ac939dfe7cf63a8afe6b4139e442a30cc88e3fa00ff.
* Safety matrix: 357ef47d36334939d19fc0b6a39b2e586be66377f72af28aba1f3bf3ccd8d427,
  e4c04c97307a8eaf6db7e7ad1089bc72f9c432aad96bc0d11c3f00a86857988d.
* Same-upload baseline SHA:
  9e07cd6429e5b1354200b2a7e446e5cc749239b0e361f3dc668e0e443f2ddeb3.

No private image bytes or local source paths in Git. These results
demonstrate geometry-dependent regression recovery on the present
bounded cases, not universal physical screen separability or a
complete model of all possible background/artifact combinations.
