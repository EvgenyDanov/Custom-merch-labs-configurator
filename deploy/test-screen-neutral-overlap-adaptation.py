import unittest
import numpy as np
from pathlib import Path
import importlib.util
spec=importlib.util.spec_from_file_location('neutral_overlap',Path(__file__).with_name('check-screen-neutral-overlap-adaptation.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
compose,role_density,ROLES,P0,T,assignment,inspect,lin,enc,hist,metrics=(getattr(m,n) for n in ['compose','role_density','ROLES','P0','T','assignment','inspect','lin','enc','hist','metrics'])
class NeutralOverlap(unittest.TestCase):
 def test_density_range_and_digital_area_composition(self):
  for recipe in [('K',),('M','G','K'),('W','G','K'),('G','L','H')]:
   p=np.tile(P0,len(recipe));out,d,r,impact=compose(T,recipe,p,0 if recipe[0] in ('W','G') else 1)
   self.assertTrue(np.all((d>=0)&(d<=1)));self.assertTrue(np.all(np.isfinite(out+r)));self.assertTrue(np.all((out>=0)&(out<=1)));self.assertTrue(np.all(r>=0));self.assertEqual(d.shape,impact.shape)
 def test_missing_reference_channel_penalty(self):
  ref=np.column_stack([np.ones(100),np.full(100,.5)]);pred=ref[:,:1]
  self.assertAlmostEqual(assignment(pred,ref)['mae8'],63.75)
 def test_not_identifiable_same_tone_different_masks(self):
  target=lin(.30);cloth=1.;gray=lin(.50);black=lin(.02)
  for density in [0,.4,.8,1.]:
   prior=cloth*(1-density)+gray*density;k=(prior-target)/(prior-black)
   self.assertTrue(0<=k<=1);self.assertAlmostEqual(float(enc(prior*(1-k)+black*k)),.30)
 def test_raw_alpha_single_pigment_rejects(self):
  alpha=np.tile(np.linspace(0,1,160),(160,1));rgb=np.ones((160,160,3))*.05
  self.assertFalse(inspect(rgb,alpha)[3]['eligible'])
 def test_independent_source_structure_gate(self):
  rng=np.random.default_rng(42);n=256;y,x=np.indices((n,n));u=x/(n-1);v=y/(n-1);a=np.ones((n,n))
  rgb=lambda t:np.repeat(np.clip(t,0,1)[...,None],3,axis=-1)
  cases=[(rgb(np.full_like(u,.06)),u),(rgb(u),a),(rgb(np.hypot(u-.5,v-.5)),a),(rgb(1/(1+np.exp((u-.5)*12))),a),
         (rgb(np.floor(u*6)/5),a),(rgb(np.where((x%37<4)|(y%43<4),.05,1)),a),(rgb((rng.random((n,n))>u).astype(float)),a),
         (rgb(np.clip(u+(rng.random((n,n))-.5)*.11,0,1)),a)]
  for im,alpha in cases:self.assertFalse(inspect(im,alpha)[3]['eligible'])
  broad=rgb(np.clip(.4+.25*np.sin(12*u+4*np.sin(v*11))+.2*np.cos(v*17-4*u)+.07*np.sin(53*(u+v))+(rng.random((n,n))-.5)*.08,0,1))
  self.assertTrue(inspect(broad,a)[3]['eligible'])
if __name__=='__main__':unittest.main()
