#!/usr/bin/env python3
"""Offline transfer test of independent chromatic-density filters.

Uses native co-registered source RGB, explicitly selected reference density
channels, and declared display RGB/HSB or literal hue names. No hue is
estimated from a held-out plate. Source ROI and alpha define visible samples;
reference union is reported only as a secondary evaluation cohort. Whole-job
and whole-provider holdouts train all filter coefficients without that holdout.
Outputs aggregate metrics and an optional diagnostic full-cohort basis fit.
Never emits source pixels, reconstructed masks, pricing or physical form counts.
Requires NumPy and SciPy.
"""
import argparse
import json,colorsys
from pathlib import Path
import numpy as np
from scipy.optimize import nnls
from scipy import ndimage as ndi

def lab(rgb):
 x=np.asarray(rgb,dtype=np.float32);x=np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
 v=x@np.array([[.4124564,.2126729,.0193339],[.3575761,.7151522,.1191920],[.1804375,.0721750,.9503041]],np.float32);v/=np.array([.95047,1,1.08883],np.float32)
 f=np.where(v>(6/29)**3,np.cbrt(v),v*841/108+4/29)
 return np.stack((f[...,1]*116-16,500*(f[...,0]-f[...,1]),200*(f[...,1]-f[...,2])),axis=-1)

def linear(x):return np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
def chroma_vec(x):return x-x.mean(-1,keepdims=True)
def unit(x):
 a=chroma_vec(x);return a/max(1e-8,np.linalg.norm(a))
def hue(rgb):
 r,g,b=np.moveaxis(rgb,-1,0);mx=rgb.max(-1);mn=rgb.min(-1);c=mx-mn
 h=np.select([mx==r,mx==g,mx==b],[(g-b)/np.maximum(c,1e-8),(b-r)/np.maximum(c,1e-8)+2,(r-g)/np.maximum(c,1e-8)+4])
 return h/6%1, c/np.maximum(mx,1e-8),mx,c
def angle(h,t):return np.abs((h-t+.5)%1-.5)*2
def kernels(x,centers,w):return [np.maximum(0,1-np.abs(x-c)/w) for c in centers]
def pack(z,idx):return np.stack([np.broadcast_to(x,idx.shape)[idx] for x in z],axis=1).astype(np.float32)
def weighted_mean(x,a,sigma):
 return ndi.gaussian_filter(x*a,sigma)/np.maximum(1e-4,ndi.gaussian_filter(a,sigma))

