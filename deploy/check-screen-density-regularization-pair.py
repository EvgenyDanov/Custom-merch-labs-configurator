#!/usr/bin/env python3
"""Frozen-source paired diagnostic regularization. No support expansion/count.

Source fit and solve precede optional reference-role matching. Requires scipy.
The graph only operates within EACH frozen accepted model support. Exact
plateau pixels and agreement/low-residual source witnesses are anchored.
"""
import argparse, importlib.util, json
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from scipy.sparse import coo_matrix,diags
from scipy.sparse.linalg import spsolve
from scipy.stats import spearmanr
s=importlib.util.spec_from_file_location('fields',Path(__file__).with_name('check-screen-local-mixture-fields.py'))
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)


def smooth(rgb,pred,target,consensus,model):
    p=pred[model];h=p['field'][...,:2];domain=p['support'];n=int(domain.sum())
    out=h.copy()
    if n==0:return out,0
    # Frozen support is the domain: connected source corridor with accepted
    # residual/improvement and both densities >.25. No new points, including
    # unsupported intermediate pixels and exact independent accent islands.
    loc=np.full(domain.shape,-1);loc[domain]=np.arange(n)
    rgbd=rgb[domain];hd=h[domain]
    delta=np.abs(pred['linear']['field'][...,:2]-pred['sRGB']['field'][...,:2]).mean(-1)
    exact=np.maximum.reduce([ndi.maximum_filter(rgb[...,k],5)-ndi.minimum_filter(rgb[...,k],5) for k in range(3)])<=1.05/255
    pins=(exact|(consensus&(p['error']<=2)&(p['single_error']-p['error']>=10)&(delta<=.1)))[domain]
    c=(1/(1+(p['error']/2)**2))[domain]*(.25+.75*np.clip((p['single_error']-p['error'])/10,0,1)[domain])
    # Use same regularizer constants as prior synthetic check; do not fit
    # any reference plate error or adjust per job.
    a=[];b=[]
    for X,Y in [(loc[:-1],loc[1:]),(loc[:,:-1],loc[:,1:])]:
        adj=(X>=0)&(Y>=0);a.extend(X[adj]);b.extend(Y[adj])
    a=np.asarray(a,dtype=int);b=np.asarray(b,dtype=int)
    dist=np.linalg.norm(rgbd[a]-rgbd[b],axis=1);w=np.exp(-(dist/.09)**2);w[dist>.25]=0
    W=coo_matrix((np.r_[w,w],(np.r_[a,b],np.r_[b,a])),shape=(n,n)).tocsr()
    M=(diags(c+1e-8)+1.5*(diags(np.asarray(W.sum(1)).ravel())-W)).tocsr()
    free=np.flatnonzero(~pins);fixed=np.flatnonzero(pins);u=hd.copy()
    if free.size:
        rhs=c[:,None]*hd
        u[free]=spsolve(M[free][:,free],rhs[free]-M[free][:,fixed]@hd[fixed])
    out[domain]=np.clip(u,0,1)
    assert np.array_equal(out[~domain],h[~domain]);assert (out[domain]>.25-1e-6).all()
    return out,int(pins.sum())


def adjacent_jump(F,support):
    jumps=[]
    for ax in (0,1):
        a=np.take(support,range(support.shape[ax]-1),axis=ax)&np.take(support,range(1,support.shape[ax]),axis=ax)
        jumps.extend(np.linalg.norm(np.diff(F,axis=ax),axis=-1)[a])
    return float(np.quantile(jumps,.95)) if jumps else None


def residual(rgb,a,b,field,shade,mask,linear):
    if not mask.any():return None
    A=np.asarray(a)/255;B=np.asarray(b)/255
    if linear:A=m.m.linear(A);B=m.m.linear(B)
    v=(1-field[mask,:1]*(1-A))*(1-field[mask,1:2]*(1-B))*shade[mask,None]
    if linear:v=m.m.srgb(v)
    e=np.linalg.norm(m.m.lab_rgb(v)-m.m.lab_rgb(rgb[mask]),axis=-1)
    return {'mean':float(e.mean()),'p95':float(np.quantile(e,.95))}


