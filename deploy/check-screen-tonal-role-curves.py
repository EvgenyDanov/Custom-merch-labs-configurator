"""Empirical tone response families from authorized local aligned public example channels.
No vendor code. Training is role-specific, fixed shape family; report on unseen same-recipe job,
then fit optional Levels-style parameters on spatial training subset of different recipe.
Digital diagnostics only: active REF evaluation scope; no new image support inference.
"""
from pathlib import Path
import argparse
import numpy as np,json
from scipy.optimize import least_squares
from scipy.stats import spearmanr
from scipy.special import expit
D=Path('.')
NAMES=['Face','Panther','Propeller','Terminator']
def load(n, stride=1):
    z=np.load(D/f'{n}-sample.npz',allow_pickle=False);
    if z['rgb'].ndim!=3 or z['rgb'].shape[-1]!=3 or np.prod(z['rgb'].shape[:2])>2_000_000 or z['masks'].shape[:2]!=z['rgb'].shape[:2] or z['masks'].shape[-1]>16: raise ValueError('invalid sampled source/mask dimensions')
    gray=np.floor((z['rgb']*255) @ np.array([.2126,.7152,.0722])+.5).astype(int); m=z['active'] & (z['alpha']>.94)
    ref=z['masks'][...,1:]; roles=list(z['names'][1:])
    if n=='Terminator': roles=['Middle tone','Dark gray','Gray','Highlight']
    yy,xx=np.indices(gray.shape); hold=((yy*4//gray.shape[0]+2*(xx*4//gray.shape[1]))%4==0)
    return gray[::stride,::stride],ref[::stride,::stride],m[::stride,::stride],roles,hold[::stride,::stride]
def role_fn(role,x,p):
    t=np.asarray(x,float);p=np.asarray(p);cl=lambda v:np.clip(v,0,1)
    if role=='Middle tone':
        amp,peak,ex_left,ex_right,ex_fall=p
        l=1-(1-cl(t/peak))**ex_left
        r=(1-cl((t-peak)/(1-peak))**ex_right)**ex_fall
        return amp*np.where(t<=peak,l,r)
    if role in ('Gray','Dark gray'):
        amp,peak,width_left,width_right,ex,base=p
        r=np.abs(t-peak)/np.where(t<=peak,width_left,width_right)
        return cl(base+amp*np.exp(-r**ex))
    if role=='Black':
        peak,width,ex,base=p
        # normalized decreasing logistic; shaped x^ex adjusts shoulder
        v=expit((peak-t**ex)/width);v0=expit(peak/width);v1=expit((peak-1)/width)
        return cl(base+(1-base)*(v-v1)/(v0-v1))
    if role=='White':
        gamma,strength,offset=p
        return cl(strength*cl((t-offset)/(1-offset))**gamma)
    if role=='Highlight':
        start,gamma,strength=p
        return cl(strength*cl((t-start)/(1-start))**gamma)
    raise ValueError(role)
PARAM={
 'Middle tone':([.69,.62,1.8,1.8,1.],[.2,.25,.3,.3,.3],[1,.85,5,6,6]),
 'Gray':([.99,.37,.22,.22,2.4,0],[.1,.05,.03,.03,.8,0],[1,.95,.7,.7,6,.1]),
 'Dark gray':([.75,.25,.2,.4,1.7,0],[.1,0,.03,.03,.7,0],[1,.95,.7,.99,6,.2]),
 'Black':([.36,.1,1.3,0],[.005,.02,.4,0],[1.2,.6,3,.1]),
 'White':([1.66,1.,0.],[.3,.5,-.05],[4,1.3,.2]),
 'Highlight':([.50,1.5,1.],[.15,.3,.3],[.85,4,1.4])}
def bins(n,role,spatialTrain=False,stride=1):
    g,r,m,roles,h=load(n,stride)
    if role not in roles:return None
    if spatialTrain:m=m&~h
    a=g[m];b=r[...,roles.index(role)][m]
    mass=np.bincount(a,minlength=256);s=np.bincount(a,weights=b,minlength=256)
    known=mass>=max(12,mass.max()*.001)
    return np.arange(256)[known]/255.,s[known]/mass[known],mass[known]
def fit(train,role,spatialTrain=False,stride=1):
    z=[x for n in train if (x:=bins(n,role,spatialTrain,stride)) is not None]
    x=np.concatenate([q[0] for q in z]);y=np.concatenate([q[1] for q in z]);weights=np.concatenate([np.sqrt(q[2]/q[2].sum()) for q in z])
    # mild occupancy weighting, balance per-job.
    w=np.sqrt(weights)
    p0,lo,hi=PARAM[role]
    p=least_squares(lambda p:(role_fn(role,x,p)-y)*w,p0,bounds=(lo,hi),loss='soft_l1',f_scale=.025,max_nfev=300).x
    return p
def score(n,role,fn,holdOnly=False,stride=1):
    g,r,m,roles,h=load(n,stride)
    if role not in roles:return None
    if holdOnly:m=m&h
    x=g[m]/255.;y=r[...,roles.index(role)][m];yhat=fn(x)
    return {'samples':len(y),'mae8':float(np.mean(np.abs(yhat-y))*255),'rho':float(spearmanr(yhat,y).statistic),'bias8':float(np.mean(yhat-y)*255),'densityMeanPred':float(np.mean(yhat)),'densityMeanRef':float(np.mean(y))}
def evaluate(train,test,roles,spatialTrain=False):
    o={'training':train,'test':test,'spatialTrain':spatialTrain,'roles':{}}
    for role in roles:
      p=fit(train,role,spatialTrain=spatialTrain)
      o['roles'][role]={'coefficients':p.tolist(),'knots':role_fn(role,np.arange(17)/16,p).tolist(),'results':{n:score(n,role,lambda x:role_fn(role,x,p),holdOnly=spatialTrain) for n in test}}
    return o
def transform_fit(n,role,base_role,base_p,mode):
    """Fit Levels/strength on target spatial training only, report heldout spatial quarter.
    Does not claim prediction of unseen job's adjustment parameters.
    """
    x,y,mass=bins(n,role,True);weight=(mass/mass.sum())**.25
    if mode=='dark-attenuation':
        fn=lambda t,p:role_fn(base_role,t,base_p)*(1-p[0]*(1-np.exp(-t/p[1])))
        p0,lo,hi=[.4,.2],[0,.03],[.95,1.]
    elif mode=='levels-strength':
        # input black/white points, gamma, output strength; common tonal Levels.
        fn=lambda t,p:np.clip(p[3]*role_fn(base_role,np.clip((t-p[0])/(p[1]-p[0]),0,1)**p[2],base_p),0,1)
        p0,lo,hi=[0.,1.,1.,1.],[-.3,.65,.3,.2],[.3,1.5,4,1.4]
    else:raise ValueError(mode)
    p=least_squares(lambda p:(fn(x,p)-y)*weight,p0,bounds=(lo,hi),loss='soft_l1',f_scale=.025,max_nfev=250).x
    return {'coefficients':p.tolist(),'knots':fn(np.arange(17)/16,p).tolist(),'heldout':score(n,role,lambda t:fn(t,p),True)}
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--samples-dir',type=Path,required=True,help='local directory containing authorized public reference NPZ samples');parser.add_argument('--out',type=Path,required=True,help='aggregate JSON output only');args=parser.parse_args();D=args.samples_dir.resolve()
    roles=['Middle tone','Gray','Black']
    cases=[evaluate(['Face'],['Panther','Propeller'],roles),evaluate(['Panther'],['Face','Propeller'],roles),
           evaluate(['Face','Panther'],['Propeller'],roles),evaluate(['Propeller'],['Propeller'],['White'],True),
           evaluate(['Terminator'],['Terminator'],['Middle tone','Gray','Dark gray','Highlight'],True)]
    same={role:fit(['Face','Panther'],role) for role in roles}
    transforms={'Propeller Black attenuation':transform_fit('Propeller','Black','Black',same['Black'],'dark-attenuation'),
                'Propeller Black Levels-strength':transform_fit('Propeller','Black','Black',same['Black'],'levels-strength'),
                'Terminator Middle Levels-strength':transform_fit('Terminator','Middle tone','Middle tone',same['Middle tone'],'levels-strength'),
                'Terminator Gray Levels-strength':transform_fit('Terminator','Gray','Gray',same['Gray'],'levels-strength'),
                'Terminator Dark gray Levels-strength':transform_fit('Terminator','Dark gray','Gray',same['Gray'],'levels-strength')}
    # Native coordinate stride and fit robustness. No resampling reference masks.
    stability={}
    for role in roles:
        for stride in [1,2,4,8]:
            p=fit(['Face','Panther'],role,stride=stride)
            base=role_fn(role,np.arange(256)/255,same[role]);cur=role_fn(role,np.arange(256)/255,p)
            stability[f'{role}-stride{stride}']={'coefficients':p.tolist(),'meanAbsCurveDiff8':float(np.mean(np.abs(base-cur))*255),'maxCurveDiff8':float(np.max(np.abs(base-cur))*255),'heldoutPropeller':score('Propeller',role,lambda t:role_fn(role,t,p))}
    out={'method':'normalized analytical role shapes, occupancy quarter weighting, robust least squares; no vendor source; source-only response given assumed role and active region. Cross-job vs within-job separate. No print calibration.',
         'cases':cases,'recipeAdjustments':transforms,'strideStability':stability,'baseRoles':{role:{'coefficients':p.tolist(),'knots':role_fn(role,np.arange(17)/16,p).tolist()} for role,p in same.items()}}
    args.out.write_text(json.dumps(out,indent=2))
    for c in cases:
      print('Train',c['training'],'test',c['test'],'within',c['spatialTrain'])
      for r,z in c['roles'].items():print(r,'p',np.round(z['coefficients'],4).tolist(),[(n,round(q['mae8'],2),round(q['rho'],3)) for n,q in z['results'].items()])
    print('Adjustments')
    for r,z in transforms.items():print(r,np.round(z['coefficients'],4).tolist(),'MAE',round(z['heldout']['mae8'],2),'rho',round(z['heldout']['rho'],3))
    print('Stride')
    for k,z in stability.items(): print(k,round(z['meanAbsCurveDiff8'],2),round(z['maxCurveDiff8'],2))
