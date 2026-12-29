# Independent embedded RGB + spot-channel examples (T-Seps)

## Evidence and route semantics

Three publicly offered sample Photoshop files were obtained from the [official T-Seps sample page](https://t-biznetwork.com/t-seps/sample-download-files/) ([Firefighter PSD](https://s3.amazonaws.com/tbizmedia1.t-biznetwork.com/downloads/Firefighter-SIM-SEPS.psd), [Eagle PSD](https://s3.amazonaws.com/tbizmedia1.t-biznetwork.com/downloads/Eagle-SIM-SEPS.psd), [TeamScreen PSD](https://s3.amazonaws.com/tbizmedia1.t-biznetwork.com/downloads/TeamScreen-SIM-SEPS.psd)). The vendor documents original RGB plus completed channels, slight manual adjustments to the separations, and non-CMYK six-color plastisol recipes. The Source RGB is thus identified by the vendor, not reconstructed from spots. They contain RGB composite plus named spot planes in **the same PSD**, unlike separately compressed designer preview images. Native pixel coordinates are identical; no geometric registration is estimated. This establishes digital channel correspondence, not an independently verified unaltered pre-separation source, actual executed press sequence, calibrated pigment color, production film precision or approved price. All extra channels have display kind 2 (spot); no separate source transparency channel exists. Raw source composite RGB is therefore sampled with opaque alpha, not inferred transparent knockout.

| File | Dimensions | Header channels | Named spot planes | ICC |
|---|---:|---:|---:|---|
| Firefighter | 3499×4399 | 13 | 10 | absent |
| Eagle | 3900×4500 | 10 | 7 | absent |
| TeamScreen | 4800×3750 | 13 | 10 | T-Seps Monitor Profile (504 bytes), not converted |

Each is PSD version1, RGB mode3, depth8, RLE composite. Pascal and Unicode channel names, channel IDs and display metadata are retained independently. The stored spot polarity is black=included (density = 1 − stored sample), verified with dedicated Shirt channels which are entirely full density. Shirt channels are substrate simulation references, not extra printed forms. Display color components and opacity describe Photoshop simulation, not physical pigment reflectance or actual printed density. The vendor identifies the channel headers as recommended print sequence, mesh count and Pantone reference; we record them as supplied, not calibrated or approved production settings.

Explicit dark-substrate six-channel candidate routes (zero-based named-spot index, **not** PSD composite index):

- Firefighter: base1 2, Yellow 4, Blue 5, Orange 6, Red 7, Highlight White 8. Base2 index3 is a heavier alternate white for bright colored shirts per the official sample description, not additive. Black index9 says `NOT ON BLACK`; indices0/1 White Shirt/Black Shirt are references.
- Eagle: Black Shirt index0 excluded; Underbase1, Yellow2, Pink3, Blue4, Orange5, Highlight White6.
- TeamScreen: Shirt refs0/1 excluded; base1 2, Yellow4, Gray5, Blue6, Red7, Highlight White8. Alternative heavier base index3 has duplicate display name; index9 Black is separately named and the vendor specifies it for light shirts only. The six-form dark diagnostic selects the base and omits black.

The named planes include distinct underbase and highlight white functions in this simulated-process example. This does not override Custom Merch's default rule of combining visible white with base when appropriate, or establish that a separate highlight screen is universally necessary. In Firefighter/TeamScreen the documented six-color light route omits underbase and includes Black, with the same four color planes and highlight. Selection follows the reference recipe descriptions; actual executed press conditions and applicability to a new artwork remain unconfirmed. The vendor identifies TeamScreen as a vector-origin design with gradients. These samples cover both tonal/hybrid and spot-like design; don't collapse their role semantics into flat color quantization.

## Results (768-long-side native center-point samples)

| Work/route | Active points | Selected digital planes | All >10% overlap | Nonwhite >10% overlap | Exclusive-model minimum MAE8 |
|---|---:|---:|---:|---:|---:|
| Firefighter dark base1 | 310032 | 6 | .717 | .322 | 24.020 |
| Firefighter bright-color base2 | 324317 | 6 | .807 | .308 | 26.598 |
| Firefighter light | 342475 | 6 | .487 | .470 | 8.910 |
| Eagle dark base1 | 164581 | 6 | .788 | .281 | 28.364 |
| TeamScreen dark base1 | 171998 | 6 | .894 | .0003 | 31.463 |
| TeamScreen bright-color base2 | 172490 | 6 | .892 | .0003 | 31.467 |
| TeamScreen light | 248669 | 6 | .013 | .013 | .468 |

The official description notes calibration bars, registration targets, and film labels added to the separated channels. Visually inspected bounded source/union previews and source contrast row extents establish top/bottom artwork rectangles (normalized [x0,y0,x1,y1]): Firefighter [0,.045,1,.95], Eagle [0,.10,1,.92], TeamScreen [0,.055,1,.96]. They exclude technical marks without removing any visible source artwork. The source ROI is a rectangular analysis region, not a per-pixel knockout. Before crop, TeamScreen showed .011 nonwhite overlap; after excluding film marks this is only .0003. Overlap fraction is measured among selected-plate union pixels within the explicit ROI with max density >.05; nonwhite excludes underbase and highlight. This scope depends on the reference, not a source-only eligibility classifier. TeamScreen's near-exclusive nonwhite forms are distinct from Firefighter/Eagle's substantially overlapping chromatic planes. Its very high all-form overlap primarily reflects white base/white artwork, demonstrating why an exclusive model must not be required for every production route. Firefighter blue is a genuinely separate named channel despite average digital density .020 in its dark first-base route; simple total-area pruning is not generally justified. The selected dark route first-base underbase versus alternative mean absolute density differences (full canvas) are 57.09/255 Firefighter and 3.19/255 TeamScreen. Smaller-plane density containment 99.32%,100%; full-canvas pixels differing 47.62%,2.78%; correlation .697,.982. Within the artwork rectangles the mean absolute density differences become 63.07/255 and 3.49/255. Alternatives are not independent hue plates to count together.

## Reproducible extraction

Use the generic `check-screen-embedded-psd.py` script. The manifest is a JSON list of explicit maps for each known in-file RGB+spot PSD. Source paths are relative to the manifest. Each route is explicitly selected by index (can support duplicate names) and includes a human explanation; no automatic role or physical ink count inference. Example schematic:

```json
[{"id":"example","path":"example.psd","substrateIndices":[0],"artworkRegion":[0,0.05,1,0.95],"routes":[{"id":"dark-example","substrate":"black","selectionEvidence":"named reference planes, known selection hypothesis","selected":[{"index":1,"role":"underbase-white"},{"index":2,"role":"chromatic-ink"}]}]}]
```

```sh
python check-screen-embedded-psd.py /private/manifest.json --out /tmp/embedded-aggregate.json --side 768
# Optional: private source/plate sample cache for other diagnostics. Never commit it.
python check-screen-embedded-psd.py /private/manifest.json --out /tmp/embedded-aggregate.json --private-samples-dir /tmp/embedded-samples
python test-screen-embedded-psd.py
```

The input parser validates PSD header, resource lengths, named spot metadata, all extras explicitly display-kind2, RLE row sizes, sample dimensions, offsets and candidate selections. It rejects missing substrate polarity evidence or selected shirt-reference channels. Source/mask points are sampled exactly from the common composite plane grid, with 8/16-bit raw and bounded PackBits RLE support, no Photoshop or plugin execution. The aggregate JSON has file SHA-256, metadata, explicit selected indices and scalar density/support/correlation/coincidence measures; it contains no source or plate images. Optional NPZ includes `rgb`, opaque `alpha`, `masks` all named spot densities (including excluded references and alternatives), `names`, `active`, `selected_indices`, `selected_roles`, `selected_route` for the first explicit route, plus `source_roi`/`artwork_region` boolean explicit rectangle aliases independent of reference mask; another route must recompute its own union within that ROI. Use selected indices rather than counting NPZ channels. Private native-source RGB PNG exports, if made for integration tests, are unprofiled source-composite diagnostics only.

Four synthetic tests pass: PackBits decoding and rejection, byte-exact common-grid 8/16-bit raw/RLE sampling, route/substrate exclusions and overlap, unsupported extra-channel metadata/truncation rejection. All three public files parsed successfully. HotRod/StarWars from the other Magic Buttons public examples are plain 3-channel RGB with no named spot metadata; without independent paired plates they cannot serve as reference separations.

No vendor plugin code is copied or executed; no raw artwork, private sample arrays or original PSD files belong in Git.

Native-grid sensitivity: repeated extraction at 256/512/768/1024 points on the long side (`SCREEN-TSEPS-EMBEDDED-SCALE-STABILITY.json`). Dark base1 all/nonwhite overlap ranges: Firefighter .7157–.7169/.3219–.3227; Eagle .7874–.7890/.2805–.2832; TeamScreen .8920–.8945/.0002–.0006. Exclusive-density lower bound remains 24.01–24.05, 28.36–28.48 and 31.42–31.46/255 respectively. The simulated-process versus near-exclusive nonwhite distinction is stable under native point sampling; this is not an independent-job holdout or proof of a physical recipe.
