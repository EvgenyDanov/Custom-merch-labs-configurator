# Neutral gray plateau source-rotation diagnostic

The recurrent-plateau helper is an indicator of a distinct **digital gray
material**, not proof of a separate physical printing pigment. This study
checks robustness to source fit and rotation without inspecting masks or
fitting the user reference count. No production changes are made here.

Method: rotate the native RGBA source by 0°, 11°, 27°, 45° using bicubic
interpolation and an expanded transparent exterior. Fit to maximum sides
256, 512 and 768 using Lanczos. Decode the prepared image to RGBA and invoke
the existing `findGrayPlateaus` helper without family restriction. The
existing neutral family, texture and current-anchor eligibility gates are
not simulated. This diagnostic is independent of fabric; actual clipped
worker group geometry, alpha masks and prices must be checked separately.
The 1280×1476 source exceeds the helper's runtime sample bound and was not
passed directly; separate exploratory native measurements found the same
light plateau at gray 184 and dark cluster around 77.

| Probe | Positive / total |
|---|---:|
| User Dragon | 9/12 |
| Mozart | 1/12 |
| Scotch, Face, Panther, Propeller, Terminator, Beatles | 0/72 |
| repeated Face, Panther, Beatles | 0/36 |
| synthetic clipped ramp, authored alpha ramp, binary halftone | 0/36 |

Dragon's light gray tone 184 remained stable in **all 8** rotated 512/768
probes, RGB within 186/183–184/182. Significant flat-core components at
512: 23, 17, 13, 16; at 768: 23, 21, 16, 18. At 45°/512 514 qualifying
core pixels remain and peak prominence is 98.73. The 256px unrotated sample
passes; all three rotated 256px samples lose sufficiently wide flat cores
(0 components meeting the four-pixel minimum). This is information loss,
not an appropriate reason to weaken the source evidence threshold. At
256 rotated, thin swatches collapse to mixed edge pixels; the local
radius is already one pixel. Prefer registered, sufficiently resolved
source samples over promoting low-resolution peaks.

Mozart reaches a source-only peak 197 in the unrotated 768 sample; existing
worker role logic already handles the material. No reference photos or
repeat mosaics trigger a new plateau. Discrete visually flat material can
still be authored as multiple coverage levels of one pigment; that history
is not identifiable from raster values alone.

Reproduce with a local JSON manifest mapping short identifiers to
authorized source file paths. The script generates temporary image
probes, then removes them. No raw image data or paths enter the aggregate.

```bash
python deploy/check-screen-gray-plateau-rotation.py local-sources.json \
  --repeat Face Panther Beatles > /tmp/rotation-results.json
```

Aggregate: `SCREEN-GRAY-PLATEAU-ROTATION-AGGREGATE.json` (168 source-only
probes). Not a worker geometry result or an empirical ink calibration.