def mats(rgb,alpha,idx,channel):
 h,s,v,c=hue(rgb);q=lab(rgb);L=q[...,0]/100;C=np.hypot(q[...,1],q[...,2])/100;H=np.arctan2(q[...,2],q[...,1])/(2*np.pi)%1;S=C/np.sqrt(np.maximum(.01,L))*0.9 # normalized C/sqrt(L) at common scale
 target=np.array(channel['display_rgb'],np.float32);th,ts,tv=colorsys.rgb_to_hsv(*target)
 tLab=lab(target[None,:])[0];tH=np.arctan2(tLab[2],tLab[1])/(2*np.pi)%1
 ah=angle(h,th);al=angle(H,tH)
 rawproj=np.maximum(0,np.sum(chroma_vec(rgb)*unit(target),axis=-1))/np.sqrt(2/3)
 linproj=np.maximum(0,np.sum(chroma_vec(linear(rgb))*unit(linear(target)),axis=-1))/np.sqrt(2/3)
 hv=c*np.clip(1-ah/.5,0,1)
 # global stats use source-only visible pixels, never reference union
 va=alpha>0.95
 role=channel['role'];meta=[float(role=='base'),float(role=='shadow'),ts,tv,float(channel['basis']=='declared-hue-name')]
 def stats(x):return [float(x[va].mean()),float(np.quantile(x[va],.9)),float(np.mean(x[va]>.15))]
 # identical role metadata and per-channel occupancy scaling for simple models
 def simple(proj):
  a=kernels(proj,[0,.2,.4,.6,.8,1],.25)
  glob=stats(proj)
  return [*a,*[v*x for v in a for x in [glob[0],glob[2],float(role=='base'),float(role=='shadow'),ts,tv]],*meta,*glob]
 # sophisticated absolute tone and relative chroma basis. Target-independent color
 # coordinates (except direction) plus global source support statistics.
 P=np.clip(C,0,1); N=np.clip(S*.95,0,1.5)
 gated=[np.maximum(0,1-al/w) for w in [.14,.27,.5,1.0]]
 # for near-neutral pixels hue is ill-defined, explicit chromatic strength gates
 tg=kernels(L,[0,.25,.5,.75,1],.35); cg=kernels(P,[0,.2,.4,.6,.8,1],.25)
 # HSB and Lab direction features; role interactions modest
 base=[*meta,*stats(rawproj),*stats(hv),*stats(P)]
 full=[*base,*tg,*cg,*gated,P,N,L,c,s,v,rawproj,linproj,hv,
       *[g*P for g in gated],*[g*N for g in gated],*[g*t for g in gated for t in tg],*[g*p for g in gated for p in cg],
       *[g*P*t for g in gated for t in tg],
       *[g*P*x for g in gated for x in [float(role=='base'),float(role=='shadow'),ts,tv]],
       *[t*p for t in tg for p in cg],*[t*float(role=='base') for t in tg],*[t*float(role=='shadow') for t in tg]]
 # add local context on already-derived source features, alpha-weighted
 local=[]
 for sigma in [1.0,4.0]:
  for x in [rawproj,linproj,hv,gated[1]*P,N,L]:
   smooth=weighted_mean(x,alpha,sigma)
   local.extend([smooth,x-smooth])
 soft=np.clip(C/(C+.12),0,1)
 sg=np.clip(c/(c+.12),0,1)
 # Independent smooth directional gates, no winner normalization. Zero
 # chromatic density at source-neutral points unless a declared base/shadow
 # role supports separate neutral carrier behavior.
 gates=[np.maximum(0,1-ah/w) for w in [.17,.33,.5,.75,1]]+[np.maximum(0,1-al/w) for w in [.17,.33,.5,.75,1]]
 gated=[]
 for g in gates:
  for strength in [C,c,soft,sg]:
   gated.append(g*strength)
  for t in tg:
   gated.append(g*soft*t)
  for t in cg:
   gated.append(g*soft*t)
  for v in [ts,tv,1-ts,1-tv,float(role=='base'),float(role=='shadow')]:
   gated.append(g*soft*v)
 # Allow declared chromatic base/shadow carrier to overlap nearly neutral tone.
 gated.extend([t*(1-soft)*float(role=='base') for t in tg]);gated.extend([t*(1-soft)*float(role=='shadow') for t in tg])
 # Local context adds only positive local same-direction witnesses; source-only.
 local_gate=[]
 for sigma in [1.,4.]:
  for g in gates[::2]:
   smooth=weighted_mean(g*soft,alpha,sigma)
   local_gate.extend([smooth, smooth*soft, smooth*L, smooth*(1-L)])
 return {'rgb':pack(simple(rawproj),idx),'hsv':pack(simple(hv),idx),'linear':pack(simple(linproj),idx),'tone-color':pack(full,idx),'local':pack(full+local,idx),'soft-hue':pack(gated,idx),'soft-hue-local':pack(gated+local_gate,idx)}

def normal_fit(X,y,w):
 a=np.c_[np.ones(len(X),dtype=np.float32),X].astype(np.float64); w=w.astype(np.float64)
 return (a.T@(a*w[:,None]),a.T@(w*y))
def solve(A,b,mode):
 n=len(b);sd=np.sqrt(np.clip(np.diag(A),1e-8,None));aa=A/(sd[:,None]*sd[None,:]);bb=b/sd
 reg=.015*np.eye(n);reg[0,0]=0
 if mode.startswith('soft-hue'):
  # No free intercept: a chromatic channel needs a positive source-color
  # witness. Fit nonnegative basis coefficients in normalized units.
  A=aa[1:,1:]+reg[1:,1:];B=bb[1:]
  L=np.linalg.cholesky(A)
  beta=nnls(L.T,np.linalg.solve(L,B),maxiter=5000)[0]/sd[1:]
  return np.r_[0,beta]
 beta=np.linalg.solve(aa+reg,bb)/sd
 return beta
