"""Bounded source-only neutral overlapping role recipe adaptation.
Research diagnostic: no measured ink reflectance/calibration, no press count
confirmation. Source RGB used for fitting; reference densities only scored
outside estimator. Known virtual area reflectance and independent masks are
illustrative approximations, not measured physical opacity/film dot gain.
"""
from pathlib import Path
import argparse
import numpy as np,json,sys,importlib.util,time
from scipy.optimize import minimize,linear_sum_assignment
from scipy import ndimage as ndi
from PIL import Image
HERE=Path(__file__).resolve().parent
D:Path|None=None;PRIVATE:Path|None=None
spec=importlib.util.spec_from_file_location('magic_roles',HERE/'check-screen-tonal-role-curves.py');magic=importlib.util.module_from_spec(spec);spec.loader.exec_module(magic)
BASE=json.loads((HERE/'tonal-role-coefficients-aggregate.json').read_text());Params={k:v['coefficients'] for k,v in BASE['baseRoles'].items()};Params['White']=BASE['cases'][3]['roles']['White']['coefficients'];Params['Highlight']=BASE['cases'][4]['roles']['Highlight']['coefficients']
# Virtual source-gray reflectance anchors, deliberately broad illustrative
# choices based on abstract response peak order, not actual measured inks.
# K dark, G shadow/mid, M light middle, L light gray, H/W white.
ROLES={'K':('Black',.02),'G':('Gray',.38),'M':('Middle tone',.68),'L':('White',.72),'H':('Highlight',1.),'W':('White',1.)}
RECIPES={'light':[('K',),('G','K'),('M','K'),('M','G','K')],
         'dark':[('W',),('W','K'),('W','G'),('W','M','K'),('W','G','K'),('W','M','G','K')],
         'discharge':[('W',),('G','W'),('M','W'),('G','L','H'),('M','G','W')]}
# Physical fabric anchor, not implicit removal of arbitrary printed black.
def lin(t):return np.where(t<=.04045,t/12.92,((t+.055)/1.055)**2.4)
def enc(t):t=np.clip(t,0,1);return np.where(t<=.0031308,12.92*t,1.055*t**(1/2.4)-.055)

def role_density(role,t,p):
    lo,hi,gamma,strength=p;name,anchor=ROLES[role];u=np.clip((t-lo)/(hi-lo),0,1)**gamma
    return np.clip(strength*magic.role_fn(name,u,Params[name]),0,1)

def compose(t,recipe,p,substrate,tail=.10,gain=1):
    dens=np.stack([role_density(r,t,p[i*4:i*4+4]) for i,r in enumerate(recipe)],axis=1)
    values=np.array([lin(ROLES[r][1]) for r in recipe]);before=[];R=np.full_like(t,lin(substrate),dtype=float)
    for i,v in enumerate(values):before.append(R);R=R*(1-dens[:,i])+v*dens[:,i]
    # Failing rare dots/holes: approximate change propagated through later
    # independent layer coverage. This is expected encoded-tone distortion,
    # not a measured risk/ink chemistry model. Use both order orientations.
    remaining=np.cumprod((1-dens)[:,::-1],axis=1)[:,::-1];loss=np.zeros_like(R);impacts=[]
    for i,v in enumerate(values):
        d=dens[:,i];nom1=1-(1-d)**(1/gain);nom2=1-d**(1/gain)
        sparse=np.minimum.reduce([nom1,1-nom1,nom2,1-nom2]);prob=np.maximum(0,1-sparse/tail);closest=(d>=.5).astype(float)
        fac=remaining[:,i+1] if i+1<len(recipe) else 1
        delta=(v-before[i])*(closest-d)*fac
        loss+=np.abs(enc(R+delta)-enc(R))*prob*255
        impacts.append(np.abs(enc(R-(v-before[i])*d*fac)-enc(R))*255)
    return enc(R),dens,loss,np.stack(impacts,axis=1)

def hist(t,weight,where):
    g=np.clip(np.round(t[where]*255),0,255).astype(int);m=np.bincount(g,weights=weight[where],minlength=256);return m/max(1,m.sum())

