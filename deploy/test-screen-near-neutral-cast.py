import importlib.util,unittest
from pathlib import Path
import numpy as np
spec=importlib.util.spec_from_file_location('cast',Path(__file__).with_name('check-screen-near-neutral-cast.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ConditionalCast(unittest.TestCase):
 def test_source_geometry_only_and_indistinguishable_history(self):
  x,a=m.synthetic('global-cast');before=x.copy();r=m.cast_probe(x,a)
  self.assertEqual(r['foldCount'],4);self.assertGreater(r['residualCoverage8'],.99);self.assertLess(r['foldCurveMaxDifference8'],1)
  self.assertIsNone(r['physical_form_count']);self.assertFalse(r['sourceChanged']);np.testing.assert_array_equal(x,before)
  # The same RGB can be an intentional tinted artwork, not a removable cast.
  y,_=m.synthetic('authored-equivalent');np.testing.assert_array_equal(np.round(x*255),np.round(y*255))
 def test_pale_coherent_materials_remain_residuals(self):
  for name in ['two-low-chroma-materials','coherent-pale-patch']:
   x,a=m.synthetic(name);r=m.cast_probe(x,a);self.assertGreater(r['sourceCoverage24'],.99);self.assertLess(r['residualCoverage8'],.96);self.assertGreater(r['residualComponents'][0]['largestErodedCore'],500)
 def test_tiny_real_accents_not_hidden_by_global_fraction(self):
  for name in ['tiny-color-accent','one-pixel-real-accent']:
   x,a=m.synthetic(name);r=m.cast_probe(x,a);self.assertGreater(r['sourceCoverage24'],.99);self.assertGreater(r['residualComponents'][-1]['largestConnected'],0);self.assertFalse(r['sourceChanged'])
 def test_alpha_and_empty_not_counted(self):
  x,a=m.synthetic('single-alpha');r=m.cast_probe(x,a);self.assertEqual(r['foldCount'],0);self.assertIsNone(r['physical_form_count'])
  r=m.cast_probe(np.zeros((40,40,3)),np.zeros((40,40)));self.assertEqual(r['foldCount'],0)
 def test_black_white_endpoints(self):
  x,a=m.synthetic('global-cast');x[:12]=0;x[-12:]=1;r=m.cast_probe(x,a);self.assertGreater(r['residualCoverage8'],.98)
  self.assertEqual(r['residualComponents'][0]['largestConnected'],0)
if __name__=='__main__':unittest.main()
