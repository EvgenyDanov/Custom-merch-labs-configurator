#!/usr/bin/env python3
"""Offline source-only candidate ranking and two-color mixture hypotheses.

Reads a local source raster through the existing TypeScript source-region
extractor, passing raw buffers only in a private in-memory IPC pipe. Never
reads actual reference masks, never emits source pixels or masks, never
changes the estimate, palette or form count. A frozen public-example hue
filter predicts a shape, not independent pigment necessity. All protected
source candidates remain individually recorded even if predicted masks overlap.
Requires Node/tsx/npm project dependencies, numpy, scipy.
"""
import argparse
import base64
import importlib.util
import itertools
import json
from pathlib import Path
import subprocess
import colorsys
import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

repo=Path(__file__).resolve().parent
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
f=load('filters',repo/'check-screen-chromatic-filters.py')
m=load('materials',repo/'check-screen-local-materials.py')
fit=json.loads((repo/'chromatic-filter-coefficients-aggregate.json').read_text())['soft_hue_full_fit']
beta=np.asarray(fit['coefficients'],float)
if fit['feature_names']!=f.soft_feature_names() or not np.isfinite(beta).all() or np.any(beta<0):raise RuntimeError('invalid frozen soft-hue basis')
def predict(rgb,role,anchor):
 h,s,v,c=f.hue(rgb);q=f.lab(rgb);L=q[...,0]/100;C=np.hypot(q[...,1],q[...,2])/100;H=np.arctan2(q[...,2],q[...,1])/(2*np.pi)%1
 target=np.asarray(anchor,np.float32);th,ts,tv=colorsys.rgb_to_hsv(*target);tLab=f.lab(target[None,:])[0];tH=np.arctan2(tLab[2],tLab[1])/(2*np.pi)%1
 ah=f.angle(h,th);al=f.angle(H,tH)
 soft=np.clip(C/(C+.12),0,1);sg=np.clip(c/(c+.12),0,1)
 tg=f.kernels(L,[0,.25,.5,.75,1],.35);cg=f.kernels(np.clip(C,0,1),[0,.2,.4,.6,.8,1],.25)
 acc=np.zeros(L.shape,np.float64);k=0
 for scheme in [ah,al]:
  for w in [.17,.33,.5,.75,1]:
   g=np.maximum(0,1-scheme/w)
   for strength in [C,c,soft,sg]:
    if beta[k]:acc+=beta[k]*g*strength
    k+=1
   for t in tg+cg+[ts,tv,1-ts,1-tv,float(role=='base'),float(role=='shadow')]:
    if beta[k]:acc+=beta[k]*g*soft*t
    k+=1
 for z in [float(role=='base'),float(role=='shadow')]:
  for t in tg:
   if beta[k]:acc+=beta[k]*t*(1-soft)*z
   k+=1
 assert k==len(beta)
 return np.clip(acc,0,1).astype(np.float32)
def hex(c):return '#'+''.join(f'{v:02x}' for v in c)
def actual_repr(rgb,mask,chrom):
 vals=rgb[mask];cs=chrom[mask]
 if not len(vals):return
 top=vals[cs>=np.quantile(cs,.80)]
 med=np.median(top,axis=0);p=top[np.argmin(np.sum((top-med)**2,axis=-1))]
 return tuple(int(v) for v in np.round(p*255))
def near_mode(c,modes):
 L,C,H,S=m.features(np.asarray(c)[None,None,:]/255)
 if C.item()<8 or not modes:return -1,None
 d=[float(m.mode_distance(H,S,z).item()) for z in modes];i=int(np.argmin(d));return (i,d[i]) if d[i]<=1.5 else (-1,d[i])
