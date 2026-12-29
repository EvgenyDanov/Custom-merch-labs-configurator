#!/usr/bin/env python3
"""Source-only controls; no customer artwork or reference masks used."""
import importlib.util
import tempfile
import unittest
from pathlib import Path
import numpy as np
from PIL import Image

spec=importlib.util.spec_from_file_location('source_families',Path(__file__).with_name('check-screen-source-family-diagnostics.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class CandidateFamilyTests(unittest.TestCase):
 def write(self,d,p):Image.fromarray(np.uint8(d),'RGBA').save(p)
 def test_frozen_sparse_forward_matches_feature_model(self):
  rgb=np.array([[[.9,.45,.03],[.5,.5,.5],[1.,0.,0.]],[[.2,.3,.1],[.4,.7,.5],[.4,.2,.9]]],dtype=np.float32)
  anchor=[1,.2,.05];idx=np.ones(rgb.shape[:2],bool)
  p=m.predict(rgb,'chromatic',anchor).ravel()
  X=m.f.mats(rgb,np.ones(rgb.shape[:2]),idx,{'role':'chromatic','display_rgb':anchor,'basis':'declared-display-rgb'})['soft-hue']
  self.assertTrue(np.allclose(p,np.clip(X@m.beta,0,1),atol=1e-6))
 def test_exact_close_and_micro_source_candidates_are_never_removed(self):
  h,w=220,320;d=np.zeros((h,w,4),np.uint8)
  d[15:95,15:145]=[120,65,170,255];d[15:95,165:305]=[128,61,170,255]
  d[115:205,15:145]=[219,197,173,255];d[115:205,165:305]=[215,160,52,255]
  d[105:108,145:151]=[235,18,35,255];d[98:101,160:166]=[32,180,220,255]
  with tempfile.TemporaryDirectory() as td:
   p=Path(td)/'source.png';self.write(d,p)
   rgba,labels,meta=m.analyze_input(p,512,'#191919')
   r=m.rank_source(rgba,labels,meta)
   self.assertIsNone(r['physical_form_count'])
   known={z['hex']:z for z in r['candidates'] if z['protected']}
   self.assertEqual(len(known),6)
   self.assertTrue({'#7841aa','#803daa','#dbc5ad','#d7a034','#eb1223','#20b4dc'}.issubset(known))
 def mixture(self,kind):
  H,W=220,320;Y,X=np.indices((H,W));blue=np.array([.08,.64,.92]);yellow=np.array([.96,.82,.03])
  green=(1-.85*(1-blue))*(1-.82*(1-yellow));d=np.zeros((H,W,4),np.uint8)
  sel=(X>10)&(X<W-10)&(Y>10)&(Y<H-10)
  if kind in ['exact','texture']:
   c=np.where((X<110)[...,None],blue,np.where((X>210)[...,None],yellow,green))
   if kind=='texture':
    tone=.86+.12*np.sin(X*.09)*np.sin(Y*.1)+.02*np.sin(X*11+Y*13)
    c=c*tone[...,None]
  else:
   x1=np.clip((242-X)/85,0,1)*(.93+.07*np.sin(Y*.09)**2)
   x2=np.clip((X-78)/82,0,1)*(.90+.10*np.sin(Y*.11)**2)
   c=(1-x1[...,None]*(1-blue))*(1-x2[...,None]*(1-yellow))
  d[sel,:3]=np.uint8(np.clip(c[sel]*255+.5,0,255));d[sel,3]=255
  return d
 def test_same_digital_mixture_color_does_not_decide_authored_spot(self):
  with tempfile.TemporaryDirectory() as td:
   p=Path(td)/'source.png'
   for kind in ['exact','texture','smooth']:
    self.write(self.mixture(kind),p)
    rgba,labels,meta=m.analyze_input(p,512,'#151515')
    r=m.source_mixture_probes(rgba,labels,meta);probes=r['probes']
    self.assertTrue(probes,kind)
    self.assertIsNone(r['physical_form_count'])
    self.assertTrue(all(not q['automatic_removal_allowed'] for q in probes))
    self.assertEqual(any(q['complete_local_mixture_hypothesis'] for q in probes),kind=='smooth',probes)
    if kind=='exact':
     self.assertTrue(any(q['target_exact_core_fraction']>.9 and all(v[1]<v[0]*.7 for v in q['digital_DE76_mean_single_pair_p95_single_pair'].values()) for q in probes))
if __name__=='__main__':unittest.main()
