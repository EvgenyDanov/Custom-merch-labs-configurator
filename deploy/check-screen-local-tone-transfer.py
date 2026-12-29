"""Offline conditional local-tone transfer between opaque source components.
No actual ink count or source changes. Film references, when supplied, are
posthoc evaluation only. Never infer physical pigment sharing from RGB.
"""
import argparse,json,importlib.util
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from PIL import Image
spec=importlib.util.spec_from_file_location('lm',Path(__file__).with_name('check-screen-local-materials.py'));lm=importlib.util.module_from_spec(spec);spec.loader.exec_module(lm)

def load_image(path,size=None):
 with Image.open(path) as native:
  if np.prod(native.size)>110_000_000 or max(native.size)>16000:raise ValueError('oversized source')
  im=native.convert('RGBA')
  if size:im.thumbnail((size,size),Image.Resampling.LANCZOS)
  return np.asarray(im,dtype=float)/255

def native_source(path):
 with np.load(path,allow_pickle=False) as f:
  y,x=np.where(f['source_roi']);sl=np.s_[y.min():y.max()+1,x.min():x.max()+1];out=np.dstack([f['rgb_srgb'][sl],f['alpha'][sl]])
 if out.ndim!=3 or out.shape[-1]!=4 or np.prod(out.shape[:2])>2_000_000:raise ValueError('invalid native source sample')
 return out

def resize_source(a,size):
 im=Image.fromarray(np.uint8(np.round(a*255).clip(0,255)),'RGBA');im.thumbnail((size,size),Image.Resampling.LANCZOS);return np.asarray(im,dtype=float)/255

def chromavec(rgb,linear=False):
 c=lm.linear(rgb) if linear else rgb;return (c-c.mean(-1,keepdims=True))*255

