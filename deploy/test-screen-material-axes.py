import importlib.util,unittest
from pathlib import Path
import numpy as np
spec=importlib.util.spec_from_file_location('axes',Path(__file__).with_name('check-screen-material-axes.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class MaterialAxes(unittest.TestCase):
 def test_two_independently_constructed_directions(self):
  a=m.synthetic('different-axis');before=a.copy();r=m.analyze(a)
  self.assertTrue(any(p['separateDigitalAxesEvidence'] for p in r['pairs']))
  self.assertTrue(all(not p['physicalInkCountCertified'] for p in r['pairs']))
  self.assertIsNone(r['physical_form_count']);np.testing.assert_array_equal(a,before)
 def test_one_axis_in_either_transfer_space(self):
  for kind in ['one-axis','one-axis-linear']:
   r=m.analyze(m.synthetic(kind));self.assertTrue(r['pairs']);self.assertFalse(any(p['separateDigitalAxesEvidence'] for p in r['pairs']))
 def test_smooth_single_pigment(self):
  r=m.analyze(m.synthetic('smooth-single'));self.assertFalse(any(p['separateDigitalAxesEvidence'] for p in r['pairs']));self.assertIsNone(r['physical_form_count'])
 def test_indistinguishable_opaque_histories(self):
  a=np.round(m.synthetic('one-axis')*255).astype(np.uint8);b=np.round(m.synthetic('one-axis-authored')*255).astype(np.uint8)
  np.testing.assert_array_equal(a,b)
  self.assertFalse(any(p['separateDigitalAxesEvidence'] for p in m.analyze(a/255)['pairs']))
if __name__=='__main__':unittest.main()