def rank_source(d,labels,meta):
 rgb,alpha=d[...,:3],d[...,3];L,C,H,S=m.features(rgb);pixLab=m.lab(rgb);visible=alpha>.90
 trials=[m.material_modes(d,t)['modes'] for t in [8,12,16]]
 modes=trials[1];stable=[]
 for z in modes:
  pos=np.array([z['hue'],z['strength']])
  stable.append(all(any(m.distance(pos,np.array([a['hue'],a['strength']]))<.85 for a in b) for b in [trials[0],trials[2]]))
 mm=[m.select_material(d,z,(L,C,H,S)) for z in modes]
 # source-only candidate set: existing protected source regions always retain
 # their identities, plus their legacy tonal candidates and broad modes.
 rows={}
 for i,c in enumerate(meta['candidates']):
  if c['protected']:
   a=tuple(int(v) for v in c['rgb']);rows.setdefault(a,{'rgb':a,'provenance':[],'protected':False,'label_ids':[]})
   z=rows[a];z['provenance'].append('protected-'+c['kind']);z['protected']=True;z['label_ids'].append(i)
   z['core']=int(c['corePixels']);z['largest']=int(c['largestComponent'])
 for ink in meta['legacy']:
  if ink['role']!='ink':continue
  a=tuple(bytes.fromhex(ink['sourceHex'][1:])); ll=m.lab(np.array(a)[None,:]/255)[0]
  # preserve separately protected RGB; avoid duplicating near-identical
  # merely estimated source tonal anchors within <3 ΔE76.
  near=next((x for x in rows if np.linalg.norm(m.lab(np.array(x)[None,:]/255)[0]-ll)<3),None)
  if near is not None:rows[near]['provenance'].append('legacy-reference');continue
  z=rows.setdefault(a,{'rgb':a,'provenance':[],'protected':False,'label_ids':[]});z['provenance'].append('legacy-reference')
 for i,z in enumerate(modes):
  if not stable[i]:continue
  a=actual_repr(rgb,mm[i],C)
  if a is None:continue
  ll=m.lab(np.array(a)[None,:]/255)[0];near=next((x for x in rows if np.linalg.norm(m.lab(np.array(x)[None,:]/255)[0]-ll)<5),None)
  if near is not None:rows[near]['provenance'].append('stable-material-representative');continue
  rows.setdefault(a,{'rgb':a,'provenance':['stable-material-representative'],'protected':False,'label_ids':[]})
 rows=list(rows.values())
 if not rows:return {'status':'no_source_candidates','candidates':[],'physical_form_count':None}
 if len(rows)>64:
  # Bound this diagnostic only; not permission to drop any source candidate.
  return {'status':'candidate_work_bound','protected_source_candidates':[{'hex':hex(r['rgb']),'protected':True,'provenance':r['provenance']} for r in rows if r['protected']],'physical_form_count':None}
 P=[]
 for row in rows:
  a=row['rgb'];ca=m.lab(np.array(a)[None,:]/255)[0];ch=np.hypot(ca[1],ca[2])
  row['hex']=hex(a);row['chroma']=round(float(ch),2);i,dist=near_mode(a,modes);row['material']=i;row['material_dist']=round(float(dist),3) if dist is not None else None
  if ch<8:row['scope']='neutral-not-modeled';P.append(np.zeros(visible.shape,np.float32));continue
  row['scope']='ordinary-chromatic-hypothesis'
  p=predict(rgb,'chromatic',np.array(a)/255)*visible
  mass=float(p.sum());support=p>.1
  row['filter_mass_pct']=round(mass/max(1,visible.sum())*100,3);row['filter_support_pct']=round(float(support.sum())/max(1,visible.sum())*100,3)
  witness=np.isin(labels,row['label_ids'])&visible
  close=(np.linalg.norm(pixLab-ca,axis=-1)<=7)&visible
  row['labeled_samples']=int(witness.sum());row['near_source_samples']=int(close.sum())
  local=ndi.binary_dilation(witness|close,iterations=2)
  row['local_witness_density_fraction']=round(float(p[local].sum()/max(1e-8,mass)),3)
  row['material_witness_density_fraction']=round(float(p[mm[i]].sum()/max(1e-8,mass)),3) if i>=0 else None
  row['filter_recall_on_labeled']=round(float(support[witness].mean()),3) if witness.any() else None
  P.append(p)
 P=np.stack(P)
 for j,row in enumerate(rows):
  if row['scope']!='ordinary-chromatic-hypothesis':continue
  p=P[j];other=np.max(np.delete(P,j,axis=0),axis=0) if len(P)>1 else np.zeros_like(p)
  row['unique_dominant_density_fraction']=round(float(p[p>other+.05].sum()/max(1e-8,float(p.sum()))),3)
  # report strongest competing filter, never collapse protected identities.
  ov=np.minimum(P,p).sum((1,2))/np.maximum(1e-8,np.minimum(P.sum((1,2)),p.sum()))
  ov[j]=-1;k=int(np.argmax(ov))
  row['closest_filter_overlap']={'hex':rows[k]['hex'],'weighted_overlap_smaller':round(float(ov[k]),3)}
 # aggregate ranking; do not make a new palette or count.
 result={'existing_decision':meta['existingDecision'],'existing_review_codes':meta.get('existingReviewCodes'),'broad_modes':[
  {'id':i,'hue':round(z['hue'],2),'strength':round(z['strength'],2),'stable_8_12_16':stable[i],'source_samples':int(mm[i].sum())} for i,z in enumerate(modes)],
  'candidates':rows,'physical_form_count':None}
 return result

