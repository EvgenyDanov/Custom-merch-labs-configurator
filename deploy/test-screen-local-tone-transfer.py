import importlib.util,unittest
from pathlib import Path
import numpy as np
spec=importlib.util.spec_from_file_location('local_tone',Path(__file__).with_name('check-screen-local-tone-transfer.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class ConditionalLocalTransfer(unittest.TestCase):
 def test_repeated_tonal_regions_transfer(self):
  a=m.synthetic('repeated');r=m.analyze(a);self.assertGreaterEqual(len(r['within']),3);self.assertEqual(r['cross'],[])
  for q in r['within']:
   for space in ['encoded','linear']:
    self.assertEqual(q[space]['validDirections'],8);self.assertLess(abs(q[space]['errorIncrease']),1)
  self.assertIsNone(r['physical_form_count'])
 def test_distinct_digital_responses_but_not_ink_count(self):
  r=m.analyze(m.synthetic('different-or-same-neutral-base'));self.assertTrue(any(q['distinctDigitalConditionalResponse'] for q in r['cross']));self.assertTrue(all(not q['physicalInkCountCertified'] for q in r['cross']))
  self.assertIsNone(r['physical_form_count'])
 def test_indistinguishable_neutral_base_history(self):
  a=np.round(255*m.synthetic('different-or-same-neutral-base')).astype(np.uint8)
  b=np.round(255*m.synthetic('same-pigment-over-neutral-base')).astype(np.uint8)
  np.testing.assert_array_equal(a,b)
 def test_independent_white_and_tiny_accents_not_modified(self):
  a=m.synthetic('repeated-with-accents');before=a.copy();r=m.analyze(a);np.testing.assert_array_equal(a,before);self.assertIsNone(r['physical_form_count'])
 def test_nonoverlapping_luminance_insufficient(self):
  y,x=np.indices((120,120));a=x<50;b=x>70;L=np.where(a,20,80);V=np.zeros((120,120,3));r=m.transfer(a,b,L,V);self.assertEqual(r['validDirections'],0);self.assertFalse(r['physicalInkCountCertified'])
if __name__=='__main__':unittest.main()