def ap(y,p):
 y=y.astype(bool);n=y.sum()
 if not n:return None
 order=np.argsort(-p,kind='stable');a=y[order];pp=p[order]
 # group ties
 end=np.r_[np.flatnonzero(pp[1:]!=pp[:-1]),len(pp)-1];tp=np.cumsum(a)[end];gain=np.diff(np.r_[0,tp]);return float(np.sum(gain*(tp/(end+1)))/n)
def met(y,p):
 p=np.clip(p,0,1);z=y>.10;yp=p>.10;e=np.abs(y-p)
 return {'MAE':255*float(e.mean()),'posMAE':255*float(e[z].mean()) if z.any() else None,'negMAE':255*float(e[~z].mean()) if (~z).any() else None,
         'AP':ap(z,p),'F1':2*float(np.sum(z&yp))/max(1,int(z.sum()+yp.sum())),'support':float(z.mean()),'mean_true':float(y.mean()),'mean_pred':float(p.mean())}
def summarize(rows):
 d={}
 for k in ('MAE','posMAE','negMAE','AP','F1','support','mean_true','mean_pred'):
  v=[r[k] for r in rows if r[k] is not None];d[k]=float(np.mean(v)) if v else None
 return d
def soft_feature_names():
 names=[]
 for scheme in ['HSV','Lab']:
  for width in [.17,.33,.5,.75,1]:
   pre=f'{scheme}.gate{width}'
   names.extend([f'{pre}.{x}' for x in ['LabChroma','RGBChroma','softLabChroma','softRGBChroma']])
   names.extend([f'{pre}.tone{t}' for t in [0,.25,.5,.75,1]])
   names.extend([f'{pre}.chroma{t}' for t in [0,.2,.4,.6,.8,1]])
   names.extend([f'{pre}.{x}' for x in ['targetSat','targetValue','oneMinusSat','oneMinusValue','baseRole','shadowRole']])
 for role in ['base','shadow']:
  names.extend([f'{role}.lowChromaTone{t}' for t in [0,.25,.5,.75,1]])
 return names

def exact_plateau_winners(rgb, visible, channels):
 """Positive literal source-region witness, independent of all reference masks.

 Only suppress a nonwinning *ordinary chromatic* channel in this diagnostic,
 never its tonal/base roles or physical form. No winner density is injected.
 """
 eligible=[ch for ch in channels if ch['role']=='chromatic']
 plateau=np.full(visible.shape,-1,dtype=np.int16)
 if len(eligible)>=2:
  H,_,_,C=hue(rgb)
  dr=np.stack([angle(H,colorsys.rgb_to_hsv(*ch['display_rgb'])[0])*180 for ch in eligible],-1)
  order=np.argsort(dr,axis=-1);dist=np.take_along_axis(dr,order,axis=-1)
  ranges=np.maximum.reduce([ndi.maximum_filter(rgb[...,k],5)-ndi.minimum_filter(rgb[...,k],5) for k in range(3)])
  exact=(ranges<=1.05/255)&(C>.12)&(dist[...,0]<=20)&(dist[...,1]-dist[...,0]>=25)&visible
  for i,ch in enumerate(eligible):
   label,n=ndi.label(exact&(order[...,0]==i),np.ones((3,3)));sizes=np.bincount(label.ravel())
   keep=(sizes[label]>=16)&(label>0)
   plateau[keep]=ch['index']
 return plateau

