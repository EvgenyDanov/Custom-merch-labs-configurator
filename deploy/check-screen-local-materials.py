#!/usr/bin/env python3
"""Offline localized source-material diagnostic, not a screen-quote engine.

Derives candidate chromatic material axes from visible, locally coherent source
tiles, without a specified palette size. Optionally checks already aligned,
black-on-white designer reference masks and digital convex-hull hypotheses.
Only aggregate JSON is written. No source pixels, masks, or reconstructed art
are emitted. A material family is not a physical print form.
Requires numpy, scipy, Pillow.
"""
import argparse
import itertools
import json
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

MAX_SIDE = 1024
MAX_IMAGE_PIXELS = 64_000_000
MAX_SEEDS = 512
HUE_BAND = 18.0
STRENGTH_BAND = 1.4
WARNINGS = [
    "Chromatic material axes are source-only hypotheses, not confirmed ink or physical form counts.",
    "Weak, small or disconnected accents can be absent from tile modes. This is not permission to remove them.",
    "Neither source opacity nor near-black matte establishes a knockout. No K ink/background decision is made.",
    "Digital hull fit is only a color-space approximation; substrate, ICC, ink opacity, screen density and dot gain are not calibrated.",
]


def lab(rgb):
    """sRGB 0..1 -> CIE Lab D65, independent of printing profiles."""
    rgb = np.asarray(rgb, dtype=np.float64)
    x = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
    v = x @ np.array([[.4124564, .2126729, .0193339],
                      [.3575761, .7151522, .1191920],
                      [.1804375, .0721750, .9503041]])
    v /= [.95047, 1, 1.08883]
    f = np.where(v > (6 / 29) ** 3, np.cbrt(v), v * 841 / 108 + 4 / 29)
    return np.stack((f[..., 1] * 116 - 16, 500 * (f[..., 0] - f[..., 1]),
                     200 * (f[..., 1] - f[..., 2])), axis=-1)


def features(rgb):
    q = lab(rgb)
    light = q[..., 0]
    chroma = np.hypot(q[..., 1], q[..., 2])
    hue = np.degrees(np.arctan2(q[..., 2], q[..., 1])) % 360
    # Exploratory strength normalization: largely invariant across the
    # observed local dark-to-light texture. Not a calibrated pigment law.
    strength = chroma / np.sqrt(np.maximum(1, light))
    return light, chroma, hue, strength


def distance(a, b):
    return np.hypot(np.abs((a[..., 0] - b[..., 0] + 180) % 360 - 180) / HUE_BAND,
                    (a[..., 1] - b[..., 1]) / STRENGTH_BAND)


def weighted_circular(values, weights):
    return np.degrees(np.angle(np.sum(weights * np.exp(1j * np.radians(values))))) % 360


