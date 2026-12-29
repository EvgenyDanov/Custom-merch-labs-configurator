# TOKETA external public behavior (diagnostic)

Official public [color separation page](https://toketamanufactory.ru/cvetodelenie/), observed live through its public UI. No source code, hidden resources, user artwork, accounts or manager submissions accessed. Its documentation advocates separate inks for sizable stable flat regions and halftones for transitions, previews individual films, and adjusts count for the garment; it describes the result as preliminary and manager-reviewed.

## Controlled observed results

Each synthetic PNG was 240×120 px with transparent outside and identical 220×100 px fully opaque rectangle. In the first, the left/right halves are exact neutral RGB (96,96,96) and (190,190,190), each 50% of visible area. The second uses a horizontally continuous, rounded per-column neutral ramp from 96 to 190, with the same geometry and alpha. Entered via its public clipboard image input in Auto mode.

| Observation | White garment | Black garment |
|---|---|---|
| Two distinct flat grays | 2 solid Pantone films (Cool Gray 4 C, Cool Gray 10 C) | Same 2 solid color films + white underbase = 3 films |
| Continuous neutral ramp | 1 black halftone film | 1 white halftone film; no separate underbase |
| Built-in warm gradient example | 4 Pantone films: 3 halftones, 1 black solid | 3 Pantone halftones + white base, 4 total; black garment replaces black film |

TOKETA exposes before/after preview, film toggles, area shares, background print switch, manual count adjustment, fabric color, and automatic/Pantone/CMYK choice. The listed printing settings (50 lpi, 30°, elliptical dot; up to 7 films including base) are specific to their press and not adopted here. Their photo CMYK route conflicts with our existing constraints, and no implication of a calibrated physical recipe or exact unique plate count follows from this public software. The actual implementation thresholds are unknown; a general-purpose single-ink grayscale rule would contradict the independently studied professional multi-gray tonal examples.

## Transferable invariant

Do not turn two large independent neutral plateaus into a single raster family merely because both have low chroma or are representable as differing densities of black/white. Establish separate stable source plateaus and boundary evidence before generic neutral consolidation; allow one-ink tonal candidates only when strong source evidence supports continuous tone/alpha (and the relevant product rules permit). Different ink/underbase accounting is a separate step. Avoid program-specific thresholds and pricing rules; validate independently on frozen controls and native technician evidence. No runtime change is made by this note.
