#!/usr/bin/env python3
"""Constructive and independently authored digital controls."""
import importlib.util
from pathlib import Path
import unittest
import numpy as np
spec=importlib.util.spec_from_file_location('fields',Path(__file__).with_name('check-screen-local-mixture-fields.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class LocalMixtureTests(unittest.TestCase):
 def scene(self,kind):
  h,w=96,160;Y,X=np.indices((h,w));a=[30,170,235];b=[245,210,8]
  aa=np.array(a)/255;bb=np.array(b)/255
  if kind=='smooth':
   x=np.clip((125-X)/60,0,1);y=np.clip((X-35)/60,0,1)
  else:
   x=np.where(X<50,1,np.where(X<110,.85,0))
   y=np.where(X<50,0,np.where(X<110,.82,1))
  rgb=(1-x[...,None]*(1-aa))*(1-y[...,None]*(1-bb))
  if kind=='texture':rgb*=.9+.08*np.sin(X[...,None]*.17)*np.sin(Y[...,None]*.11)
  rgb=np.round(rgb*255).astype(np.float32)/255
  return rgb,np.stack([x,y],-1),a,b
 def test_smooth_has_broad_local_hypothesis_but_not_ink_count(self):
  rgb,Y,a,b=self.scene('smooth')
  row,P,t,c=m.pair_field(rgb,np.ones(rgb.shape[:2],bool),a,b)
  self.assertGreater(row['models']['sRGB']['supported_target_fraction'],.5)
  self.assertGreater(row['models']['sRGB']['single_mean_DE76'],row['models']['sRGB']['pair_mean_DE76']*3)
  self.assertFalse(row['automatic_removal_allowed'])
  self.assertIsNone(row['physical_form_count'])
 def test_exact_rgb_counterexample_is_undecidable_even_with_continuity(self):
  rgb,Y,a,b=self.scene('smooth')
  q,p,t,c=m.pair_field(rgb,np.ones(rgb.shape[:2],bool),a,b)
  # An author independently paints the identical RGB gradient as a flat
  # prepress raster, with a third green plate exclusive in the center.
  # A source-only algorithm sees exactly the same bytes/candidate anchors.
  copy=rgb.copy()
  alternate=Y.copy();mid=(Y>.1).all(-1);alternate[mid]=0
  self.assertTrue(np.array_equal(copy,rgb))
  q2,p2,t2,c2=m.pair_field(copy,np.ones(rgb.shape[:2],bool),a,b)
  self.assertEqual(q,q2);self.assertTrue(np.array_equal(c,c2))
  self.assertNotEqual(float((Y>.1).all(-1).mean()),float((alternate>.1).all(-1).mean()))
  self.assertFalse(q2['automatic_removal_allowed'])
 def test_exact_flat_plateau_and_micro_are_not_deleted(self):
  rgb,Y,a,b=self.scene('flat')
  rgb[3:5,3:5]=[.9,.05,.07];rgb[4:6,-4:-2]=[.03,.7,.95]
  q,p,t,c=m.pair_field(rgb,np.ones(rgb.shape[:2],bool),a,b)
  self.assertGreater(q['target_exact_fraction'],.8)
  self.assertFalse(q['automatic_removal_allowed'])
  self.assertTrue(np.allclose(rgb[3:5,3:5],[.9,.05,.07]))
  self.assertTrue(np.allclose(rgb[4:6,-4:-2],[.03,.7,.95]))
if __name__=='__main__':unittest.main()