def analyze(manifest, base, sample_target=16000):
 if not isinstance(manifest,list) or not 2<=len(manifest)<=24:
  raise ValueError('manifest must contain 2..24 independently identified artwork jobs')
 ids=[r['id'] for r in manifest]
 if len(set(ids))!=len(ids) or any(not 1<=len(str(x))<=120 for x in ids):
  raise ValueError('invalid or duplicate artwork job id')
 if sum(len(r['channels']) for r in manifest)*sample_target>480000:
  raise ValueError('diagnostic work bound; lower --samples or use smaller independent corpus')
 records=[]; total_samples=0; cohort=[]
 for job in manifest:
  z=np.load(base/Path(job['npz']),allow_pickle=False)
  rgb=z['rgb'].astype(np.float32);alpha=z['alpha'].astype(np.float32);active=z['active'].astype(bool)
  masks=z['masks']; names=list(z['names'])
  if (rgb.ndim!=3 or rgb.shape[-1]!=3 or max(rgb.shape[:2])>1024 or
      alpha.shape!=rgb.shape[:2] or active.shape!=alpha.shape or masks.shape!=(*alpha.shape,len(names)) or
      any(not np.isfinite(a).all() or a.min()<0 or a.max()>1 for a in [rgb,alpha,masks])):
   raise ValueError('invalid registered normalized source/plate sample')
  roi=z['source_roi'].astype(bool) if 'source_roi' in z.files else np.ones(alpha.shape,bool)
  if roi.shape!=alpha.shape:raise ValueError('source ROI must match source pixel grid')
  active&=(alpha>.95)&roi
  if not 1<=len(job['channels'])<=16:raise ValueError('invalid explicit channel selection')
  selected=set()
  for ch in job['channels']:
   i=ch['index']; c=np.asarray(ch['display_rgb'],dtype=float)
   if (not isinstance(i,int) or i in selected or not 0<=i<len(names) or names[i]!=ch['name'] or
       ch['role'] not in ['chromatic','base','shadow'] or ch['basis'] not in ['declared-display-hsb','declared-display-rgb','declared-hue-name'] or
       c.shape!=(3,) or not np.isfinite(c).all() or c.min()<0 or c.max()>1 or c.max()-c.min()<.05):
    raise ValueError('invalid or unverified chromatic channel metadata')
   selected.add(i)
  visible=(alpha>.95)&roi
  alpha=alpha*roi
  coords=np.argwhere(visible);stride=max(1,len(coords)//sample_target);sub=coords[::stride];idx=np.zeros(active.shape,bool);idx[sub[:,0],sub[:,1]]=True
  if len(sub)<300 or not active[idx].any():raise ValueError('insufficient source/active samples')
  total_samples+=len(sub)*len(job['channels'])
  if total_samples>550000:raise ValueError('sample work bound; lower --samples')
  cohort.append({'id':job['id'],'group':job['group'],'source_grid':list(rgb.shape[:2]),'visible_samples':len(sub),
                 'reference_active_samples':int(active[idx].sum()),'source_roi_supplied':'source_roi' in z.files,
                 'channels':job['channels']})
  print(job['id'],len(sub),flush=True)
  plateau=exact_plateau_winners(rgb,visible,job['channels'])
  plat=plateau[idx]
  for ch in job['channels']:
   y=masks[...,ch['index']][idx].astype(np.float32)
   data=mats(rgb,alpha,idx,ch);w=(1+.8*(y>.1)).astype(np.float32);w/=w.sum()*len(job['channels'])
   sums={k:normal_fit(v,y,w) for k,v in data.items()}
   records.append({'job':job['id'],'group':job['group'],'name':ch['name'],'role':ch['role'],'index':ch['index'],'plateau':plat,'active':active[idx],'y':y,'x':data,'sums':sums})
   print(' ',ch['name'],float(np.mean(y>.1)),flush=True)
 results={}
 for criterion in ['job','group']:
  if len(set(r[criterion] for r in records))<2:continue
  allrows=[];over=[]
  for hold in sorted(set(r[criterion] for r in records)):
   train=[r for r in records if r[criterion]!=hold];test=[r for r in records if r[criterion]==hold]
   betas={}
   for k in train[0]['x']:
    A=sum(r['sums'][k][0] for r in train);b=sum(r['sums'][k][1] for r in train);betas[k]=solve(A,b,k)
   byjob={}
   for r in test:
    P={}
    for k,b in betas.items():
     p=np.clip(r['x'][k]@b[1:]+b[0],0,1);P[k]=p
     allrows.append({'job':r['job'],'group':r['group'],'name':r['name'],'role':r['role'],'role_seen_in_train':any(t['role']==r['role'] for t in train),'model':k,**met(r['y'],p),'active_metrics':met(r['y'][r['active']],p[r['active']])})
    byjob.setdefault(r['job'],[]).append((r,P))
   for j,rs in byjob.items():
    y=np.stack([r['y'] for r,_ in rs],-1)
    if len(rs)<2:continue
    for k in betas:
     p=np.stack([q[k] for _,q in rs],-1);q=p.copy();q[np.arange(len(q))[:,None],np.argsort(q,axis=1)[:,:-1]]=0
     adapt=p.copy();suppressed=np.zeros(p.shape,bool)
     for i,(r,_) in enumerate(rs):
      if r['role']=='chromatic':
       mask=(r['plateau']>=0)&(r['plateau']!=r['index']);adapt[mask,i]=0;suppressed[mask,i]=True
      allrows.append({'job':r['job'],'group':r['group'],'name':r['name'],'role':r['role'],'role_seen_in_train':any(t['role']==r['role'] for t in train),'model':k+'-exclusive',**met(r['y'],q[:,i]),'active_metrics':met(r['y'][r['active']],q[:,i][r['active']])})
     for i,(r,_) in enumerate(rs):
      allrows.append({'job':r['job'],'group':r['group'],'name':r['name'],'role':r['role'],'role_seen_in_train':any(t['role']==r['role'] for t in train),'model':k+'-flat-adaptive',**met(r['y'],adapt[:,i]),'active_metrics':met(r['y'][r['active']],adapt[:,i][r['active']])})
     over.append({'job':j,'model':k,'actual_overlap':float(((y>.1).sum(1)>1).mean()),'pred_overlap':float(((p>.1).sum(1)>1).mean()),'exclusive_overlap':float(((q>.1).sum(1)>1).mean()),'flat_adaptive_overlap':float(((adapt>.1).sum(1)>1).mean()),'flat_plateau_samples':int(np.sum(rs[0][0]['plateau']>=0)), 'actual_positive_samples_removed_by_plateau':int(np.sum((y>.1)&(p>.1)&(adapt<=.1))),'actual_positive_targets_conflicting_plateau':int(np.sum((y>.1)&suppressed)),'false_positive_samples_removed_by_plateau':int(np.sum((y<=.1)&(p>.1)&(adapt<=.1)))})
  summary={}
  for k in sorted(set(r['model'] for r in allrows)):
   v=[r for r in allrows if r['model']==k and r['role']=='chromatic']
   if v:summary[k]={'visible_channel_balanced':summarize(v),'active_channel_balanced':summarize([r['active_metrics'] for r in v]),'channels':len(v)}
  results[criterion]={'rows':allrows,'overlap':over,'ordinary_chromatic_summary':summary}
  for k in sorted(set(r['model'] for r in allrows)):
   v=[r for r in allrows if r['model']==k and r['role']=='chromatic'];print(criterion,k,{q:round(x,3) for q,x in summarize(v).items() if x is not None},flush=True)
 # Frozen full-cohort research coefficients; the holdout results above
 # are the evidence, not this in-sample fit. No role recipe certification.
 k='soft-hue';A=sum(r['sums'][k][0] for r in records);b=sum(r['sums'][k][1] for r in records)
 beta=solve(A,b,k);names=soft_feature_names()
 if len(names)!=len(beta)-1:raise RuntimeError('soft basis coefficient/name mismatch')
 full={'feature_names':names,'coefficients':beta[1:].tolist(),'intercept':float(beta[0]),'ridge_normalized':.015,
       'fit_status':'diagnostic full-cohort fit only; not production-approved',
       'basis_version':'soft-relative-hsv-lab-nonnegative-1'}
 return {'warning':'Digital reference density filter diagnostics; no physical form count or approved screen quote.',
         'physical_form_count':None,'price':None,'cohort':cohort,'total_channel_samples':total_samples,
         'whole_holdouts':results,'soft_hue_full_fit':full}

def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--manifest',type=Path,required=True,help='Local NPZ job/channel provenance manifest')
 parser.add_argument('--out',type=Path,required=True,help='New aggregate JSON report')
 parser.add_argument('--samples',type=int,default=16000,help='Approximate deterministic source-visible samples per channel')
 args=parser.parse_args()
 if not 1000<=args.samples<=20000:parser.error('samples must be 1000..20000')
 manifest=json.loads(args.manifest.read_text())
 result=analyze(manifest,args.manifest.parent,args.samples)
 with args.out.open('x') as out:json.dump(result,out,indent=2,ensure_ascii=False,allow_nan=False);out.write('\n')

if __name__=='__main__':main()
