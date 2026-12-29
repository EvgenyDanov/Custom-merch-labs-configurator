"""Optional offline analysis of source-only neutral overlap experiment.
Summary uses actual reference masks only after inference. Prior sensitivity
uses known recipe count as an evaluation oracle, not inferred production ink.
"""
from pathlib import Path
import argparse,importlib.util,json,sys
import numpy as np
from scipy.optimize import lsq_linear,minimize
spec=importlib.util.spec_from_file_location('neutral_overlap',Path(__file__).with_name('check-screen-neutral-overlap-adaptation.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
compose,role_density,ROLES,P0,T,assignment,inspect,lin,enc,hist,metrics,load_public,load_private,REFERENCE_RECIPES=(getattr(m,n) for n in ('compose','role_density','ROLES','P0','T','assignment','inspect','lin','enc','hist','metrics','load_public','load_private','REFERENCE_RECIPES'))
def basis(d,sub):
 p=np.cumprod((1-d)[:,::-1],axis=1)[:,::-1];return np.column_stack([d[:,:-1]*p[:,1:],d[:,-1]]),lin(sub)*p[:,0]
def densities(recipe,p,t):return np.stack([role_density(r,t,p[i*4:i*4+4]) for i,r in enumerate(recipe)],1)
def anchors(d,sub,t,weights,recipe):
 X,B=basis(d,sub);w=np.sqrt(weights);lo=[];hi=[]
 for r in recipe:
  low,high={'K':(0,.15),'G':(.10,.70),'M':(.20,.92),'L':(.35,.95),'W':(.75,1.),'H':(.80,1.)}[r];lo.append(lin(low));hi.append(lin(high))
 return lsq_linear(X*w[:,None],(lin(t)-B)*w,bounds=(lo,hi),max_iter=40).x

def recon(d,sub,a):X,B=basis(d,sub);return enc(X@a+B)
def run(n):
 j=load_public(n) if n in ['Face','Panther','Propeller','Terminator'] else load_private(n);t,v,w,ev=inspect(j['rgb'],j['alpha']);yy,xx=np.indices(t.shape);fold=((yy*4//t.shape[0]+2*(xx*4//t.shape[1]))%4);ef=j['evalfold'] if j['evalfold'] is not None else fold;et=j['evalrgb']@np.array([.2126,.7152,.0722]);recipe=REFERENCE_RECIPES[n];count=len(recipe);p0=np.tile(P0,count);result=[]
 for k in range(4):
  tr=hist(t,w,v&(fold!=k));te=hist(t,w,v&(fold==k));m=j['refvalid']&(ef==k);ref=j['ref'][m];x=et[m]
  for mode in ['fixed','small-levels']:
   if mode=='fixed':p=p0
   else:
    # Strict prior: limited offset, range, gamma, strength; source-only.
    # Refit virtual endpoints on train source in each objective evaluation.
    bounds=list(zip(np.tile([-.05,.90,.80,.85],count),np.tile([.05,1.10,1.20,1.15],count)))
    def obj(p):
     d=densities(recipe,p,T);a=anchors(d,j['sub'],T,tr,recipe);y=recon(d,j['sub'],a);return float(np.sum(tr*np.abs(y-T)*255)+.5*np.sum(((p-p0)/np.tile([.05,.10,.20,.15],count))**2))
    p=minimize(obj,p0,method='L-BFGS-B',bounds=bounds,options={'maxiter':35,'ftol':1e-6,'maxls':12}).x
   d=densities(recipe,p,T);a=anchors(d,j['sub'],T,tr,recipe);y=recon(d,j['sub'],a);pred=densities(recipe,p,x);result.append({'fold':k,'mode':mode,'rgbMAE':float(np.sum(te*np.abs(y-T))*255),'maskMAE':assignment(pred,ref),'virtualAnchors':enc(a).tolist(),'parameters':p.tolist()})
 return result

def summarize(r):
    o={}
    for n,row in r.items():
     if not row['folds']:continue
     j=load_public(n) if n in ['Face','Panther','Propeller','Terminator'] else load_private(n);t,v,w,e=inspect(j['rgb'],j['alpha']);yy,xx=np.indices(t.shape);fold=((yy*4//t.shape[0]+2*(xx*4//t.shape[1]))%4);ef=j['evalfold'] if j['evalfold'] is not None else fold;et=j['evalrgb']@np.array([.2126,.7152,.0722]);pall=[];rall=[];weights=[];risk=[];count_sens=[]
     for f in row['folds']:
      k=f['fold'];m=j['refvalid']&(ef==k);x=et[m];ref=j['ref'][m];recipe=tuple(f['recipe']);p=np.array(f['params']);y,pred,loss,_=compose(x,recipe,p,j['sub']);pall.append((pred>.10).sum(1));rall.append((ref>.10).sum(1));weights.append(m.sum())
      te=hist(t,w,v&(fold==k));risk.append({str((a,g)):metrics(recipe,p,j['sub'],te,a,g)['risk8'] for a,g in [(.07,1),(.1,1),(.14,1),(.07,1.25),(.1,1.25),(.14,1.25)]})
      count_sens.append({str(c):len(min([q for q in f['candidateTrain'] if q['used']],key=lambda q:q['objective']+(c-.5)*len(q['recipe']))['recipe']) for c in [.25,.5,.75,1,1.5,2.]})
     pp=np.concatenate(pall);rr=np.concatenate(rall);o[n]={'counts':[len(f['recipe']) for f in row['folds']],'referenceCount':row['referenceCount'],'sourceEligible':row['sourceEvidence']['eligible'],'heldoutRgbMAE8':float(np.mean([f['heldout']['mae8'] for f in row['folds']])),'heldoutRisk8':float(np.mean([f['heldout']['risk8'] for f in row['folds']])),'heldoutMaskMAE8':float(np.mean([f['referenceMask']['mae8'] for f in row['folds']])),'fixedRecipeMaskMAE8':float(np.mean([f['fixedPublicShapeWithReferenceCount']['mae8'] for f in row['folds']])),'overlapRef2plus':float(np.mean(rr>=2)),'overlapPred2plus':float(np.mean(pp>=2)),'meanChannelsRef':float(rr.mean()),'meanChannelsPred':float(pp.mean()),'riskSensitivity':risk,'formCostSensitivity':count_sens};print(n,{k:v for k,v in o[n].items() if k not in ['riskSensitivity','formCostSensitivity']})
    return o

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--magic-dir',type=Path);p.add_argument('--private-registration',type=Path);p.add_argument('--input',type=Path,help='source-adaptation result JSON for summary');p.add_argument('--prior-sensitivity',action='store_true');p.add_argument('--jobs',nargs='*',choices=list(REFERENCE_RECIPES));p.add_argument('--out',required=True,type=Path);a=p.parse_args();m.D=a.magic_dir;m.PRIVATE=a.private_registration
    if a.prior_sensitivity:
        names=a.jobs or ([x for x in ('Face','Panther')] if a.magic_dir else [])+([x for x in ('scotch','mozart','attack')] if a.private_registration else [])
        if not names:p.error('input directory or private registration required')
        o={}
        for n in names:o[n]=run(n);print(n,[(mode,round(float(np.mean([f['rgbMAE'] for f in o[n] if f['mode']==mode])),2),round(float(np.mean([f['maskMAE']['mae8'] for f in o[n] if f['mode']==mode])),2)) for mode in ('fixed','small-levels')],flush=True)
    else:
        if not a.input:p.error('--input required for summary')
        o=summarize(json.loads(a.input.read_text()))
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(o,indent=2))
if __name__=='__main__':main()
