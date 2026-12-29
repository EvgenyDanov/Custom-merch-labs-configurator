"""Offline conditional near-neutral source-direction diagnostic.
Fit conditional chroma-by-luma on source-only spatial folds; never correct
artwork, delete colors or infer physical forms. Optional exact native role
comparison evaluates observed masks after source-only geometry, not inference.
"""
import argparse,importlib.util,json,numpy as np
from scipy.optimize import least_squares
from scipy.stats import spearmanr
from pathlib import Path
from scipy import ndimage as ndi
D:Path|None=None
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('magic_roles',HERE/'check-screen-tonal-role-curves.py');magic=importlib.util.module_from_spec(spec);spec.loader.exec_module(magic)
base=json.loads((HERE/'tonal-role-coefficients-aggregate.json').read_text());roles={k:v['coefficients'] for k,v in base['baseRoles'].items()};roles['White']=base['cases'][3]['roles']['White']['coefficients'];roles['Highlight']=base['cases'][4]['roles']['Highlight']['coefficients']

def cast_probe(rgb,alpha):
 if rgb.ndim!=3 or rgb.shape[-1]!=3 or alpha.shape!=rgb.shape[:2] or np.prod(alpha.shape)>2_000_000:raise ValueError('invalid diagnostic source shape')
 c=rgb*255;l=c@np.array([.2126,.7152,.0722]);v=c-l[...,None];active=alpha>.94;chroma=c.max(-1)-c.min(-1);h,w=l.shape;yy,xx=np.indices((h,w));fold=((yy*4//h+2*(xx*4//w))%4);pred=np.zeros_like(v);curves=[];validfold=0
 if active.sum()<30:return {'physical_form_count':None,'sourceChanged':False,'reason':'insufficient opaque source samples','foldCount':0}
 # Conditional median source chroma by luminance; 32 fixed levels, robust
 # source-only fit on 3/4 spatial blocks, then evaluate heldout. Not an RGB
 # correction, not an ICC transform, not evidence of authored paint.
 for k in range(4):
  train=active&(fold!=k);te=active&(fold==k);x=l[train];y=v[train];b=np.minimum(31,(x//8).astype(int));levels=[];coords=[]
  for i in range(32):
   q=b==i
   if q.sum()>=30:
    level=float(np.median(x[q]))
    if 0<level<255:levels.append(level);coords.append(np.median(y[q],axis=0))
  if len(levels)<12:continue
  levels=[0.]+levels+[255.];coords=np.array([[0,0,0]]+list(coords)+[[0,0,0]]);pred[te]=np.stack([np.interp(l[te],levels,coords[:,j]) for j in range(3)],axis=-1);curves.append(np.stack([np.interp(np.arange(0,256,16),levels,coords[:,j]) for j in range(3)],axis=-1));validfold+=1
 residual=v-pred;r=residual.max(-1)-residual.min(-1);res=[]
 for th in [8,12,16,24]:
  m=(r>th)&active;labels,n=ndi.label(m);sizes=np.bincount(labels.ravel())[1:];largest=int(sizes.max(initial=0));stable=ndi.binary_erosion(m);q,_=ndi.label(stable);ss=np.bincount(q.ravel())[1:];res.append({'threshold':th,'fraction':float(m.sum()/max(1,active.sum())),'largestConnected':largest,'largestErodedCore':int(ss.max(initial=0))})
 curves=np.array(curves)
 return {'physical_form_count':None,'sourceChanged':False,'opaqueCoverage':float(active.sum()/max(1,(alpha>.03).sum())),'sourceChromaQ50_90_95_99':np.quantile(chroma[active],[.5,.9,.95,.99]).tolist(),'sourceCoverage24':float(np.mean(chroma[active]<=24)),'residualQ50_90_95_99':np.quantile(r[active],[.5,.9,.95,.99]).tolist(),'residualCoverage8':float(np.mean(r[active]<=8)),'residualComponents':res,'foldCount':validfold,'foldCurveMaxDifference8':float(np.max(np.ptp(curves,axis=0))) if len(curves)>1 else None,'curveMean':np.mean(curves,axis=0).round(2).tolist() if len(curves) else []}

def source(name,key):
 if D is None:raise ValueError('--sample-dir is required')
 with np.load(D/f'{name}-sample.npz',allow_pickle=False) as f:
  y,x=np.where(f['source_roi']);sl=np.s_[y.min():y.max()+1,x.min():x.max()+1];return f[key][sl].copy(),f['alpha'][sl].copy()

def synthetic(kind):
 h,w=240,300;yy,xx=np.indices((h,w));u=xx/w;v=yy/h;rng=np.random.default_rng(349);g=np.clip(.47+.25*np.sin(12*u+2*np.sin(v*10))+.19*np.cos(v*17-4*u)+.05*np.sin((u+v)*53)+(rng.random((h,w))-.5)*.10,.02,.98)
 # Fixed global subtle cool channel relation; source exactly identical if
 # an artist deliberately tints neutral art with this curve.
 t=np.sin(np.pi*g);rgb=np.stack([g-.028*t,g,g+.028*t],-1);a=np.ones((h,w));
 if kind=='two-low-chroma-materials':
  q=(xx>w*.48)&(yy>h*.18)&(yy<h*.84);rgb[q]+=np.array([.033,0,-.033])
 if kind=='coherent-pale-patch':
  q=((u-.52)/.13)**2+((v-.52)/.16)**2<1;rgb[q]+=np.array([.02,-.018,.005])
 if kind=='tiny-color-accent':rgb[92:96,136:140]=[.72,.23,.15]
 if kind=='one-pixel-real-accent':rgb[92,136]=[.72,.23,.15]
 if kind=='warm-deliberate-sepia':rgb=np.stack([g+.038*t,g+.005*t,g-.038*t],-1)
 if kind=='authored-equivalent':rgb=np.stack([g-.028*t,g,g+.028*t],-1)
 if kind=='single-alpha':rgb[:]=[.50,.50,.53];a=g
 return np.clip(rgb,0,1),a


def robust_binned(x,y):
    g=np.clip(np.round(x*255),0,255).astype(int);m=np.bincount(g,minlength=256);s=np.bincount(g,weights=y,minlength=256)
    a=m>=max(12,m.max()*.001);return np.flatnonzero(a)/255,s[a]/m[a],(m[a]/m[a].sum())**.25

def eval_mae(x,y,fn):return float(np.mean(np.abs(y-fn(x)))*255)

def fit_levels(x,y,role):
    xx,yy,w=robust_binned(x,y)
    def fn(t,p):return np.clip(p[3]*magic.role_fn(role,np.clip((t-p[0])/(p[1]-p[0]),0,1)**p[2],roles[role]),0,1)
    p=least_squares(lambda p:(fn(xx,p)-yy)*w,[0,1,1,1],bounds=([-0.3,.65,.3,.2],[.3,1.5,4,1.4]),loss='soft_l1',f_scale=.025,max_nfev=200).x
    return lambda t:fn(t,p),p.tolist()

def fit_shape(x,y,role):
    xx,yy,w=robust_binned(x,y);p0,lo,hi=magic.PARAM[role]
    p=least_squares(lambda p:(magic.role_fn(role,xx,p)-yy)*w,p0,bounds=(lo,hi),loss='soft_l1',f_scale=.025,max_nfev=250).x
    return lambda t:magic.role_fn(role,t,p),p.tolist()

def fit_emp(x,y):
    # Distribution-free 16-bin median response, interpolated from train only.
    idx=np.minimum(15,(x*16).astype(int));p=[];z=[]
    for i in range(16):
        a=idx==i
        if a.sum()>=12:p.append(np.median(x[a]));z.append(np.median(y[a]));
    return lambda t:np.interp(t,p,z)

def summary(xs,ys,yh):
    rho=float(spearmanr(ys,yh).statistic) if np.std(ys)>1e-12 and np.std(yh)>1e-12 else None
    return {'mae8':float(np.abs(ys-yh).mean()*255),'bias8':float((yh-ys).mean()*255),'rho':rho if rho is not None and np.isfinite(rho) else None,'densityMeanPred':float(yh.mean()),'densityMeanRef':float(ys.mean())}

def fit_best(role_names,xt,yt,mode):
    def one(r):
        if mode=='direct':return lambda t:magic.role_fn(r,t,roles[r]),roles[r]
        if mode=='levels':return fit_levels(xt,yt,r)
        if mode=='refit':return fit_shape(xt,yt,r)
    opts=[(r,*one(r)) for r in role_names];return min(opts,key=lambda x:eval_mae(xt,yt,x[1]))


def compare_roles(key):
 if D is None:raise ValueError('--sample-dir required')
 with np.load(D/'Beatles-sample.npz',allow_pickle=False) as f:
  y,x=np.where(f['source_roi']);sl=np.s_[y.min():y.max()+1,x.min():x.max()+1];valid=f['active'][sl]&(f['alpha'][sl]>.94);ref=f['masks'][sl][...,f['selected_indices']];source=f[key][sl];selected_roles=f['selected_roles'].tolist()
 if ref.shape[:2]!=valid.shape or ref.shape[-1]!=4 or np.prod(valid.shape)>2_000_000:raise ValueError('invalid Beatles reference dimensions')
 h,w=valid.shape;yy,xx=np.indices((h,w));fold=((yy*4//h+2*(xx*4//w))%4);role_options=[['Middle tone','Gray'],['Black','Gray'],['Black'],['White','Highlight']];g=source@np.array([.2126,.7152,.0722]);data=[]
 for i,rs in enumerate(role_options):
  row={'role':selected_roles[i],'metrics':{}};target=ref[...,i]
  for mode in ['direct','levels','refit','empirical','constant']:
   ys=[];yh=[];choices=[];knots=[];mae=[]
   for k in range(4):
    tr=valid&(fold!=k);te=valid&(fold==k);xt=g[tr];yt=target[tr];xe=g[te];ye=target[te]
    if mode=='empirical':fn=fit_emp(xt,yt)
    elif mode=='constant':fn=lambda z:np.full_like(z,np.median(yt),dtype=float)
    else:role,fn,p=fit_best(rs,xt,yt,mode);choices.append({'role':role,'parameters':p})
    yp=fn(xe);ys.append(ye);yh.append(yp);knots.append(fn(np.linspace(0,1,17)));mae.append(np.mean(abs(yp-ye))*255)
   z=np.concatenate(ys);p=np.concatenate(yh);q=summary(None,z,p);q['foldMAE8']=mae;q['choices']=choices;q['knots']=np.mean(knots,axis=0).tolist();row['metrics'][mode]=q
  data.append(row)
 return data

def main():
 global D
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--sample-dir',type=Path);p.add_argument('--synthetic',action='store_true');p.add_argument('--role-fit',action='store_true',help='optional known exact native Beatles reference role evaluation; not inference');p.add_argument('--out',type=Path,required=True);a=p.parse_args();D=a.sample_dir
 if not D and not a.synthetic:p.error('supply --sample-dir or --synthetic')
 if a.role_fit and D is None:p.error('--role-fit requires --sample-dir')
 r={}
 if D:
  for n in ['Beatles','BobMarley']:
   for key in ['rgb','rgb_srgb']:
    x,alpha=source(n,key);r[n+'-'+key]=cast_probe(x,alpha)
 if a.synthetic:
  for kind in ['global-cast','two-low-chroma-materials','coherent-pale-patch','tiny-color-accent','one-pixel-real-accent','warm-deliberate-sepia','authored-equivalent','single-alpha']:
   x,alpha=synthetic(kind);r[kind]=cast_probe(x,alpha)
  r['identifiability']={'identicalSourceBytes':bool(np.array_equal(np.round(synthetic('global-cast')[0]*255),np.round(synthetic('authored-equivalent')[0]*255))),'physical_form_count':None}
 if a.role_fit:r['roleFit']={key:compare_roles(key) for key in ['rgb','rgb_srgb']}
 a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(r,indent=2));print('aggregate written; no ink-count certification')
if __name__=='__main__':main()