def circ(a,b):return abs((a-b+180)%360-180)
def hue_arc(a,b,t):
 d=(b-a+180)%360-180
 u=(t-a+180)%360-180
 return u/d if abs(d)>1e-8 else -1
def lab_rgb(q):
 return f.lab(np.asarray(q,dtype=np.float32))
def lab_h(c):
 z=lab_rgb(np.array(c)[None,:]/255)[0];return np.degrees(np.arctan2(z[2],z[1]))%360, np.hypot(z[1],z[2]),z[0]
def linear(x):return np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
def srgb(x):return np.where(x<=.0031308,12.92*x,1.055*np.maximum(0,x)**(1/2.4)-.055)
def cloud_pair(a,b,dual=True,linear_space=False):
 """Observed anchor color hull approximations, not measured ink behavior."""
 terms=np.linspace(0,1,25)
 shade=np.linspace(.15,1,12)
 A=np.asarray(a)/255;B=np.asarray(b)/255
 if linear_space:A=linear(A);B=linear(B)
 t1=1-terms[:,None]*(1-A);t2=1-terms[:,None]*(1-B)
 if dual:base=(t1[:,None,:]*t2[None,:,:]).reshape(-1,3)
 else:base=np.concatenate((t1,t2))
 # Common density/neutral modulation chosen as RGB geometry only.
 p=(base[:,None,:]*shade[None,:,None]).reshape(-1,3)
 if linear_space:p=srgb(p)
 return lab_rgb(p)
def thick_bridge(hue,chroma,eligible,s1,s2,h1,h2):
 """Connected *intermediate* hue path thicker than antialias boundary."""
 d=(h2-h1+180)%360-180
 if abs(d)<15:return 0,0
 t=((hue-h1+180)%360-180)/d
 corridor=eligible&(t>=-.12)&(t<=1.12)&(chroma>=10)
 mid=corridor&(t>.22)&(t<.78)
 cc,n=ndi.label(corridor,np.ones((3,3)));touch1=np.unique(cc[ndi.binary_dilation(s1,iterations=2)&corridor]);touch2=np.unique(cc[ndi.binary_dilation(s2,iterations=2)&corridor])
 both=np.intersect1d(touch1[touch1>0],touch2[touch2>0])
 good=np.isin(cc,both)&mid;thick=ndi.distance_transform_edt(good)
 return int(good.sum()),int((thick>=2.0).sum())
