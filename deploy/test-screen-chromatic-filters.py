#!/usr/bin/env python3
"""Source-only filter contracts, synthetic pixels, no private paths or artwork."""
import importlib.util
import tempfile
import unittest
from pathlib import Path
import numpy as np

spec=importlib.util.spec_from_file_location('filters',Path(__file__).with_name('check-screen-chromatic-filters.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def channel(index,name,rgb,role='chromatic'):
 return {'index':index,'name':name,'display_rgb':rgb,'role':role,'basis':'declared-display-rgb'}

class TestChromaticFilters(unittest.TestCase):
 def setUp(self):
  self.red=channel(0,'red',[1.,0.,0.]);self.yellow=channel(1,'yellow',[1.,1.,0.])
 def test_nonnegative_independent_hue_basis(self):
  rgb=np.array([[[.9,.45,.03],[.5,.5,.5],[1.,0.,0.]]],dtype=np.float32)
  idx=np.ones((1,3),bool);alpha=np.ones((1,3),np.float32)
  a=m.mats(rgb,alpha,idx,self.red)['soft-hue']
  b=m.mats(rgb,alpha,idx,self.yellow)['soft-hue']
  self.assertEqual(a.shape[1],len(m.soft_feature_names()))
  self.assertTrue((a>=0).all() and (b>=0).all())
  # Adjacent color axes may overlap; pure source-neutral ordinary spot
  # support is effectively zero. This does not decide the physical ink.
  self.assertGreater(a[0].sum(),0);self.assertGreater(b[0].sum(),0)
  self.assertLess(float(a[1].sum()),.001)
  self.assertLess(float(b[1].sum()),.001)
 def test_nonnegative_fit_never_free_intercept(self):
  X=np.array([[0,0],[1,.1],[.5,1.],[.2,.7]],np.float32)
  y=np.array([.0,.8,.6,.4]);w=np.ones(len(y))/len(y)
  A,b=m.normal_fit(X,y,w);coef=m.solve(A,b,'soft-hue')
  self.assertEqual(float(coef[0]),0.)
  self.assertTrue((coef[1:]>=0).all())
 def test_literal_plateau_gate_and_tonal_edge(self):
  h,w=48,72;rgb=np.zeros((h,w,3),np.float32);rgb[:,:36,:]=[1,0,0];rgb[:,36:,:]=[1,1,0]
  # High-contrast authored exact plateaus permit separate local hypothesis;
  # boundary remains unassigned. Declared tonal roles never become winners.
  channels=[self.red,self.yellow,channel(2,'shadow',[.5,.08,.08],'shadow')]
  a=m.exact_plateau_winners(rgb,np.ones((h,w),bool),channels)
  self.assertEqual(int(a[24,15]),0);self.assertEqual(int(a[24,55]),1)
  self.assertLess(int(a[24,35]),0);self.assertFalse(np.any(a==2))
  # Continuous ramp has no exact interior; do not enforce an exclusive choice.
  ramp=np.linspace(0,1,w);rgb[:,:,1]=ramp[None,:]
  self.assertTrue(np.all(m.exact_plateau_winners(rgb,np.ones((h,w),bool),channels)<0))
 def test_manifest_transfer_outputs_only_aggregate(self):
  with tempfile.TemporaryDirectory() as td:
   base=Path(td);manifest=[]
   for n in range(2):
    rgb=np.zeros((36,48,3),np.float32);rgb[:,:24]=[1,.12+n*.02,.02];rgb[:,24:]=[1,.95,.02]
    alpha=np.ones(rgb.shape[:2],np.float32);masks=np.zeros((*alpha.shape,2),np.float32)
    masks[:,:24,0]=1;masks[:,24:,1]=1
    roi=np.ones_like(alpha,bool);roi[0:2]=False
    p=base/f'job{n}.npz'
    np.savez(p,rgb=rgb,alpha=alpha,masks=masks,names=['red','yellow'],active=roi,source_roi=roi)
    manifest.append({'id':f'job{n}','group':f'provider{n}','npz':p.name,'channels':[self.red,self.yellow]})
   result=m.analyze(manifest,base,1000)
   self.assertIsNone(result['physical_form_count']);self.assertIsNone(result['price'])
   self.assertEqual(set(result['whole_holdouts']),{'job','group'})
   self.assertEqual(len(result['soft_hue_full_fit']['feature_names']),len(result['soft_hue_full_fit']['coefficients']))
   self.assertTrue(all(x>=0 for x in result['soft_hue_full_fit']['coefficients']))
   self.assertNotIn(str(base),str(result))
   rows=result['whole_holdouts']['job']['overlap']
   self.assertTrue(all(r['actual_positive_samples_removed_by_plateau']==0 for r in rows))
   self.assertTrue(all(r['actual_positive_targets_conflicting_plateau']==0 for r in rows))
 def test_heldout_mask_cannot_supply_target_hue_metadata(self):
  # Explicitly disallow a target hue fitted using its own reference mask.
  with tempfile.TemporaryDirectory() as td:
   base=Path(td);rgb=np.ones((20,20,3),np.float32);a=np.ones((20,20),np.float32)
   p=base/'x.npz';np.savez(p,rgb=rgb,alpha=a,masks=a[...,None],names=['red'],active=a.astype(bool))
   c=channel(0,'red',[1,0,0]);c['basis']='from-heldout-mask'
   rows=[{'id':f'j{i}','group':f'g{i}','npz':p.name,'channels':[c]} for i in [0,1]]
   with self.assertRaises(ValueError):m.analyze(rows,base,1000)

if __name__=='__main__':unittest.main()
