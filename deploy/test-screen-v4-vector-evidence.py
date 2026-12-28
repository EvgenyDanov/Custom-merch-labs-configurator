#!/usr/bin/env python3
"""Independent synthetic static SVG diagnostics; no private art fixtures."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

script=Path(__file__).with_name("check-screen-v4-vector-evidence.py")
spec=importlib.util.spec_from_file_location("vector_evidence",script)
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

ROOT='<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">'

class TestStaticSVG(unittest.TestCase):
    def eval(self,body,header=ROOT,prefix=""):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"candidate.svg";p.write_text(prefix+header+body+"</svg>",encoding="utf-8")
            return mod.evaluate_svg(p)

    def test_inheritance_transform_visibility_and_backdrop_conditional(self):
        r=self.eval("""
          <rect width="100" height="100" fill="#222222"/>
          <g fill="#185ea4" stroke="#eeeeee" stroke-width="1" transform="translate(5 5)">
           <rect x="10" y="10" width="20" height="20"/>
           <circle cx="40" cy="40" r="10" fill="#a41834"/>
          </g>
          <rect width="100" height="100" display="none" fill="#f1f1f1"/>
          <rect x="70" y="10" width="10" height="10" fill="#ff00ff"/>
          <rect x="70" y="10" width="10" height="10" fill="#185ea4"/>
          <rect width="10" height="10" x="200" y="200" fill="#33cc11"/>
        """)
        self.assertTrue(r["simple_opaque_path_candidate"],r["exclusions"])
        self.assertEqual(set(r["hypothesis_including_all_visible_paints"]),{"#222222","#185ea4","#eeeeee","#a41834"})
        self.assertEqual(set(r["hypothesis_if_backdrop_excluded"]),{"#185ea4","#eeeeee","#a41834"})
        self.assertEqual(set(r["unresolved_declared_paints"]),{"#ff00ff","#33cc11"})
        self.assertFalse(r["complete_visibility_witness"])
        self.assertNotIn("#f1f1f1",{p["source_rgb"] for p in r["authored_paints"]})
        self.assertTrue(all(x["alphaMismatch"]==0 for x in r["render_stats"]))
        self.assertTrue(all(x["unknownRawExact3x3"]==0 for x in r["render_stats"]))

    def test_black_reused_in_art_is_not_excluded_with_matte(self):
        r=self.eval("""
         <rect width="100" height="100" fill="#000000"/>
         <rect x="20" y="20" width="60" height="60" fill="#ffffff"/>
         <path d="M25 25 L75 25 75 75 25 75 Z" fill="none" stroke="#000000" stroke-width=".25"/>
        """)
        self.assertTrue(r["simple_opaque_path_candidate"],r["exclusions"])
        self.assertEqual(set(r["hypothesis_if_backdrop_excluded"]),{"#000000","#ffffff"})
        self.assertEqual(r["first_page_rectangle_hypothesis"]["exclusive_authored_paints"],[])

    def test_strict_exclusions_never_render(self):
        bodies=[
            '<defs><linearGradient id="g"/></defs><rect width="100" height="100" fill="url(#g)"/>',
            '<mask id="m"/><rect width="100" height="100" mask="url(#m)"/>',
            '<clipPath id="m"/><rect width="100" height="100" clip-path="url(#m)"/>',
            '<image href="https://example.invalid/x.png"/>',
            '<text x="5" y="8">text</text>',
            '<rect style="fill:red" width="100" height="100"/>',
            '<style>rect{fill:red}</style><rect width="100" height="100"/>',
            '<use href="#unknown"/>',
            '<g opacity=".5"><rect width="100" height="100"/></g>',
            '<rect width="100" height="100" fill="rgba(1,2,3,1)"/>',
            '<rect transform="matrix(1,0)" width="100" height="100"/>',
            '<path d="M0 0 C 4 4 5 5" />',
            '<foreignObject/>',
            '<rect width="100%" height="100"/>',
        ]
        for body in bodies:
            with self.subTest(body=body):
                r=self.eval(body);self.assertFalse(r["simple_opaque_path_candidate"]);self.assertTrue(r["exclusions"]);self.assertNotIn("render_stats",r)

    def test_dtd_entities_external_pi_fail_before_xml_render(self):
        for prefix in ('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>','<?xml-stylesheet href="https://example.invalid/style.css" type="text/css"?>','<?other instruction?>'):
            with self.subTest(prefix=prefix):
                self.assertFalse(self.eval('<rect width="100" height="100"/>',prefix=prefix)["simple_opaque_path_candidate"])

    def test_visibility_zero_and_inherited_strokes(self):
        r=self.eval("""
           <g fill="#ffee00" stroke="#335577" stroke-width="2">
             <rect x="10" y="10" width="20" height="20" fill-opacity="0"/>
             <line x1="20" y1="50" x2="90" y2="50"/>
             <g opacity="0"><rect width="100" height="100" fill="#ff0000"/></g>
           </g>
           <g visibility="hidden"><rect width="100" height="100" fill="#00ff00"/>
            <rect x="60" y="70" width="10" height="10" fill="#ff7700" visibility="visible"/>
           </g>
        """)
        self.assertTrue(r["simple_opaque_path_candidate"],r["exclusions"])
        self.assertEqual(set(r["hypothesis_including_all_visible_paints"]),{"#335577","#ff7700"})

if __name__=="__main__":unittest.main()
