#!/usr/bin/env python3
"""Evaluate frozen chromatic coefficients on an untouched independent provider.

Explicit declared colors only; no holdout fitting, no mask-based hue selection.
Baseline HSV fit is from the original training cohort only. No raw image output.
"""
import argparse, importlib.util, json, colorsys
from pathlib import Path
import numpy as np
spec=importlib.util.spec_from_file_location('filters',Path(__file__).with_name('check-screen-chromatic-filters.py'))
f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)

def sample(z,n=16000):
 roi=z['source_roi'].astype(bool) if 'source_roi' in z.files else np.ones(z['alpha'].shape,bool)
 alpha=z['alpha']*roi
 visible=alpha>.95
 active=z['active'].astype(bool)&visible
 co=np.argwhere(visible);sub=co[::max(1,len(co)//n)]
 idx=np.zeros(visible.shape,bool);idx[sub[:,0],sub[:,1]]=True
 return alpha,visible,active,idx

def hsv_baseline(train):
 a,b=0,0
 for job in train:
  with np.load(job['npz'],allow_pickle=False) as z:
   alpha,_,_,idx=sample(z)
   for ch in job['channels']:
    assert str(z['names'][ch['index']])==ch['name']
    y=z['masks'][...,ch['index']][idx].astype(np.float32)
    X=f.mats(z['rgb'],alpha,idx,ch)['hsv']
    w=(1+.8*(y>.1)).astype(np.float32);w/=w.sum()*len(job['channels'])
    A,B=f.normal_fit(X,y,w); a+=A;b+=B
 return f.solve(a,b,'hsv')

def new_channels(job):
 lookup=job['spotMetadata'];ch=[]
 for i,sp in enumerate(lookup['display']):
  if i not in ({2,3} if job['id']=='Butterfly' else {3,4,5,6}):continue
  raw=[x/65535 for x in sp['rawColor16'][:3]]
  b='declared-display-hsb' if sp['colorSpace']==1 else 'declared-display-rgb' if sp['colorSpace']==0 else 'declared-hue-name'
  v=colorsys.hsv_to_rgb(*raw) if sp['colorSpace']==1 else raw if sp['colorSpace']==0 else (1,1,0)
  assert sp['colorSpace'] in (0,1) or (job['id']=='Butterfly' and i==3 and lookup['names'][i].startswith('Yellow'))
  ch.append(dict(index=i,name=lookup['names'][i],display_rgb=list(v),role='chromatic',basis=b))
 return ch

def evaluate(z,rgb,ch,beta,hsv,job_id):
 alpha,visible,active,idx=sample(z)
 plateau=f.exact_plateau_winners(rgb,visible,ch)[idx]; act=active[idx]
 yy=[];pp={k:[] for k in ['hsv','soft-hue','soft-hue-flat-adaptive','soft-hue-exclusive']}
 for c in ch:
  assert str(z['names'][c['index']])==c['name']
  y=z['masks'][...,c['index']][idx]; xx=f.mats(rgb,alpha,idx,c)
  p=np.clip(xx['soft-hue']@beta,0,1)
  a=p.copy();a[(plateau>=0)&(plateau!=c['index'])]=0
  pp['hsv'].append(np.clip(xx['hsv']@hsv[1:]+hsv[0],0,1))
  pp['soft-hue'].append(p);pp['soft-hue-flat-adaptive'].append(a);pp['soft-hue-exclusive'].append(p.copy());yy.append(y)
 Y=np.stack(yy,-1)
 P={k:np.stack(v,-1) for k,v in pp.items()}
 ex=P['soft-hue-exclusive'];ex[np.arange(len(ex))[:,None],np.argsort(ex,axis=1)[:,:-1]]=0
 green=None
 if job_id=='Butterfly':
  h,_,v,c=f.hue(rgb[idx]);green=(h>=70/360)&(h<=160/360)&(c>.12)&(v>.2)&act
 rows={}
 for k,p in P.items():
  visible_rows=[f.met(Y[:,i],p[:,i]) for i in range(Y.shape[1])]
  active_rows=[f.met(Y[act,i],p[act,i]) for i in range(Y.shape[1])]
  row={'visible':f.summarize(visible_rows),'active':f.summarize(active_rows),
       'per_channel':{c['name']:{'visible':visible_rows[i],'active':active_rows[i]} for i,c in enumerate(ch)},
       'pred_overlap_visible':float(((p>.1).sum(1)>1).mean()),
       'pred_overlap_active':float(((p[act]>.1).sum(1)>1).mean())}
  if green is not None:
   yg=Y[green];pg=p[green]
   row['green']={'both_predicted':float(((pg>.1).sum(1)>1).mean()),
                 'both_true':float(((yg>.1).sum(1)>1).mean()),'MAE8':255*float(np.abs(yg-pg).mean()),
                 'per_channel':{c['name']:f.met(yg[:,i],pg[:,i]) for i,c in enumerate(ch)}}
  rows[k]=row
 return {'visible_samples':int(idx.sum()),'reference_active_samples':int(act.sum()),
         'green_samples':None if green is None else int(green.sum()),
         'actual_overlap_visible':float(((Y>.1).sum(1)>1).mean()),
         'actual_overlap_active':float(((Y[act]>.1).sum(1)>1).mean()),
         'plateau_samples':int((plateau>=0).sum()),
         'actual_positive_targets_conflicting_plateau':int(np.sum((Y>.1)&(plateau[:,None]>=0)&(plateau[:,None]!=np.array([c['index'] for c in ch])))),
         'actual_positive_predictions_suppressed':int(np.sum((Y>.1)&(P['soft-hue']>.1)&(P['soft-hue-flat-adaptive']<=.1))),
         'false_positive_predictions_suppressed':int(np.sum((Y<=.1)&(P['soft-hue']>.1)&(P['soft-hue-flat-adaptive']<=.1))),
         'models':rows}

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--train-manifest',type=Path,required=True);p.add_argument('--metadata',type=Path,required=True);p.add_argument('--samples-dir',type=Path,required=True);p.add_argument('--frozen',type=Path,default=Path(__file__).with_name('chromatic-filter-coefficients-aggregate.json'));p.add_argument('--out',type=Path,required=True);a=p.parse_args()
 train=json.loads(a.train_manifest.read_text())
 frozen=json.loads(a.frozen.read_text())
 assert set(j['id'] for j in train)==set(j['id'] for j in frozen['cohort'])
 assert all(j['channels']==next(k['channels'] for k in frozen['cohort'] if k['id']==j['id']) for j in train)
 assert all(j['id'] not in ['Butterfly','BobMarley'] and j['group']!='PhotoshopSilkScreen' for j in train)
 assert frozen['soft_hue_full_fit']['feature_names']==f.soft_feature_names()
 beta=np.array(frozen['soft_hue_full_fit']['coefficients']);hsv=hsv_baseline(train)
 out={'physical_form_count':None,'price':None,'holdout_provider':'PhotoshopSilkScreen','frozen_basis':frozen['soft_hue_full_fit']['basis_version'],'HSV_coefficients_training_only':hsv.tolist(),'jobs':[]}
 for job in json.loads(a.metadata.read_text())['jobs']:
  if job['id'] not in ['Butterfly','BobMarley']:continue
  ch=new_channels(job)
  with np.load(a.samples_dir/(job['id']+'-sample.npz'),allow_pickle=False) as z:
   variants={k:evaluate(z,z[k],ch,beta,hsv,job['id']) for k in ['rgb','rgb_srgb','rgb_original_proxy'] if k in z.files}
   out['jobs'].append({'id':job['id'],'channels':ch,'source_variants':variants})
 with a.out.open('x') as q:json.dump(out,q,ensure_ascii=False,indent=2,allow_nan=False);q.write('\n')
if __name__=='__main__':main()