def source_mixture_probes(rgba,labels,meta):
 rgb,alpha=rgba[...,:3],rgba[...,3];L,C,H,S=m.features(rgb);pixLab=lab_rgb(rgb);visible=alpha>.95
 ranges=np.maximum.reduce([ndi.maximum_filter(rgb[...,k],5)-ndi.minimum_filter(rgb[...,k],5) for k in range(3)])
 rows=[]
 for i,c in enumerate(meta['candidates']):
  if not c['protected']:continue
  color=tuple(int(v) for v in c['rgb']);h,ch,l=lab_h(color)
  if ch<18 or l<20:continue
  # Use actual source witnesses, not predicted ink area.
  q=(labels==i)&visible
  if q.sum()<20:continue
  exact=(ranges<=1.05/255)&q
  rows.append({'rgb':color,'h':h,'c':ch,'L':l,'q':q,'exact_fraction':float(exact.sum()/q.sum())})
 # Probe at most 18 broad source candidates; all original protected
 # candidates remain in the ranking. The scan is not a form-count decision.
 rows_sorted=sorted(rows,key=lambda r:-int(r['q'].sum()))
 omitted=max(0,len(rows_sorted)-18);rows=rows_sorted[:18]
 out=[]
 for t in rows:
  for a,b in itertools.combinations([r for r in rows if r is not t],2):
   sep=circ(a['h'],b['h'])
   arc=hue_arc(a['h'],b['h'],t['h'])
   if not 60<=sep<=178 or not .15<=arc<=.85:continue
   # Target's own connected coherent source regions; require source
   # support from both endpoints nearby, not just global histogram.
   ds1=ndi.distance_transform_edt(~a['q']);ds2=ndi.distance_transform_edt(~b['q'])
   dist1=ds1[t['q']];dist2=ds2[t['q']]
   radius=max(4,round(max(visible.shape)*.035))
   jointly=float(np.mean((dist1<=radius)&(dist2<=radius)))
   eligible=visible&(L>=12)&(C>=10)
   hd=(b['h']-a['h']+180)%360-180
   arc_pixel=((H-a['h']+180)%360-180)/hd
   arc_mask=eligible&(arc_pixel>=-.12)&(arc_pixel<=1.12)
   cc,n=ndi.label(arc_mask,np.ones((3,3)))
   idsA=np.unique(cc[a['q']&arc_mask]);idsB=np.unique(cc[b['q']&arc_mask])
   both=np.intersect1d(idsA[idsA>0],idsB[idsB>0]);connected=float(np.mean(np.isin(cc,both)[t['q']]))
   if connected<.05 and jointly<.08:continue
   mid1,thick1=thick_bridge(H,C,eligible,a['q'],t['q'],a['h'],t['h'])
   mid2,thick2=thick_bridge(H,C,eligible,t['q'],b['q'],t['h'],b['h'])
   x=pixLab[t['q']]
   if len(x)>6000:x=x[np.linspace(0,len(x)-1,6000).astype(int)]
   # Digital pair fit vs either single anchor. Both include neutral
   # modulation; evaluate DE76, not physical colorant prediction.
   fits={}
   for lin in [False,True]:
    d1=cKDTree(cloud_pair(a['rgb'],b['rgb'],False,lin)).query(x)[0]
    d2=cKDTree(cloud_pair(a['rgb'],b['rgb'],True,lin)).query(x)[0]
    fits['linear' if lin else 'sRGB']=[round(float(d1.mean()),2),round(float(d2.mean()),2),round(float(np.quantile(d1,.95)),2),round(float(np.quantile(d2,.95)),2)]
   out.append({'target':hex(t['rgb']),'a':hex(a['rgb']),'b':hex(b['rgb']),
     'hue_arc':round(float(arc),2),'jointly_near_endpoints':round(jointly,3),'radius_px':radius,'connected_arc_target_fraction':round(connected,3),
     'target_exact_core_fraction':round(t['exact_fraction'],3),'bridges':[[mid1,thick1],[mid2,thick2]],
     'digital_DE76_mean_single_pair_p95_single_pair':fits,
     'complete_local_mixture_hypothesis': bool(t['exact_fraction']<.1 and connected>.5 and min(thick1,thick2)>=6 and all(v[1]<v[0]*.7 and v[3]<12 for v in fits.values())),
     'partial_local_mixture_hypothesis': bool(t['exact_fraction']<.1 and connected>.5 and max(thick1,thick2)>=6 and all(v[1]<v[0]*.7 and v[3]<12 for v in fits.values())),
     'automatic_removal_allowed':False})
 return {'probes':out,'omitted_broad_endpoint_candidates_at_work_bound':omitted,'physical_form_count':None}
def analyze_input(source,side,fabric):
 # In-memory IPC; never expose base64 payload in error messages or reports.
 proc=subprocess.run(['node','--import','tsx',str(repo/'check-screen-source-family-candidates.mts'),
                      f'--input={source.resolve()}',f'--side={side}',f'--fabric={fabric}'],
                     cwd=repo.parent,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=False)
 if proc.returncode:raise RuntimeError('source-only TypeScript extraction failed; check local input and dependencies')
 meta=json.loads(proc.stdout)
 d=np.frombuffer(base64.b64decode(meta.pop('rgba')),np.uint8).reshape(meta['h'],meta['w'],4).astype(np.float32)/255
 labels=np.frombuffer(base64.b64decode(meta.pop('labels')),'<i2').reshape(d.shape[:2])
 return d,labels,meta

def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--input',required=True,type=Path)
 parser.add_argument('--out',required=True,type=Path)
 parser.add_argument('--side',type=int,choices=(256,512,768),default=512)
 parser.add_argument('--fabric',default='#191919')
 parser.add_argument('--no-pair',action='store_true')
 args=parser.parse_args()
 d,labels,meta=analyze_input(args.input,args.side,args.fabric)
 result={'warning':'Source-only hue/material and digital mixture hypotheses; no physical form count, no auto-removal, no pricing.',
         'proxy_dimensions': [meta['w'],meta['h']], 'ranking':rank_source(d,labels,meta),
         'mixtures':None if args.no_pair else source_mixture_probes(d,labels,meta),
         'physical_form_count':None,'automatic_removal_allowed':False}
 with args.out.open('x') as out:json.dump(result,out,indent=2,ensure_ascii=False,allow_nan=False);out.write('\n')

if __name__=='__main__':main()
