#!/usr/bin/env python3
"""Independent synthetic contracts; no customer artwork or private file paths."""
import argparse
import importlib.util
import tempfile
import unittest
from pathlib import Path
import numpy as np
from PIL import Image

spec = importlib.util.spec_from_file_location("local_materials", Path(__file__).with_name("check-screen-local-materials.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class LocalMaterialsTests(unittest.TestCase):
    def textured_zones(self):
        h, w = 240, 320
        yy, xx = np.indices((h, w))
        rgba = np.zeros((h, w, 4), dtype=float)
        colors = np.array([[190, 118, 86], [222, 54, 25], [35, 101, 46], [218, 174, 56]]) / 255
        noise = .78 + .20 * np.sin(xx * .052) * np.sin(yy * .085) + .035 * np.sin(xx * 11 + yy * 13)
        for k, (x0, y0) in enumerate(((12, 12), (168, 12), (12, 132), (168, 132))):
            mask = (xx >= x0) & (xx < x0 + 140) & (yy >= y0) & (yy < y0 + 96)
            rgba[mask, :3] = colors[k] * noise[mask, None]
            rgba[mask, 3] = 1
        return rgba

    def test_source_only_modes_not_forced_count(self):
        rgba = self.textured_zones()
        for tile in (8, 12, 16):
            rows = m.material_modes(rgba, tile)["modes"]
            self.assertEqual(len(rows), 4, rows)
            self.assertTrue(all(r["largest_connected_tiles"] >= 3 for r in rows))
            warm = [r for r in rows if 25 < r["hue"] < 65]
            self.assertEqual(len(warm), 2)
            self.assertGreater(abs(warm[0]["strength"] - warm[1]["strength"]), 3)

    def test_reference_masks_never_select_modes(self):
        rgba = self.textured_zones()
        a = m.material_modes(rgba, 12)
        # Contradict the image deliberately: constant density on both
        # channels. Source material evidence must remain identical.
        ref = np.ones((*rgba.shape[:2], 2)) * .2
        safe = np.indices(rgba.shape[:2])[1] < rgba.shape[1] // 2
        b = m.material_modes(rgba, 12, ref, safe)
        for row in b["modes"]:
            if row["reference_samples"]:
                self.assertEqual(row["reference_mean_density"], [.2, .2])
            row.pop("reference_samples"); row.pop("reference_mean_density")
        self.assertEqual(a, b)

    def test_hull_projection_and_bounded_fit(self):
        vertices = np.array([[0, 0, 0], [1, 1, 1], [.8, .2, .1]])
        source = np.stack((.6 * vertices[2] + .3 * vertices[1], [.2, .8, .2]))
        projected = m.project_hull(source, vertices)
        self.assertTrue(np.allclose(projected[0], source[0], atol=1e-8))
        self.assertGreater(np.linalg.norm(projected[1] - source[1]), .1)
        rgba = self.textured_zones()
        mode = m.material_modes(rgba, 12)["modes"][0]
        r = m.model_cv(rgba, mode, m.features(rgba[..., :3]))
        self.assertGreater(r["source_samples"], 500)
        for name in ("sRGB", "linear"):
            # Extra vertices cannot worsen RGB-geometric fit; Lab error
            # is a separate observation and is deliberately not assumed monotonic.
            self.assertIsNotNone(r["digital_models"][name]["one_material_anchor_DE76"])
            self.assertIsNotNone(r["digital_models"][name]["two_material_anchors_DE76"])

    def test_near_swatches_and_opaque_black_not_decided_by_modes(self):
        h, w = 180, 240
        rgba = np.ones((h, w, 4), float)
        rgba[:, :w // 2, :3] = np.array([105, 64, 160]) / 255
        rgba[:, w // 2:, :3] = np.array([110, 62, 160]) / 255
        # These deliberately different exact authored RGB swatches can
        # share a local axis. A mode count cannot authorize a merge.
        modes = m.material_modes(rgba, 12)["modes"]
        self.assertEqual(len(modes), 1)
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "source.png"
            rgba[50:110, 90:150, :3] = 0  # intentional opaque black figure
            Image.fromarray(np.uint8(rgba * 255)).save(p)
            a = argparse.Namespace(input=p, max_side=512, reference=None, safe_mask=None,
                                   tiles=[12], primary_tile=12, no_cv=True, pair=[])
            result = m.run(a)
            self.assertIsNone(result["physical_form_count"])
            self.assertEqual(result["black_decision"], "not_inferred")
            self.assertGreater(result["opaque_near_black_samples"], 1000)
            self.assertNotIn(str(p), str(result))

    def test_pair_requires_distinct_material_witness(self):
        rgba = self.textured_zones()
        modes = m.material_modes(rgba, 12)["modes"]
        # Adjacent warm candidate values with a shared mode cannot trigger
        # an automatic color reduction; report only lack of distinct mode.
        r = m.pair_audit(rgba, modes, m.features(rgba[..., :3]), "#de3619", "#dd331a")
        self.assertEqual(r["result"], "no_distinct_local_mode_witness")


if __name__ == "__main__":
    unittest.main()