def inspect(rgb,alpha):
    t=rgb@np.array([.2126,.7152,.0722]);valid=alpha>.94;visible=alpha>.03;chroma=rgb.max(2)-rgb.min(2)
    neutral=float(np.sum(alpha[visible&(chroma<=8/255)]))/max(1,float(alpha[visible].sum()));opaque=float(alpha[valid].sum())/max(1,float(alpha[visible].sum()))
    g=np.clip(np.round(t[valid]*255),0,255).astype(int);bins=np.bincount(g//16,minlength=16) if len(g) else np.zeros(16)
    span=float(np.quantile(t[valid],.95)-np.quantile(t[valid],.05)) if valid.sum() else 0;bands=int(np.count_nonzero(bins>=max(3,len(g)*.004)))
    # Normalized source-only conservative structure signal. Simple alpha,
    # opaque smooth ramps, flat/textured dithering remain outside this path.
    scale=max(.5,max(t.shape)/256);fine=ndi.gaussian_filter(t,.8*scale);mid=ndi.gaussian_filter(t,3*scale);large=ndi.gaussian_filter(t,6*scale)
    local=np.abs(fine-mid);coarse=np.abs(mid-large);inner=ndi.binary_erosion(valid,iterations=max(1,int(round(2*scale))));n=max(1,inner.sum())
    fine_frac=float(np.sum(inner&(local>.012))/n);coarse_frac=float(np.sum(inner&(coarse>.022))/n)
    criterion=neutral>=.995 and opaque>=.90 and bands>=10 and span>=.35 and fine_frac>=.20 and coarse_frac>=.15 and max(t.shape)>=128
    weights=1+2*np.minimum(1,local/.06)
    return t,valid,weights,{'eligible':bool(criterion),'neutral':neutral,'opaque':opaque,'span':span,'bands':bands,'fineFraction':fine_frac,'coarseFraction':coarse_frac}

T=np.arange(256)/255.;P0=np.array([0.,1.,1.,1.]);LO=np.array([-.20,.65,.45,.25]);HI=np.array([.25,1.35,2.4,1.3]);SCALE=np.array([.20,.35,.8,.35])
# Small disclosed regularizer (encoded gray levels), fixed for all jobs.
# No target masks involved in choosing parameters, recipes or role count.
def objective(recipe,sub,weights,cost,tail,gain):
    n=len(recipe);p0=np.tile(P0,n);scale=np.tile(SCALE,n)
    def fun(p):
        y,d,r,_=compose(T,recipe,p,sub,tail,gain);err=(y-T)*255
        return float(np.sum(weights*(np.sqrt(err*err+.04)-.2+r))+.04*np.sum(((p-p0)/scale)**2)+cost*n)
    return fun

def fit(recipe,sub,train,cost=.5,tail=.10,gain=1.):
    n=len(recipe);p0=np.tile(P0,n);bounds=list(zip(np.tile(LO,n),np.tile(HI,n)));fun=objective(recipe,sub,train,cost,tail,gain)
    # One deterministic second start shifts curves modestly, no ref fitting.
    second=p0.copy();second[2::4]=1.25;second[3::4]=.85
    sols=[minimize(fun,z,method='L-BFGS-B',bounds=bounds,options={'maxiter':65,'ftol':1e-7,'maxls':16}) for z in [p0,second]]
    best=min(sols,key=lambda o:o.fun);return best.x,float(best.fun)

def metrics(recipe,p,sub,weights,tail=.10,gain=1,cost=.5):
    y,d,r,impact=compose(T,recipe,p,sub,tail,gain);e=np.abs(y-T)*255;n=len(recipe)
    return {'mae8':float(e@weights),'risk8':float(r@weights),'score':float((e+r)@weights+cost*n),
            'densityMean':(weights@d).tolist(),'opticalImpactMean8':(weights@impact).tolist()}

def select(train,sub,technology,cost=.5,tail=.10,gain=1):
    fam='discharge' if technology=='discharge' else ('light' if sub>=.90 else 'dark');rows=[]
    for recipe in RECIPES[fam]:
        p,score=fit(recipe,sub,train,cost,tail,gain);metrics0=metrics(recipe,p,sub,train,tail,gain,cost)
        # Do not recommend an extra role that is effectively unused. This
        # does not suppress tiny separately authored spots; neutral broad
        # role recipe estimation is only this prototype's scope.
        used=all(a>.005 and i>.06 for a,i in zip(metrics0['densityMean'],metrics0['opticalImpactMean8']))
        rows.append((score,recipe,p,used,metrics0))
    viable=[r for r in rows if r[3]] or rows
    return min(viable,key=lambda x:x[0]),rows

def assignment(pred,ref):
    # Actual masks only here; match role shapes after source inference. Extra
    # or missing mask channels matched to zero, not hidden from the score.
    n=max(pred.shape[1],ref.shape[1]);p=np.pad(pred,((0,0),(0,n-pred.shape[1])));r=np.pad(ref,((0,0),(0,n-ref.shape[1])));M=np.array([[float(np.abs(p[:,i]-r[:,j]).mean()*255) for j in range(n)] for i in range(n)]);ii,jj=linear_sum_assignment(M)
    return {'mae8':float(M[ii,jj].mean()),'match':list(zip(ii.tolist(),jj.tolist())),'perMatchedMAE8':M[ii,jj].tolist()}

def load_public(name):
    if D is None:raise ValueError('--magic-dir required for public PSD samples')
    with np.load(D/f'{name}-sample.npz',allow_pickle=False) as f:
        rgb=f['rgb'].astype(float);alpha=f['alpha'];ref=f['masks'][...,1:];refvalid=f['active']&(alpha>.94);names=list(f['names'][1:])
    if rgb.ndim!=3 or rgb.shape[-1]!=3 or np.prod(rgb.shape[:2])>2_000_000 or alpha.shape!=rgb.shape[:2] or ref.shape[:2]!=rgb.shape[:2] or ref.shape[-1]>16:raise ValueError('invalid public sample dimensions')
    bg=1 if name in ['Face','Panther'] else 0
    return dict(name=name,rgb=rgb,alpha=alpha,sub=bg,tech='plastisol',evalrgb=rgb,evalalpha=alpha,ref=ref,refvalid=refvalid,evalfold=None,names=names)

def warp(a,params,shape,order=1):
    sx,sy,tx,ty=params;return ndi.affine_transform(a,np.diag([1/sy,1/sx]),offset=[-ty/sy,-tx/sx],output_shape=shape,order=order,mode='constant',cval=0,prefilter=False)

def load_private(name):
    if PRIVATE is None:raise ValueError('--private-registration required for technician preview samples')
    rr=json.loads(PRIVATE.read_text());j=next(x for x in rr['jobs'] if x['id']==name)
    if not all(p['source']=='ref only' and p['polarity']=='black pigment on white background' for p in j['plates']):raise ValueError('not identified designer REF preview plates')
    def image(path,mode):
        with Image.open(path) as im:
            if np.prod(im.size)>2_000_000 or max(im.size)>2048:raise ValueError('oversized diagnostic preview')
            return np.array(im.convert(mode),float)/255
    src=image(j['source']['file'],'RGBA');ev=image(j['aligned_source'],'RGBA');safe=image(j['candidate_region'],'L')>.5;ref=np.stack([1-image(p['file'],'L') for p in j['plates']],axis=-1)
    if ev.shape[:2]!=safe.shape or ref.shape[:2]!=safe.shape or ref.shape[-1]>16:raise ValueError('invalid registered diagnostic dimensions')
    # Source inference uses original uncropped source-preview field, NOT
    # reference-derived support/registration. Reference evaluation only uses
    # existing approximate aligned patch mask and warped source fold IDs.
    yy,xx=np.indices(src.shape[:2]);f=((yy*4//src.shape[0]+2*(xx*4//src.shape[1]))%4);ef=warp(f,j['registration']['transform_source_to_ref_xy'],safe.shape,0).astype(int)
    evref=np.stack([ndi.gaussian_filter(ref[...,i],1.2) for i in range(ref.shape[2])],axis=-1);evrgb=np.stack([ndi.gaussian_filter(ev[...,i],1.2) for i in range(3)],axis=-1)
    return dict(name=name,rgb=src[...,:3],alpha=src[...,3],sub=0,tech='discharge' if name in ['mozart','attack'] else 'plastisol',evalrgb=evrgb,evalalpha=ev[...,3],ref=evref,refvalid=safe&(ev[...,3]>.95),evalfold=ef,names=[p['title'] for p in j['plates']])

REFERENCE_RECIPES={'Face':('M','G','K'),'Panther':('M','G','K'),'Propeller':('W','M','G','K'),'Terminator':('M','G','G','H'),'scotch':('W','G','K'),'mozart':('G','L','H'),'attack':('G','W')}

def run_job(j):
    start=time.monotonic();t,valid,weight,evidence=inspect(j['rgb'],j['alpha']);yy,xx=np.indices(t.shape);fold=((yy*4//t.shape[0]+2*(xx*4//t.shape[1]))%4);evalt=j['evalrgb']@np.array([.2126,.7152,.0722]);ef=j['evalfold'] if j['evalfold'] is not None else fold
    result={'name':j['name'],'sourceEvidence':evidence,'referenceCount':len(j['names']),'referenceLabels':j['names'],'referenceGeometry':'native PSD aligned' if j['evalfold'] is None else 'approx REF interior, Gaussian σ1.2; heldout mapped to source coordinates','folds':[]}
    # Attack is intentionally outside neutral eligibility; luma-only result
    # remains a diagnostic probe, never recommends neutral production inks.
    if not evidence['eligible'] and j['name']!='attack':return result
    for k in range(4):
        tr=hist(t,weight,valid&(fold!=k));te=hist(t,weight,valid&(fold==k));chosen,allrows=select(tr,j['sub'],j['tech']);_,recipe,p,used,trainmetrics=chosen
        fmask=j['refvalid']&(ef==k);x=evalt[fmask];rr=j['ref'][fmask];_,pred,_,_=compose(x,recipe,p,j['sub']);oracle=REFERENCE_RECIPES[j['name']];_,fixed,_,_=compose(x,oracle,np.tile(P0,len(oracle)),j['sub']);
        result['folds'].append({'fold':k,'recipe':recipe,'params':p.tolist(),'train':trainmetrics,'heldout':metrics(recipe,p,j['sub'],te),'referenceMask':assignment(pred,rr),'fixedPublicShapeWithReferenceCount':assignment(fixed,rr),'candidateTrain':[{'recipe':r[1],'objective':r[0],'used':bool(r[3]),'metric':r[4]} for r in allrows]})
    result['elapsedSeconds']=time.monotonic()-start;return result

def main():
    global D,PRIVATE
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--magic-dir',type=Path,help='local aligned public PSD sample NPZ directory')
    cli.add_argument('--private-registration',type=Path,help='local optional registered REF manifest; never upload/commit image data')
    cli.add_argument('--jobs',nargs='*',choices=list(REFERENCE_RECIPES),help='optional subset')
    cli.add_argument('--out',type=Path,required=True,help='local aggregate JSON result (no images)')
    args=cli.parse_args();D=args.magic_dir;PRIVATE=args.private_registration
    available=([n for n in ('Face','Panther','Propeller','Terminator')] if D else [])+([n for n in ('mozart','scotch','attack')] if PRIVATE else [])
    names=args.jobs or available
    if not names or any(n not in available for n in names):cli.error('supply the corresponding input directory or private registration')
    out={};args.out.parent.mkdir(parents=True,exist_ok=True)
    for n in names:
        print('START',n,flush=True);j=load_public(n) if n in ('Face','Panther','Propeller','Terminator') else load_private(n);r=run_job(j);out[n]=r;args.out.write_text(json.dumps(out,indent=2));print(n,r['sourceEvidence'],[(f['recipe'],round(f['heldout']['mae8'],2),round(f['heldout']['risk8'],2),round(f['referenceMask']['mae8'],2),round(f['fixedPublicShapeWithReferenceCount']['mae8'],2)) for f in r['folds']],flush=True)
if __name__=='__main__':main()