def spatial_fold(mask):
 yy,xx=np.indices(mask.shape);y,x=np.where(mask);h=max(1,y.max()-y.min()+1);w=max(1,x.max()-x.min()+1);return ((np.clip((yy-y.min())*6//h,0,5)+3*np.clip((xx-x.min())*6//w,0,5))%4)

def fit_curve(v,L,mask):
 # Conditional robust median in fixed L* bins, not a transfer learned from
 # any mask or reference. Require actual overlapping support. No extrapolation.
 idx=np.minimum(19,(L[mask]/5).astype(int));q=v[mask];out={}
 for b in range(20):
  a=idx==b
  if a.sum()>=12:out[b]=np.median(q[a],axis=0)
 return out

def transfer(a,b,L,V):
 fa,fb=spatial_fold(a),spatial_fold(b);bi=np.minimum(19,(L/5).astype(int));own=[];cross=[];component=[];bands=[];fa_n=[]
 for k in range(4):
  ca=fit_curve(V,L,a&(fa!=k));cb=fit_curve(V,L,b&(fb!=k));common=sorted(set(ca)&set(cb));
  if len(common)<3:continue
  # Reciprocal heldout prediction, same bins for own/cross. Cross-component
  # transfer can establish a stable shared DIGITAL tonal trajectory; a
  # source whose underlying ink recipe differs can still look identical.
  for i,(m,fold,ownc,other) in enumerate([(a,fa,ca,cb),(b,fb,cb,ca)]):
   te=m&(fold==k)&np.isin(bi,common);n=int(te.sum());
   if n<24:continue
   rr=V[te];bv=bi[te];u=np.stack([ownc[z] for z in bv]);z=np.stack([other[z] for z in bv]);own.append(np.linalg.norm(rr-u,axis=-1));cross.append(np.linalg.norm(rr-z,axis=-1));component.extend([i]*n);bands.append(len(common));fa_n.append(n)
 if not own:return {'validDirections':0,'physicalInkCountCertified':False}
 oo=np.concatenate(own);cc=np.concatenate(cross);c=np.array(component);ret={'validDirections':len(own),'minCommonBands':min(bands),'samples':len(oo),'ownMean':round(float(oo.mean()),3),'crossMean':round(float(cc.mean()),3),'errorIncrease':round(float(cc.mean()-oo.mean()),3),'ownP95':round(float(np.quantile(oo,.95)),3),'crossP95':round(float(np.quantile(cc,.95)),3),'physicalInkCountCertified':False}
 ret['reciprocal']=[{'samples':int((c==i).sum()),'ownMean':round(float(oo[c==i].mean()),3),'crossMean':round(float(cc[c==i].mean()),3)} if np.any(c==i) else None for i in [0,1]]
 return ret

def components(mask):
 # Connected source mode before erosion; use strict opaque interior samples,
 # preserve gaps and separate actual source material labels. No dilation
 # across neutral/colored boundaries or alpha; source fragments may miss.
 lab,_=ndi.label(mask,np.ones((3,3)));cores=ndi.binary_erosion(mask,iterations=1);counts=np.bincount(lab[cores]);
 if len(counts):counts[0]=0
 order=np.argsort(counts)[::-1];res=[]
 for i in order:
  if i and counts[i]>=100 and len(res)<3:res.append((lab==i)&cores)
 return res

def source_materials(a,neutral_fallback=False):
 f=lm.features(a[...,:3]);L,C,H,S=f;modes=lm.material_modes(a,12)['modes'];
 if not modes or neutral_fallback:
  # The source near-neutral region is a diagnostic group only. No output
  # pixel gets removed or converted, especially standalone white/accents.
  masks=[(a[...,3]>.95)&(L>=10)&(L<=90)&(C<15)];modes=[{'hue':None,'strength':None,'mean_source_rgb':None,'source_support_samples':int(masks[0].sum())}]
 else:
  ds=np.stack([lm.mode_distance(H,S,m) for m in modes]);own=np.argmin(ds,axis=0);masks=[lm.select_material(a,m,f)&(own==i) for i,m in enumerate(modes)]
 return f,modes,masks

def analyze(a,neutral_fallback=False):
 f,modes,masks=source_materials(a,neutral_fallback);L=f[0];V=[chromavec(a[...,:3]),chromavec(a[...,:3],True)];groups=[components(m) for m in masks];out={'modes':[{k:m[k] for k in ['hue','strength','source_support_samples','mean_source_rgb']} for m in modes],'components':[[int(x.sum()) for x in c] for c in groups],'within':[],'cross':[],'physical_form_count':None}
 for m,g in enumerate(groups):
  for i in range(len(g)):
   for j in range(i+1,len(g)):
    out['within'].append({'mode':m,'components':[i,j],'encoded':transfer(g[i],g[j],L,V[0]),'linear':transfer(g[i],g[j],L,V[1])})
 for i,m in enumerate(modes):
  for j,n in enumerate(modes[i+1:],i+1):
   if m['hue'] is None or n['hue'] is None:continue
   hd=abs((m['hue']-n['hue']+180)%360-180);ds=abs(m['strength']-n['strength']);
   if hd>30 or ds<1.5 or not groups[i] or not groups[j]:continue
   # Compare both largest individually coherent components and pooled
   # local geometry (union only of individually coherent cores).
   for mode,A,B in [('largest',groups[i][0],groups[j][0]),('pooled',np.logical_or.reduce(groups[i]),np.logical_or.reduce(groups[j]))]:
    e=transfer(A,B,L,V[0]);l=transfer(A,B,L,V[1]);distinct=all(q.get('validDirections',0)==8 and q.get('minCommonBands',0)>=3 and q.get('crossMean',0)>max(2*q.get('ownP95',0),q.get('ownMean',0)+4) for q in (e,l))
    out['cross'].append({'pair':[i,j],'geometry':mode,'hueDiff':round(hd,2),'strengthDiff':round(ds,2),'encoded':e,'linear':l,'distinctDigitalConditionalResponse':distinct,'physicalInkCountCertified':False})
 return out

def synthetic(kind):
 h,w=260,320;yy,xx=np.indices((h,w));rng=np.random.default_rng(413);u=np.clip(.53+.22*np.sin(xx*.10+yy*.07)+.13*np.cos(yy*.13)+(rng.random((h,w))-.5)*.12,.1,.95)
 # Three separate oval regions, independently repeated tone curve. Two
 # different chroma-strength/neutral mixtures at overlapping lightness may
 # be two paints OR the same vivid paint with different neutral support.
 rgb=np.zeros((h,w,4));p=np.array([.92,.56,.11]);q=np.array([.50,.50,.50])+.34*(p-p.mean());
 if kind=='same-pigment-over-neutral-base':q=.34*p+.66*((.50-.34*p.mean())/.66)
 masks=[((xx-cx)/48)**2+((yy-cy)/72)**2<1 for cx,cy in [(58,120),(160,120),(262,120)]]
 for i,mask in enumerate(masks):
  c=p if kind in ['repeated','repeated-with-accents'] or i!=1 else q
  # same local tone response for repeated patches; muted middle patch has
  # a genuinely different digital response but physical history ambiguous.
  rgb[mask,:3]=c*(.46+.54*u[mask,None]);rgb[mask,3]=1
 if kind=='repeated-with-accents':rgb[105:122,145:164]=[1,1,1,1];rgb[127:132,159:164]=[.12,.65,.87,1]
 return rgb


def evaluate_film(a,valid,ref,labels,neutral_fallback,geometry):
 # Source labels and connected components formed without looking at ref.
 # Only now restrict to caller's trusted evaluation support; observed film
 # densities are never used to select source modes or infer their curves.
 f,modes,masks=source_materials(a,neutral_fallback);L=f[0];groups=[[q&valid for q in components(x) if (q&valid).sum()>=100] for x in masks];V=chromavec(a[...,:3]);d={'labels':labels,'referenceGeometry':geometry,'components':[[int(q.sum()) for q in c] for c in groups],'within':[],'cross':[],'physical_form_count':None}
 for i,g in enumerate(groups):
  for j in range(len(g)):
   for k in range(j+1,len(g)):
    x,y=g[j],g[k];d['within'].append({'mode':i,'pair':[j,k],'source':transfer(x,y,L,V),'film':transfer(x,y,L,ref*255),'perPlate':[transfer(x,y,L,ref[...,p:p+1]*255) for p in range(ref.shape[2])]})
 for i,m in enumerate(modes):
  for j,n in enumerate(modes[i+1:],i+1):
   if m['hue'] is None or n['hue'] is None or not groups[i] or not groups[j]:continue
   hd=abs((m['hue']-n['hue']+180)%360-180);ds=abs(m['strength']-n['strength']);
   if hd>30 or ds<1.5:continue
   x,y=groups[i][0],groups[j][0];d['cross'].append({'pair':[i,j],'source':transfer(x,y,L,V),'film':transfer(x,y,L,ref*255),'perPlate':[transfer(x,y,L,ref[...,p:p+1]*255) for p in range(ref.shape[2])]})
 return d

def eval_registered(path,job):
 r=json.loads(path.read_text());j=next(q for q in r['jobs'] if q['id']==job)
 if not all(p['source']=='ref only' and p['polarity']=='black pigment on white background' for p in j['plates']):raise ValueError('requires designer REF plate metadata')
 a=load_image(j['aligned_source']);valid=(np.array(Image.open(j['candidate_region']).convert('L'))>127)&(a[...,3]>.95);ref=np.stack([ndi.gaussian_filter(1-np.array(Image.open(p['file']).convert('L'),float)/255,1.2) for p in j['plates']],axis=-1)
 if valid.shape!=a.shape[:2] or ref.shape[:2]!=valid.shape or np.prod(valid.shape)>2_000_000:raise ValueError('invalid registered evaluation data')
 return evaluate_film(a,valid,ref,[p['title'] for p in j['plates']],False,'approximate REF trusted interior, σ1.2 masks')

def eval_native(path):
 with np.load(path,allow_pickle=False) as f:
  y,x=np.where(f['source_roi']);sl=np.s_[y.min():y.max()+1,x.min():x.max()+1];a=np.dstack([f['rgb_srgb'][sl],f['alpha'][sl]]);valid=f['active'][sl]&(a[...,3]>.95);ref=f['masks'][sl][...,f['selected_indices']];labels=f['selected_roles'].tolist()
 if valid.shape!=a.shape[:2] or ref.shape[:2]!=valid.shape or np.prod(valid.shape)>2_000_000:raise ValueError('invalid native evaluation data')
 return evaluate_film(a,valid,ref,labels,True,'native exact aligned points')

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--input',type=Path);p.add_argument('--native-sample',type=Path);p.add_argument('--registered',type=Path);p.add_argument('--job');p.add_argument('--film-evaluation',action='store_true');p.add_argument('--synthetic',action='store_true');p.add_argument('--neutral-fallback',action='store_true');p.add_argument('--sizes',nargs='+',type=int,choices=(256,512,768),default=[256,512,768]);p.add_argument('--out',required=True,type=Path);a=p.parse_args()
 if sum([bool(a.input),bool(a.native_sample),bool(a.registered),a.synthetic])!=1:p.error('choose exactly one input, native sample, registered manifest, or synthetic')
 if a.registered:
  if not a.job:p.error('--registered requires --job')
  r=eval_registered(a.registered,a.job)
 elif a.synthetic:
  r={kind:analyze(synthetic(kind)) for kind in ['repeated','different-or-same-neutral-base','repeated-with-accents']};x=np.round(synthetic('different-or-same-neutral-base')*255).astype(np.uint8);y=np.round(synthetic('same-pigment-over-neutral-base')*255).astype(np.uint8);r['identifiability']={'identicalSourceBytes':bool(np.array_equal(x,y)),'physical_form_count':None}
 elif a.native_sample:
  if a.film_evaluation:r=eval_native(a.native_sample)
  else:
   src=native_source(a.native_sample);r={str(size):analyze(resize_source(src,size),True) for size in a.sizes}
 else:r={str(size):analyze(load_image(a.input,size),a.neutral_fallback) for size in a.sizes}
 a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(r,indent=2));print('aggregate written; no physical form certification')
if __name__=='__main__':main()
