#!/usr/bin/env python3
"""Source-only continuous digital mixture fields, aggregate diagnostics only.

No physical pigment calibration, palette edits, ink count or quote. Explicit
source-derived endpoint candidates are provided before optional reference
mapping, which is used only for evaluation. Two alternative digital models
are evaluated without target fitting. Requires numpy/scipy.
"""
import argparse, itertools, json, importlib.util
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
spec=importlib.util.spec_from_file_location('families',Path(__file__).with_name('check-screen-source-family-diagnostics.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def grid(a,b,dual=True,linear=False):
 # Approximate area coverages over an ideal white backing and neutral shade.
 # These are digital RGB approximations, not measured spectral mixing.
 x=np.linspace(0,1,25)
 shade=np.linspace(.1,1,19)
 U,V,S=np.meshgrid(x,x,shade,indexing='ij')
 d=np.stack([U.ravel(),V.ravel(),S.ravel()],-1)
 if not dual:d=d[(d[:,0]==0)|(d[:,1]==0)]
 aa=np.array(a,float)/255;bb=np.array(b,float)/255
 if linear:aa=m.linear(aa);bb=m.linear(bb)
 rgb=(1-d[:,:1]*(1-aa))*(1-d[:,1:2]*(1-bb))*d[:,2:3]
 if linear:rgb=m.srgb(rgb)
 return m.lab_rgb(rgb),d

def lookup_field(rgb,a,b,linear=False):
 x=m.lab_rgb(rgb).reshape(-1,3)
 result=[] 
 for dual in (False,True):
  p,d=grid(a,b,dual,linear);err,i=cKDTree(p).query(x,workers=1)
  result.append((err.reshape(rgb.shape[:2]),d[i].reshape((*rgb.shape[:2],3))))
 return result

def source_support(rgb,visible,a,b):
 L,C,H,S=m.m.features(rgb); lab=m.lab_rgb(rgb)
 endpoints=[]
 for c in (a,b):
  t=m.lab_rgb(np.asarray(c)[None,:]/255)[0]
  endpoints.append(visible&(np.linalg.norm(lab-t,axis=-1)<=7))
 h1=m.lab_h(a)[0]; h2=m.lab_h(b)[0]
 d=(h2-h1+180)%360-180
 t=((H-h1+180)%360-180)/d
 target=visible&(L>=12)&(C>=10)&(t>.18)&(t<.82)
 return endpoints,target

def pair_field(rgb,visible,a,b):
 # Degenerate explicit API anchors are outside source-pair eligibility.
 if not 60<=m.circ(m.lab_h(a)[0],m.lab_h(b)[0])<=178:return None
 endpoints,target=source_support(rgb,visible,a,b)
 total=int(target.sum())
 if min(e.sum() for e in endpoints)<20 or total<20:return None
 radius=max(4,round(max(visible.shape)*.035))
 dist=[ndi.distance_transform_edt(~e) for e in endpoints]
 # Target is source-defined; a broad colored bridge need not be adjacent
 # to both endpoints at once. Touch both within a connected region.
 q=m.lab_rgb(rgb);L,C,H,S=m.m.features(rgb)
 h1=m.lab_h(a)[0];h2=m.lab_h(b)[0];d=(h2-h1+180)%360-180
 t=((H-h1+180)%360-180)/d
 corridor=visible&(L>=12)&(C>=10)&(t>=-.12)&(t<=1.12)
 label,_=ndi.label(corridor,np.ones((3,3)));ids=[]
 for e in endpoints:
  z=np.unique(label[ndi.binary_dilation(e,iterations=2)&corridor]);ids.append(z[z>0])
 connected=target&np.isin(label,np.intersect1d(*ids))
 exact=(np.maximum.reduce([ndi.maximum_filter(rgb[...,k],5)-ndi.minimum_filter(rgb[...,k],5) for k in range(3)])<=1.05/255)&target
 if connected.sum()<20:return None
 # Fit both digital mixing spaces independently.
 prediction={};rows={}
 for lin in (False,True):
  (s,_),(e,field)=lookup_field(rgb,a,b,lin)
  model='linear' if lin else 'sRGB'
  # Improvement and high overlap jointly, only within a source corridor.
  support=connected&(s-e>=5)&(e<=8)&(field[...,0]>.25)&(field[...,1]>.25)
  thick=ndi.distance_transform_edt(support)>=2
  # Field continuity measured over adjacent accepted source points. Do not
  # smooth RGB or invent densities in unsupported disconnected regions.
  jumps=[]
  for ax in (0,1):
   adjacent=np.take(support,range(support.shape[ax]-1),axis=ax)&np.take(support,range(1,support.shape[ax]),axis=ax)
   delta=np.linalg.norm(np.diff(field[...,:2],axis=ax),axis=-1)
   if adjacent.any():jumps.extend(delta[adjacent])
  prediction[model]={'field':field,'support':support,'error':e,'single_error':s}
  rows[model]={'single_mean_DE76':float(s[target].mean()),'pair_mean_DE76':float(e[target].mean()),
    'pair_p95_DE76':float(np.quantile(e[target],.95)),'supported_target_fraction':float(support.sum()/total),
    'thick_support_target_fraction':float(thick.sum()/total),'adjacent_field_jump_p95':float(np.quantile(jumps,.95)) if jumps else None,
    'endpoints_mean_predicted_own_density':[float(field[...,i][x].mean()) for i,x in enumerate(endpoints)],
    'endpoints_mean_predicted_other_density':[float(field[...,1-i][x].mean()) for i,x in enumerate(endpoints)]}
 consensus=prediction['linear']['support']&prediction['sRGB']['support']
 diff=np.abs(prediction['linear']['field'][...,:2]-prediction['sRGB']['field'][...,:2]).mean(-1)
 result={'a':m.hex(a),'b':m.hex(b),'target_source_pixels':total,
      'source_endpoint_pixels':[int(e.sum()) for e in endpoints],
      'connected_fraction':float(connected.sum()/total),'jointly_near_endpoints_fraction':float(np.mean((dist[0][target]<=radius)&(dist[1][target]<=radius))),
      'target_exact_fraction':float(exact.sum()/total),'models':rows,
      'consensus_supported_target_fraction':float(consensus.sum()/total),
      'consensus_thick_target_fraction':float((ndi.distance_transform_edt(consensus)>=2).sum()/total),
      'consensus_field_density_disagreement':float(diff[consensus].mean()) if consensus.any() else None,
      # Freeze a conservative *hypothesis* selector before independent
      # validation. It cannot certify separability or remove an ink.
      'local_constructive_hypothesis':bool(connected.sum()/total>=.5 and exact.sum()/total<=.1 and
         consensus.sum()/total>=.4 and (ndi.distance_transform_edt(consensus)>=2).sum()/total>=.1),
      'automatic_removal_allowed':False,'physical_form_count':None}
 return result,prediction,target,consensus

def source_pairs(rgb,visible,candidates):
 # Choose source anchors before reference consultation. Candidate hues and
 # count are not derived from the reference channel list.
 colors=[]
 for x in candidates:
  if not x.get('protected'):continue
  c=tuple(int(z) for z in x['rgb']);h,ch,l=m.lab_h(c)
  if ch>=18 and l>=20:colors.append((c,h,int(x['corePixels'])))
 colors=sorted(colors,key=lambda t:-t[2])[:12]
 out=[]
 for (a,ha,_),(b,hb,_) in itertools.combinations(colors,2):
  if not 60<=m.circ(ha,hb)<=178:continue
  # Cheap source-only screen before the expensive lookup.
  ends,target=source_support(rgb,visible,a,b)
  if min(e.sum() for e in ends)<20 or target.sum()<20:continue
  out.append((a,b))
 return out

def evaluate_reference(y,active,pred,target,consensus):
 # Reference support is only an evaluation slice, not selecting fit pixels.
 visible=active.astype(bool)
 yg=(y>.1).all(-1);r={'target_active_points':int((target&visible).sum()),
  'actual_target_active_overlap':float(yg[target&visible].mean()) if (target&visible).any() else None}
 for name,v in pred.items():
  F=v['field'][...,:2]; pos=(F>.1).all(-1)
  r[name]={'density_metrics_active':[m.f.met(y[...,i][visible],F[...,i][visible]) for i in range(2)],
   'raw_both_active_fraction':float(pos[visible].mean()),
   'supported_overlap_precision':float(yg[v['support']&visible].mean()) if (v['support']&visible).any() else None,
   'supported_overlap_recall_on_target_active':float((v['support']&yg&target&visible).sum()/max(1,(yg&target&visible).sum())),
   'raw_both_on_target_active':float(pos[target&visible].mean()) if (target&visible).any() else None}
 r['consensus_precision']=float(yg[consensus&visible].mean()) if (consensus&visible).any() else None
 return r

def match_pair(a,b,ref_channels):
 # Declared reference hues used only to label evaluation, never source choice.
 if not ref_channels:return None
 aa=m.lab_h(a)[0];bb=m.lab_h(b)[0]
 hue=[m.lab_h(np.round(np.array(c['display_rgb'])*255).astype(int))[0] for c in ref_channels]
 k=[int(np.argmin([m.circ(h,hh) for hh in hue])) for h in (aa,bb)]
 if k[0]==k[1] or max(m.circ(aa,hue[k[0]]),m.circ(bb,hue[k[1]]))>25:return None
 return [ref_channels[i]['index'] for i in k]

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--manifest',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
 jobs=json.loads(a.manifest.read_text());out=[]
 for job in jobs:
  z=np.load(job['npz'],allow_pickle=False);rgb=z[job.get('rgb_key','rgb')].astype(np.float32)
  roi=z['source_roi'] if 'source_roi' in z.files else np.ones(rgb.shape[:2],bool)
  visible=(z['alpha']>.95)&roi
  # Bound diagnostics to max 512-long-side source grid, same point indices
  # for any co-registered reference planes. No target-dependent resampling.
  if max(rgb.shape[:2])>512:
   yy=np.linspace(0,rgb.shape[0]-1,max(1,round(rgb.shape[0]*512/max(rgb.shape[:2])))).round().astype(int)
   xx=np.linspace(0,rgb.shape[1]-1,max(1,round(rgb.shape[1]*512/max(rgb.shape[:2])))).round().astype(int)
   idx=np.ix_(yy,xx);rgb=rgb[idx];visible=visible[idx]
  else:idx=np.ix_(np.arange(rgb.shape[0]),np.arange(rgb.shape[1]))
  candidates=json.loads(Path(job['source_candidates']).read_text())['candidates']
  pairs=source_pairs(rgb,visible,candidates);rows=[]
  for a1,b1 in pairs:
   res=pair_field(rgb,visible,a1,b1)
   if res is None:continue
   row,pred,target,cons=res
   indices=match_pair(a1,b1,job.get('reference_channels',[]))
   if indices is not None:
    y=z['masks'][idx][...,indices];active=z['active'][idx]&visible
    row['reference_indices']=indices;row['reference_evaluation']=evaluate_reference(y,active,pred,target,cons)
   rows.append(row)
  out.append({'id':job['id'],'candidate_pairs_tested':len(pairs),'pairs_with_connected_source_witness':rows})
  print(job['id'],len(pairs),len(rows),flush=True)
 with a.out.open('x') as q:json.dump({'physical_form_count':None,'price':None,'jobs':out},q,ensure_ascii=False,indent=2,allow_nan=False);q.write('\n')
if __name__=='__main__':main()
