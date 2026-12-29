"""Offline same-hue source-material axis evidence, never a form count.
Dual encoded/linear chromatic direction comparisons use local opaque interiors
and heldout spatial blocks. No raw image or mask is written.
"""
import argparse,json,importlib.util
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
spec=importlib.util.spec_from_file_location('lm',Path(__file__).with_name('check-screen-local-materials.py'));lm=importlib.util.module_from_spec(spec);spec.loader.exec_module(lm)

def rgba_load(file,side):
 with Image.open(file) as native:
  if np.prod(native.size)>110_000_000 or max(native.size)>16000:raise ValueError('oversized source for offline diagnostic')
  im=native.convert('RGBA');im.thumbnail((side,side),Image.Resampling.LANCZOS);return np.asarray(im,dtype=float)/255

def chromavec(rgb,linear=False):
 c=lm.linear(rgb) if linear else rgb;return c-c.mean(-1,keepdims=True)
def direction(v):
 n=np.linalg.norm(v,axis=-1);u=v/np.maximum(n[...,None],1e-8);a=np.mean(u,axis=0);return a/max(1e-8,np.linalg.norm(a))
def ang(v,a):
 n=np.linalg.norm(v,axis=-1);return np.degrees(np.arccos(np.clip(v@a/np.maximum(n,1e-8),-1,1)))