def material_modes(rgba, tile, ref=None, safe=None):
    """Source-only mean-shift over bounded coherent local tile observations.

    Reference masks (if supplied) are associated with the resulting modes
    afterward. They never influence selection or mode count.
    """
    rgb, alpha = rgba[..., :3], rgba[..., 3]
    light, chroma, hue, strength = features(rgb)
    active = (light >= 15) & (light <= 80) & (chroma >= 12) & (alpha > .90)
    h, w = light.shape
    obs, coords, counts, averages, refsum, refcount = [], [], [], [], [], []
    for y in range(0, h - tile + 1, tile):
        for x in range(0, w - tile + 1, tile):
            sl = np.s_[y:y + tile, x:x + tile]
            valid = active[sl]
            if valid.sum() < tile * tile * .26:
                continue
            hv, sv = hue[sl][valid], strength[sl][valid]
            circular = np.exp(1j * np.radians(hv)).mean()
            center = np.degrees(np.angle(circular)) % 360
            near = np.abs((hv - center + 180) % 360 - 180) <= 20
            if abs(circular) < .90 or near.mean() < .78:
                continue
            median = np.median(sv[near])
            mad = np.median(np.abs(sv[near] - median))
            strength_near = np.abs(sv - median) <= 2.2
            support = near & strength_near
            if mad > .95 or strength_near.mean() < .75 or support.mean() < .75:
                continue
            selected = np.zeros((tile, tile), bool)
            selected.flat[np.flatnonzero(valid)[support]] = True
            n = int(selected.sum())
            obs.append([center, median]); coords.append((x // tile, y // tile)); counts.append(n)
            averages.append(rgb[sl][selected].mean(0))
            if ref is not None:
                trusted = selected if safe is None else selected & safe[sl]
                refsum.append(ref[sl][trusted].sum(0))
                refcount.append(int(trusted.sum()))
    if not obs:
        return {"tile": tile, "observed_tiles": 0, "source_chromatic_pixels": int(active.sum()),
                "seed_limit_hit": False, "modes": []}
    a = np.asarray(obs); counts = np.asarray(counts); coords = np.asarray(coords); averages = np.asarray(averages)
    # Use every seed on small cohorts. For large ones, use mass-weighted
    # occupied feature cells. A work bound is not an ink-count cap.
    seeds = a
    seed_limit_hit = False
    if len(seeds) > MAX_SEEDS:
        cells = {}
        for i, v in enumerate(a):
            k = (int(v[0] // 4), int(v[1] // .25))
            cells.setdefault(k, []).append(i)
        groups = sorted(cells.values(), key=lambda ids: (-counts[ids].sum(), ids[0]))
        seed_limit_hit = len(groups) > MAX_SEEDS
        seeds = np.asarray([[weighted_circular(a[ids, 0], counts[ids]),
                             np.average(a[ids, 1], weights=counts[ids])]
                            for ids in groups[:MAX_SEEDS]])
    results = []
    for seed in seeds:
        k = seed.copy()
        for _ in range(16):
            d = distance(a, k)
            weight = counts * np.exp(-2 * d * d) * (d < 2)
            if weight.sum() == 0:
                break
            nxt = np.array([weighted_circular(a[:, 0], weight),
                            np.average(a[:, 1], weights=weight)])
            if distance(nxt, k) < .005:
                k = nxt
                break
            k = nxt
        results.append(k)
    result = np.asarray(results)
    order = np.argsort([-np.sum(counts[distance(a, k) < 1]) for k in result], kind="stable")
    modes = []
    for i in order:
        if not any(distance(result[i], k) < .65 for k in modes):
            modes.append(result[i])
    modes = np.asarray(modes)
    ds = distance(a[:, None, :], modes[None, :, :])
    owner = ds.argmin(-1)
    rows = []
    for j, k in enumerate(modes):
        q = (owner == j) & (ds[:, j] < 1.4)
        if q.sum() < 3:
            continue
        grid = np.zeros((h // tile + 1, w // tile + 1), bool)
        for x, y in coords[q]:
            grid[y, x] = True
        labels, _ = ndi.label(grid, np.ones((3, 3)))
        sizes = np.bincount(labels.ravel())[1:]
        largest = int(sizes.max(initial=0))
        if largest < 3:
            continue
        row = {"hue": float(k[0]), "strength": float(k[1]), "tiles": int(q.sum()),
               "largest_connected_tiles": largest, "source_support_samples": int(counts[q].sum()),
               "mean_source_rgb": np.average(averages[q], axis=0, weights=counts[q]).round(4).tolist()}
        if ref is not None:
            n = int(np.asarray(refcount)[q].sum())
            row["reference_samples"] = n
            row["reference_mean_density"] = ((np.asarray(refsum)[q].sum(0) / n).round(4).tolist() if n else None)
        rows.append(row)
    return {"tile": tile, "observed_tiles": len(obs), "source_chromatic_pixels": int(active.sum()),
            "seed_limit_hit": seed_limit_hit, "modes": rows}


def project_hull(data, vertices):
    """Euclidean closest point in a small convex RGB hull. Digital geometry only."""
    vertices = np.asarray(vertices, dtype=np.float64)
    n = len(vertices)
    best = np.full(len(data), np.inf)
    out = np.zeros_like(data)
    for k in range(1, n + 1):
        for ids in itertools.combinations(range(n), k):
            vs = vertices[list(ids)]
            if k == 1:
                pred = np.broadcast_to(vs[0], data.shape)
                ok = np.ones(len(data), bool)
            else:
                mat = (vs[1:] - vs[0]).T
                if np.linalg.matrix_rank(mat) < k - 1:
                    continue
                coefs = (data - vs[0]) @ np.linalg.pinv(mat).T
                ok = (coefs >= -1e-8).all(-1) & (coefs.sum(-1) <= 1 + 1e-8)
                pred = vs[0] + coefs @ mat.T
            err = ((pred - data) ** 2).sum(-1)
            use = ok & (err < best)
            best[use] = err[use]
            out[use] = pred[use]
    return np.clip(out, 0, 1)


def linear(x):
    return np.where(x <= .04045, x / 12.92, ((x + .055) / 1.055) ** 2.4)


def srgb(x):
    return np.where(x <= .0031308, 12.92 * x, 1.055 * np.maximum(0, x) ** (1 / 2.4) - .055)


def stats(errors):
    if not len(errors):
        return None
    return dict(zip(("mean", "p50", "p95", "p99"),
                    np.round([errors.mean(), *np.quantile(errors, [.5, .95, .99])], 3).tolist()))


def mode_distance(hue, strength, mode):
    return distance(np.stack((hue, strength), axis=-1),
                    np.asarray([mode["hue"], mode["strength"]]))


def select_material(rgba, mode, f, threshold=.90):
    light, chroma, hue, strength = f
    return ((mode_distance(hue, strength, mode) <= threshold) & (light >= 15) & (light <= 80)
            & (chroma >= 12) & (rgba[..., 3] > .95))


def model_cv(rgba, mode, f):
    """Spatial block holdout; source RGB anchors selected only from training pixels."""
    light, chroma, _, _ = f
    rgb = rgba[..., :3]
    mask = select_material(rgba, mode, f)
    n = int(mask.sum())
    if n < 500:
        return {"source_samples": n, "result": "insufficient_support"}
    y, x = np.indices(mask.shape)
    block = max(16, round(max(mask.shape) / 12.8))
    # Nonoverlapping spatial holdout blocks, deterministic bounded sample.
    hold = ((x // block + 3 * (y // block)) % 4)[mask]
    data, c, l = rgb[mask], chroma[mask], light[mask]
    original_n = len(data)
    if original_n > 40_000:
        ids = np.linspace(0, original_n - 1, 40_000).astype(int)
        data, c, l, hold = data[ids], c[ids], l[ids], hold[ids]
    answer = {}
    anchors = []
    for name in ("sRGB", "linear"):
        err1, err2 = [], []
        for t in range(4):
            train, tc, tl, target = data[hold != t], c[hold != t], l[hold != t], data[hold == t]
            if len(train) < 50 or not len(target):
                continue
            # Actual observed strong chroma anchor and darker-tone candidate.
            high = train[tc >= np.quantile(tc, .90)]
            p = high[np.argmin(np.sum((high - np.median(high, axis=0)) ** 2, axis=-1))]
            dark = train[tl <= np.quantile(tl, .25)]
            q = dark[np.argmin(np.sum((dark - np.median(dark, axis=0)) ** 2, axis=-1))]
            verts = np.stack(([0, 0, 0], [1, 1, 1], p, q))
            if name == "sRGB":
                anchors.append([np.round(p * 255).astype(int).tolist(), np.round(q * 255).astype(int).tolist()])
                forward = inverse = lambda z: z
            else:
                forward, inverse = linear, srgb
            a = inverse(project_hull(forward(target), forward(verts[:3])))
            b = inverse(project_hull(forward(target), forward(verts)))
            tlab = lab(target)
            err1.extend(np.linalg.norm(tlab - lab(a), axis=-1))
            err2.extend(np.linalg.norm(tlab - lab(b), axis=-1))
        answer[name] = {"one_material_anchor_DE76": stats(np.asarray(err1)),
                        "two_material_anchors_DE76": stats(np.asarray(err2))}
    return {"source_samples": original_n, "tested_samples": len(data), "holdout_block_px": block,
            "anchor_pairs_by_fold": anchors, "digital_models": answer}


def parse_hex(value):
    if len(value) != 7 or value[0] != "#":
        raise ValueError("candidate must be #RRGGBB")
    return np.asarray(list(bytes.fromhex(value[1:])), dtype=float) / 255


def pair_audit(rgba, modes, f, a_hex, b_hex):
    """Source-only local comparison of two explicitly supplied existing anchors.

    Does not add or remove any ink. The second anchor is tested near/far from
    its spatial material support, never silently applied globally.
    """
    a, b = parse_hex(a_hex), parse_hex(b_hex)
    if not modes:
        return {"anchors": [a_hex, b_hex], "result": "no_material_modes"}
    def own(c):
        l, ch, h, s = features(c[None, None, :])
        v = np.array([h.item(), s.item()])
        ds = [float(distance(v, np.array([m["hue"], m["strength"]]))) for m in modes]
        j = int(np.argmin(ds))
        return j, ds[j], ch.item()
    ja, da, ca = own(a)
    jb, db, cb = own(b)
    if ja == jb or max(da, db) > 2.0 or min(ca, cb) < 12:
        return {"anchors": [a_hex, b_hex], "result": "no_distinct_local_mode_witness"}
    ma, mb = (select_material(rgba, m, f) for m in (modes[ja], modes[jb]))
    dist = ndi.distance_transform_edt(~mb)
    # Radius scales with source proxy size, not actual print millimeters.
    near = max(2, round(max(ma.shape) * 3 / 512)); far = max(near + 1, round(max(ma.shape) * 8 / 512))
    rows = {}
    for key, mask in (("near", ma & (dist <= near)), ("far", ma & (dist >= far))):
        x = rgba[..., :3][mask]
        n = len(x)
        if n < 50:
            rows[key] = {"samples": n, "result": "insufficient_support"}
            continue
        if n > 40_000:
            x = x[np.linspace(0, n - 1, 40_000).astype(int)]
        xl = lab(x)
        verts = np.stack(([0, 0, 0], [1, 1, 1], a, b))
        one = np.linalg.norm(xl - lab(project_hull(x, verts[:3])), axis=-1)
        two = np.linalg.norm(xl - lab(project_hull(x, verts)), axis=-1)
        rows[key] = {"samples": n, "existing_first_anchor_DE76": stats(one),
                     "including_second_existing_anchor_DE76": stats(two)}
    return {"anchors": [a_hex, b_hex], "source_mode_indices": [ja, jb],
            "near_px": near, "far_px": far, "local_comparison": rows}


def load_image(path, mode):
    with Image.open(path) as im:
        if im.width * im.height > MAX_IMAGE_PIXELS:
            raise ValueError("Image exceeds diagnostic pixel bound; provide a local bounded proxy")
        return im.convert(mode)


def run(args):
    im = load_image(args.input, "RGBA")
    size = im.size
    im.thumbnail((args.max_side, args.max_side), Image.Resampling.LANCZOS)
    rgba = np.asarray(im, dtype=np.float64) / 255
    ref = safe = None
    labels = []
    if args.reference:
        rows = json.loads(args.reference.read_text())
        if not isinstance(rows, list) or not 1 <= len(rows) <= 32:
            raise ValueError("reference manifest must contain 1..32 designer reference masks")
        channels = []
        for item in rows:
            if item.get("source") != "designer-reference" or item.get("polarity") != "black-on-white-density":
                raise ValueError("explicit designer-reference source and black-on-white-density polarity required")
            p = args.reference.parent / item["path"]
            plate = load_image(p, "L")
            if plate.size != size:
                raise ValueError("reference masks must already be registered to the source input")
            plate = plate.resize(im.size, Image.Resampling.BILINEAR)
            channels.append(1 - np.asarray(plate, dtype=np.float64) / 255)
            labels.append(str(item["name"])[:120])
        ref = np.stack(channels, axis=-1)
    if args.safe_mask:
        if ref is None:
            raise ValueError("--safe-mask requires --reference")
        mask = load_image(args.safe_mask, "L")
        if mask.size != size:
            raise ValueError("safe mask must align to source input")
        safe = np.asarray(mask.resize(im.size, Image.Resampling.NEAREST)) >= 128
    trials = [material_modes(rgba, t, ref, safe) for t in args.tiles]
    primary = trials[args.tiles.index(args.primary_tile)]
    f = features(rgba[..., :3])
    models = [model_cv(rgba, mode, f) for mode in primary["modes"][:12]] if not args.no_cv else []
    pairs = [pair_audit(rgba, primary["modes"], f, *spec.split(":")) for spec in args.pair]
    l, c, _, _ = f
    black = (l <= 5) & (c <= 3) & (rgba[..., 3] > .95)
    return {"warnings": WARNINGS, "proxy_dimensions": list(im.size),
            "reference_labels": labels, "reference_status": ("caller-supplied aligned designer previews, not registered by this tool" if ref is not None else "none"),
            "opaque_near_black_samples": int(black.sum()), "black_decision": "not_inferred",
            "source_material_trials": trials, "primary_tile": args.primary_tile,
            "material_digital_holdout": models, "holdout_modes_omitted_at_work_bound": max(0, len(primary["modes"]) - 12) if not args.no_cv else 0,
            "explicit_existing_anchor_pairs": pairs, "physical_form_count": None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Local original raster or labeled source proxy")
    parser.add_argument("--out", type=Path, required=True, help="New aggregate JSON report")
    parser.add_argument("--max-side", type=int, default=512, choices=(256, 512, 768, MAX_SIDE))
    parser.add_argument("--tiles", type=int, nargs="+", default=[8, 12, 16, 20])
    parser.add_argument("--primary-tile", type=int, default=12)
    parser.add_argument("--reference", type=Path, help="Optional aligned designer-mask JSON list (name,path,source,polarity)")
    parser.add_argument("--safe-mask", type=Path, help="Optional caller-supplied white trusted alignment region")
    parser.add_argument("--pair", action="append", default=[], metavar="#RRGGBB:#RRGGBB",
                        help="Audit an explicit first existing source anchor, with/without an adjacent second one")
    parser.add_argument("--no-cv", action="store_true", help="Skip digital hull diagnostics")
    args = parser.parse_args()
    if not 1 <= len(args.tiles) <= 6 or any(not 8 <= k <= 32 for k in args.tiles) or len(set(args.tiles)) != len(args.tiles):
        parser.error("Choose 1..6 distinct tile sizes from 8 through 32")
    if args.primary_tile not in args.tiles:
        parser.error("--primary-tile must appear in --tiles")
    if len(args.pair) > 8 or any(len(p.split(":")) != 2 for p in args.pair):
        parser.error("At most eight candidate pairs in #RRGGBB:#RRGGBB form")
    result = run(args)
    with args.out.open("x", encoding="utf-8") as out:
        json.dump(result, out, ensure_ascii=False, indent=2, allow_nan=False)
        out.write("\n")


if __name__ == "__main__":
    main()