def eval_density(y,F,mask):
    if not mask.any():return None
    z=y[mask];x=F[mask];rank=[]
    for i in range(2):
        r=spearmanr(z[:,i],x[:,i]).statistic if np.std(z[:,i])>0 and np.std(x[:,i])>0 else None
        rank.append(None if r is None or not np.isfinite(r) else float(r))
    return {'mae':[float(q) for q in np.abs(z-x).mean(0)],'rmse':[float(q) for q in np.sqrt(np.mean((z-x)**2,axis=0))],'rank':rank}


def run_job(job):
    z=np.load(job['npz'],allow_pickle=False);rgb=z[job.get('rgb_key','rgb')].astype(np.float32)
    roi=z['source_roi'] if 'source_roi' in z.files else np.ones(rgb.shape[:2],bool)
    visible=(z['alpha']>.95)&roi
    yy=np.linspace(0,rgb.shape[0]-1,max(1,round(rgb.shape[0]*min(1,512/max(rgb.shape[:2]))))).round().astype(int)
    xx=np.linspace(0,rgb.shape[1]-1,max(1,round(rgb.shape[1]*min(1,512/max(rgb.shape[:2]))))).round().astype(int)
    idx=np.ix_(yy,xx);rgb=rgb[idx];visible=visible[idx]
    candidates=json.loads(Path(job['source_candidates']).read_text())['candidates'];rows=[]
    for a,b in m.source_pairs(rgb,visible,candidates):
        p=m.pair_field(rgb,visible,a,b)
        if p is None:continue
        row,pred,target,cons=p
        # All fitting/regularization complete before reading reference metadata.
        fields={model:smooth(rgb,pred,target,cons,model) for model in pred}
        result={'a':row['a'],'b':row['b'],'frozen_hypothesis':row['local_constructive_hypothesis'],'consensus_pixels':int(cons.sum()),'target_pixels':int(target.sum()),'models':{}}
        indices=m.match_pair(a,b,job.get('reference_channels',[]))
        if indices is not None:
            y=z['masks'][idx][...,indices];active=z['active'][idx]&visible;yg=(y>.1).all(-1)
            result['reference_indices']=indices;result['consensus_overlap_precision']=float(yg[cons&active].mean()) if (cons&active).any() else None
        for model,prediction in pred.items():
            raw=prediction['field'][...,:2];new,pins=fields[model];support=prediction['support'];shade=prediction['field'][...,2]
            rr={'support_pixels':int(support.sum()),'fixed_pixels':pins,'before_jump':adjacent_jump(raw,support),'after_jump':adjacent_jump(new,support),
                'before_DE':residual(rgb,a,b,raw,shade,support,model=='linear'),'after_DE':residual(rgb,a,b,new,shade,support,model=='linear'),
                'support_expansion_pixels':int(((new>.25).all(-1)&~(raw>.25).all(-1)).sum())}
            if indices is not None:
                mm=support&active;rr['density_before']=eval_density(y,raw,mm);rr['density_after']=eval_density(y,new,mm)
                rr['overlap_precision']=float(yg[mm].mean()) if mm.any() else None
                rr['target_overlap_recall']=float((yg&mm).sum()/max(1,(yg&target&active).sum()))
            result['models'][model]=rr
        rows.append(result)
    return {'id':job['id'],'pairs':rows}


def main():
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('--manifest',type=Path,required=True);a.add_argument('--out',type=Path,required=True);args=a.parse_args()
    result=[]
    for job in json.loads(args.manifest.read_text()):
        result.append(run_job(job));print(job['id'],len(result[-1]['pairs']),flush=True)
    args.out.write_text(json.dumps({'scope':'digital diagnostic only, frozen support, no ink removal or count','jobs':result},indent=2,allow_nan=False)+'\n')
if __name__=='__main__':main()