def summarize(x):return [round(float(np.mean(x)),2),round(float(np.quantile(x,.5)),2),round(float(np.quantile(x,.95)),2)]
def pair(a,mods):
 f=lm.features(a[...,:3]);L,C,H,S=f;h,w=L.shape;yy,xx=np.indices((h,w));dist=[lm.mode_distance(H,S,m) for m in mods];own=np.argmin(dist,axis=0);masks=[lm.select_material(a,m,f)&(own==i) for i,m in enumerate(mods)];
 # Local directional proof confined to coherent opaque interiors. Avoid
 # boundary RGB blends from resizing, use same source-only masks throughout.
 core=[ndi.binary_erosion(m,iterations=1) for m in masks];n=[int(x.sum()) for x in core]
 if min(n)<40:return {'reason':'too-small-core','core':n,'separateDigitalAxesEvidence':False,'physicalInkCountCertified':False}
 hist=[np.bincount(np.minimum(19,(L[x]/5).astype(int)),minlength=20)/x.sum() for x in core];common=float(np.minimum(*hist).sum());shared=(hist[0]>=.025)&(hist[1]>=.025);sharedmask=shared[np.minimum(19,(L/5).astype(int))];matched=[x&sharedmask for x in core];matchedN=[int(x.sum()) for x in matched]
 if min(matchedN)<40:matched=core
 label=np.zeros((h,w),np.uint8);label[masks[0]]=1;label[masks[1]]=2
 neutral=(a[...,3]>.95)&(L<24)&(C<12)
 # Positive opposed material observations across a narrow fully opaque
 # neutral separator. This can support two authored visual regions but not
 # two physical inks: see the exact-pixel synthetic counterexample.
 direct=set();bridged=set();maxgap=max(2,min(6,round(max(h,w)/128)))
 for dy,dx in [(0,1),(0,-1),(1,0),(-1,0),(1,1),(1,-1),(-1,1),(-1,-1)]:
  y,x=np.nonzero(label==1)
  for gap in range(maxgap+1):
   y2=y+(gap+1)*dy;x2=x+(gap+1)*dx;ok=(y2>=0)&(y2<h)&(x2>=0)&(x2<w);q=np.flatnonzero(ok)
   if len(q)==0:continue
   q=q[(label[y2[q],x2[q]]==2)&(np.abs(L[y[q],x[q]]-L[y2[q],x2[q]])<=19)&(np.abs(C[y[q],x[q]]-C[y2[q],x2[q]])>=18)]
   if gap:
    for k in range(1,gap+1):q=q[neutral[y[q]+k*dy,x[q]+k*dx]]
   target=direct if gap==0 else bridged
   target.update(zip(y[q].tolist(),x[q].tolist()))
 block=max(16,round(max(h,w)/12.8));fold=((xx//block+3*(yy//block))%4);results={}
 for space in ['encoded','linear']:
  V=chromavec(a[...,:3],space=='linear');joint=[[],[]];separate=[[],[]];angles=[];foldstats=[]
  for k in range(4):
   train=[V[m&(fold!=k)] for m in matched];test=[V[m&(fold==k)] for m in matched]
   if min(map(len,train+test))<12:continue
   axis=[direction(v) for v in train];jointaxis=axis[0]+axis[1];jointaxis/=max(1e-8,np.linalg.norm(jointaxis));angles.append(float(np.degrees(np.arccos(np.clip(axis[0]@axis[1],-1,1)))))
   for i in range(2):joint[i].append(ang(test[i],jointaxis));separate[i].append(ang(test[i],axis[i]))
  if angles:
   results[space]={'axisAngleFold':np.round(angles,2).tolist(),'jointAngularErrorMean_p50_p95':[summarize(np.concatenate(x)) for x in joint],'separateAngularErrorMean_p50_p95':[summarize(np.concatenate(x)) for x in separate]}
 connected=[]
 for m in core:
  lab,_=ndi.label(m);sizes=np.bincount(lab.ravel())[1:];connected.append(round(float(sizes.max(initial=0)/max(1,m.sum())),3))
 margin={k:round(min(v['axisAngleFold'])-sum(r[2] for r in v['separateAngularErrorMean_p50_p95']),2) for k,v in results.items()}
 proof=bool(len(results)==2 and all(len(v['axisAngleFold'])==4 for v in results.values()) and all(z>2 for z in margin.values()) and common>=.12 and int(shared.sum())>=2 and min(matchedN)>=100)
 return {'core':n,'separationMarginDegrees':margin,'separateDigitalAxesEvidence':proof,'largestCoreFraction':connected,'commonLightnessMass':round(common,3),'matchedLightnessBands':int(shared.sum()),'matchedCoreSamples':matchedN,'directHardContact':len(direct),'acrossNeutralHardContact':len(bridged),'maxSeparatorPixels':maxgap,'axis':results,'physicalInkCountCertified':False}

def analyze(a):
 modes=lm.material_modes(a,12)['modes'];out={'modes':[{k:m[k] for k in ['hue','strength','source_support_samples','mean_source_rgb']} for m in modes],'pairs':[],'physical_form_count':None}
 for i,m in enumerate(modes):
  for j,n in enumerate(modes[i+1:],i+1):
   dh=abs((m['hue']-n['hue']+180)%360-180);ds=abs(m['strength']-n['strength'])
   if dh<=30 and ds>=1.5:out['pairs'].append({'pair':[i,j],'hueDiff':round(dh,2),'strengthDiff':round(ds,2),**pair(a,[m,n])})
 return out

def synthetic(kind):
 h,w=240,300;yy,xx=np.indices((h,w));rng=np.random.default_rng(413);u=np.clip(.53+.22*np.sin(xx*.10+yy*.07)+.13*np.cos(yy*.13)+(rng.random((h,w))-.5)*.12,.1,.95)
 # Neutral-mixing geometry: two authored material patches OR one pigment
 # presented as two independently masked tint regions can be identical RGB.
 vivid=np.array([.92,.56,.11]);muted=np.array([.82,.70,.52]);
 if kind in ('one-axis','one-axis-authored'):
  # Authored opaque muted RGB versus one vivid ink mixed with a neutral
  # endpoint: mathematically the same encoded color, including outline.
  if kind=='one-axis':
   neutral=(.50-.34*vivid.mean())/.66;muted=.34*vivid+.66*neutral
  else:muted=np.array([.50,.50,.50])+.34*(vivid-vivid.mean())
 if kind=='one-axis-linear':
  q=lm.linear(vivid);muted=np.array([.30,.30,.30])+.34*(q-q.mean())
 if kind=='different-axis':muted=np.array([.80,.72,.54])
 out=np.ones((h,w,4));out[...,:3]=np.where((xx<w//2)[...,None],vivid,muted)*(.57+.43*u[...,None])
 if kind=='one-axis-linear':out[...,:3]=lm.srgb(np.where((xx<w//2)[...,None],lm.linear(vivid),muted)*(.57+.43*u[...,None]))
 # A dark, opaque contour with no directly touching same-hue areas.
 out[np.abs(xx-w//2)<=1,:3]=.015
 if kind=='smooth-single':out[...,:3]=(vivid-vivid.mean())*(xx/w)[...,None]+(.43+.2*u[...,None]);out[...,:3]=np.clip(out[...,:3],0,1)
 return out

def main():
 cli=argparse.ArgumentParser(description=__doc__)
 cli.add_argument('--input',type=Path,help='local original raster or labeled source proxy')
 cli.add_argument('--sizes',nargs='+',type=int,choices=(256,512,768),default=[256,512,768])
 cli.add_argument('--synthetic',action='store_true',help='run independent synthetic controls instead of a source file')
 cli.add_argument('--out',type=Path,required=True,help='aggregate JSON; no source paths or pixels are written')
 args=cli.parse_args()
 if bool(args.input)==args.synthetic:cli.error('specify exactly one of --input or --synthetic')
 if args.synthetic:
  r={kind:analyze(synthetic(kind)) for kind in ['one-axis','one-axis-linear','different-axis','smooth-single']}
  a=np.round(255*synthetic('one-axis')).astype(np.uint8);b=np.round(255*synthetic('one-axis-authored')).astype(np.uint8)
  r['identifiability']={'identicalSourceBytes':bool(np.array_equal(a,b)),'meaning':'RGB cannot reveal which manufacturing history authored it; material geometry is not a physical count'}
 else:r={str(side):analyze(rgba_load(args.input,side)) for side in args.sizes}
 args.out.parent.mkdir(parents=True,exist_ok=True);args.out.write_text(json.dumps(r,indent=2));print('aggregate written; no ink-count certification')
if __name__=='__main__':main()
