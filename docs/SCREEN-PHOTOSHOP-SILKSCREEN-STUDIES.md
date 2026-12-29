# Independent professional PhotoshopSilkScreen separation studies

## Provenance and access

Joel Mariano's [official PhotoshopSilkScreen test files](https://photoshopsilkscreen.com/files) are publicly offered for examining and testing the production studies. They are copyrighted demonstration artworks, not a license to redistribute the raw files or use them commercially. Only locally authorized diagnostic samples and aggregate metrics were used. No proprietary plugin or action code was downloaded or executed.

- [Butterfly package](https://drive.google.com/file/d/1yGiQamzZHF63EgcDtiN_8u49C3z_jq0E/view): original RGB PNG and layered PSD. The author describes a five-screen construction in which yellow over light blue generates green.
- [Bob Marley folder](https://drive.google.com/drive/folders/13KtOQ8U_EBZjr-hoTBO7udG43hB6zZcI): original JPEG, six-channel technical image, layered PSD. The author presents optional white underbase and distinct highlight white; suitable sufficiently opaque inks may allow omission of the base. This does not certify the use of no-base recipes for uncalibrated inks.
- [Beatles folder](https://drive.google.com/drive/folders/1NuC_4tfVsYXXtSfafrKx6OpoPq0uoDU1): layered PSD, EPS, and PNG technical sheet. Its documented independent light gray, dark gray, black, and white highlight roles are intended for light or off-white textiles, with no underbase.

All three actual PSD and available supplied original/reference image files were accessible without authentication. Downloads were bounded to the official files only. The source and named actual spot planes can be sampled at **identical native PSD canvas coordinates**, including independent RGB source-layer alpha rather than relying on a flattened composite with film labels or shirt-color visualization.

| Work | PSD canvas | Original source layer selected | Source ICC | Named actual recipe |
|---|---|---|---|---|
| Butterfly | 6614×6614 | index 0 `Base IA`, hidden base image before subsequent upscales/edits | absent | 5: W0, light blue, yellow, black, highlight white |
| Bob Marley | 8542×11492 | index 1 `Bob Marley`, working artwork rectangle [top431,left354,bottom11061,right8188] | Adobe RGB (1998) | 6: W0, yellow, red, green, light brown, highlight white; optional no-base 5 |
| Beatles | 7189×11046 | index 0 `Orig`, full native art layer separate from marker layer | Adobe RGB (1998) | 4: light gray, dark gray, black, white highlights |

All selected source layers have Normal blend and opacity 255; their raw RGB and alpha were read without Photoshop execution. Adobe RGB is also converted to a **separate** bounded sRGB image proxy for sensitivity diagnostics; source ICC is not a pigment/press profile. Store raw source RGB separately. No color calibration or exact printed pigment values are implied. Each PSD has separately named non-artwork spot references: Butterfly unnumbered `Spot Color 1` is fully dense; Bob Marley `Black` is fully dense and unnamed auxiliary `White base` is separate from numbered base; Beatles `Off White` is fully dense. Fully dense reference planes establish black-included mask polarity. Their role as excluded substrate/auxiliary display planes is supported by the explicit numbered print sequence, not a heuristic count. Bob unnumbered auxiliary base and numbered W0 have 99.93% smaller-density containment; they must not both be counted as numbered base forms.

The paired original PNG Butterfly (1254×1254, unprofiled) is proportionally aligned to the native layer: original foreground vs selected-plate union IoU .98787, zero shift best within tested ±4 preview pixels. The exact native Base IA working layer differs from resized supplied source by mean 2.11/255 overall and 4.16/255 in active area. By contrast, the embedded composite differs from the native source layer by 40.69/255 in artwork ROI because of edits and recolored backdrop. Prefer the actual native source layer, not reconstructed print composite. Bob supplied JPEG (1795×2551, sRGB IEC61966-2.1) was approximately aligned by bounded scale/shift (source/working composite held-out gradient cosine .851); the exact named working artwork layer is used for paired native analysis. The separate JPEG may differ because of prepress adjustments; it is not an exact native source field. Beatles PNG is a technical sheet rather than bare original; named `Orig` RGB layer provides the exact working source.

Explicit source artwork ROI removes added plate labels and alignment marks (not a per-pixel color knockout). Butterfly y .05–.94; Beatles y .035–.965 (whole width); Bob exact working layer rectangle. Each evaluated selected plate point has source-layer alpha ≥.95. Beatles and Bob source-layer RGB equals the merged RGB composite inside their ROI, confirming separate calibration mark layers do not alter working artwork sampled there. The reference-union `active` scope is independent of the source ROI and not a classifier for new customer files.

## Actual digital channel evidence

| Study / recipe | Active native sample points (768-long-side) | Selected numbered planes | All >10% overlap | Nonwhite >10% overlap | Exclusive-model minimum MAE8 |
|---|---:|---:|---:|---:|---:|
| Beatles | 277953 | 4 | .8159 | .7246 | 33.590 |
| Bob Marley with base | 107118 | 6 | .8343 | .0367 | 34.903 |
| Bob Marley optional no-base | 107107 | 5 | .0793 | .0367 | 1.753 |
| Butterfly | 271674 | 5 | .7392 | .1095 | 43.814 |

Overlap fractions refer to actual independent PSD density above .10 in the chosen route's union above .05, within explicit source ROI. Nonwhite excludes base/highlight. The numbers distinguish tonal layers, white role choices, and constructive color overlap, rather than assuming all jobs need the same color quantization model. Actual printed count and press behavior remain conditional on the particular ink, garment and recipe.

**Butterfly constructive mixture:** an independently defined original green source band (encoded hue70–160°, chroma>.12, max component>.2) contains 17,629 sampled native source-layer points within the selected reference, of which **98.34%** have both light blue and yellow actual plate densities above .10. In the separately supplied original PNG proxy, 17,662 green points show 97.84% concurrence. Across the selected artwork 8.64% of points have both blue and yellow, smaller-density containment .598. This matches the author's explicit layering explanation. An observed independent green RGB region is therefore not necessarily an independent green print ink. This is diagnostic evidence, not proof that arbitrary green artwork may safely omit green.

**Beatles neutral-tone gate challenge:** the actual working source has a cool gray tint (native encoded median chroma8/p90 15 of255), so only ~51.4% of opaque ROI points have chroma ≤8; sRGB profile conversion is separately available. An overly tight neutral-fraction test can miss an actual monochrome recipe; arbitrary source tint must not instead be universally accepted as neutral. The official recipe also separates highlight white on light fabric, without white base. Its independently overlapping gray masks provide a new tonal holdout beyond earlier public datasets.

**Bob Marley route choice:** base and highlight are different optional roles, with a mostly exclusive colored artwork underneath; omitting base dramatically lowers all-channel overlap but does not change the four underlying color roles. The light-brown ink represents facial tones, not merely yellow-orange pixels. Conditional no-base high-opacity ink advice from this demonstration must not override Custom Merch's production assumptions without measured inks.

## Other independent public sources screened

[Separo sample gallery](https://separo.io/samples) offers three directly downloadable PSD separations: [People](https://assets.separo.io/static/people-sep.psd), [Glasses](https://assets.separo.io/static/girl-with-glasses-sep.psd), [Joy](https://assets.separo.io/static/joy-sep.psd). All downloads were accessible; header/metadata inspection established **multichannel mode7**, no embedded RGB, 12/9/8 named spot channels respectively, no ICC. Gallery original images are 1280×864 JPEG visual references, with framing/aspect mismatches for the portrait or emoji. They are not verified pixel-aligned native original/mask pairs. Do not silently use a rendered print gallery photo as source, and do not count them as exact training pairs. The provider reports a calibrated automated pipeline; these are additional output examples, not human technician ground truth.

[QuikSeps official samples](https://www.quikseps.com/samples.php) advertises raw automated examples across simulated process, grayscale and spot workflows; individual data pairs were not verified in this bounded pass. Neither proprietary tools nor paid binaries were pursued. PhotoshopSilkScreen also offers a Golden Empress six-screen demonstration without white base; its folder lists original/PSD/halftone packages, but not included in the three-work aggregate here.

## Reproducible tooling and confidentiality

`check-screen-psd-layer-source.py` generically reads explicitly identified layer records, raw/RLE RGB plus alpha channels at the same native canvas points as `check-screen-embedded-psd.py`. It bounds PSD dimensions, metadata, channel table/row reads, layer count and allocations; it preserves layer placement and opacity metadata and refuses unsupported compression. It does not interpret Photoshop blend filters or synthesize missing artwork. Layer source is explicitly selected by index, not guessed by filename. The optional private NPZ contains raw layer `rgb`, `alpha`, `masks`, `names`, `embedded_rgb` and separate profile-converted `rgb_srgb` when available. It must not be committed.

```sh
# In a private cache, name the official local PSDs beatles-seps.psd, bob-seps.psd, butterfly-seps.psd.
python deploy/check-screen-psd-layer-source.py /private/beatles-seps.psd --layer 0 --out /private/beatles-layer-metadata.json --private-samples /private/beatles-layer-probe.npz
python deploy/check-screen-psd-layer-source.py /private/bob-seps.psd --layer 1 --out /private/bob-layer-metadata.json --private-samples /private/bob-layer-probe.npz
python deploy/check-screen-psd-layer-source.py /private/butterfly-seps.psd --layer 0 --out /private/butterfly-layer-metadata.json --private-samples /private/butterfly-layer-probe.npz
python deploy/check-screen-layered-public-studies.py --samples-dir /private --helper deploy/check-screen-embedded-psd.py --out /tmp/aggregate.json
python deploy/test-screen-psd-layer-source.py
```

To reproduce the separate supplied original PNG comparison, include `butterfly-original.png` from the official package in the private cache. The optional Bob supplied JPEG geometry analysis is recorded separately as an approximate cross-check, not needed to reproduce exact native source role statistics. Aggregate result `SCREEN-PHOTOSHOP-SILKSCREEN-AGGREGATE.json` stores no source or plate images. Native RGB/alpha layer extraction tests (two tests covering multiple 8/16-bit raw/RLE combinations, layer offset and truncation checks) pass. No runtime, production plate, pricing or physical ink certification is changed.
