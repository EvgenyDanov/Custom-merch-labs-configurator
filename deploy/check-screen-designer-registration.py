#!/usr/bin/env python3
"""Offline registration of extracted designer preview masks to their source preview.

Input manifest entries: {id, source: {file}, plates: [{file, source:'ref only',
polarity:'black pigment on white background'}], fabric:'#rrggbb'}. Raster paths
must be local files inside the private manifest directory. Do NOT commit the
input/output data. Uses black-on-white grayscale reference previews, not Studio
auto masks. This is diagnostic geometric correspondence, not film accuracy.
Requires numpy, scipy, Pillow.
"""
import argparse
import json
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.optimize import minimize


def load(path, root, mode):
    p = Path(path).resolve()
    if not p.is_relative_to(root): raise ValueError('image path escapes private manifest root')
    with Image.open(p) as im:
        if max(im.size)>2048 or np.prod(im.size)>2_000_000: raise ValueError('oversized preview')
        return np.asarray(im.convert(mode), np.float32)/255.


def box(a):
    y,x=np.nonzero(a)
    if not len(x): return None
    return np.array([x.min(), y.min(), x.max()+1, y.max()+1],float)


def resize(a, size):
    return np.asarray(Image.fromarray(a.astype(np.float32),'F').resize(size,Image.Resampling.BILINEAR),np.float32)


def features(src, ref, fabric):
    # Native RGB/alpha support deliberately kept independent of ink role;
    # alternative occupancy hypotheses are registration aids only.
    alpha=src[...,3]
    bg=np.array(fabric)
    c=src[...,:3]*alpha[...,None]+bg*(1-alpha[...,None])
    edge=np.median(np.concatenate([c[:3].reshape(-1,3), c[-3:].reshape(-1,3), c[:,:3].reshape(-1,3), c[:,-3:].reshape(-1,3)]),axis=0)
    candidates=[]
    if np.mean(alpha<.1)>.001:
        candidates.append(('alpha',alpha>.1))
    for key,col in [('fabric',bg),('edge',edge)]:
        diff=np.max(np.abs(c-col),axis=2)
        for t in (12/255,24/255,48/255):
            binary=diff>t
            candidates.append((f'{key}:{round(t*255)}',binary))
            candidates.append((f'{key}-filled:{round(t*255)}',ndi.binary_fill_holes(binary)))
    # Native field may be transparent cut-out; use gradients of composited
    # color and alpha, plus max of actual plate gradients. No synthetic CMYK.
    se=edge_map(np.concatenate([c,alpha[...,None]],axis=-1))
    pe=edge_map(ref.transpose(1,2,0))
    return candidates, se, pe, ref.max(0)


def edge_map(img):
    g=np.zeros(img.shape[:2],dtype=np.float32)
    for k in range(img.shape[-1]):
        x=ndi.gaussian_filter(img[...,k], .85)
        gx=ndi.sobel(x,axis=1,mode='nearest')/8
        gy=ndi.sobel(x,axis=0,mode='nearest')/8
        g=np.maximum(g,np.hypot(gx,gy))
    pos=g[g>.01]
    scale=max(.035,float(np.quantile(pos,.85))) if len(pos) else 1.
    return np.minimum(1.,g/scale)


def warp(a, params, outshape, order=1, cval=0):
    sx,sy,tx,ty=params
    # xdest = sx*xsrc + tx; native coordinates of pixel centers.
    return ndi.affine_transform(a,np.diag([1/sy,1/sx]),offset=[-ty/sy,-tx/sx],output_shape=outshape,order=order,mode='constant',cval=cval,prefilter=False)


def scaled_params(p, from_size, to_size):
    # Destination image low-res ratios include half-pixel origin, consistent
    # with Pillow resizing. Source stays native (not resized) at every level.
    sx,sy,tx,ty=p; ox,oy=from_size; nx,ny=to_size; rx=nx/ox; ry=ny/oy
    return [sx*rx, sy*ry, (tx+.5)*rx-.5,(ty+.5)*ry-.5]


def support_metrics(a,b,region=None):
    if region is not None: a,b=a[region],b[region]
    ap=a>.5; bp=b>.5
    inter=np.count_nonzero(ap&bp); u=np.count_nonzero(ap|bp)
    return {'iou':round(inter/max(1,u),4),'source_recall':round(inter/max(1,np.count_nonzero(ap)),4),'film_recall':round(inter/max(1,np.count_nonzero(bp)),4)}


def cos(a,b,region):
    x=a[region]; y=b[region]; den=np.linalg.norm(x)*np.linalg.norm(y)
    return float(np.sum(x*y)/max(1e-8,den))


def edge_distance(a,b,region):
    a=a>.25;b=b>.25
    x=ndi.distance_transform_edt(~b)[a&region];y=ndi.distance_transform_edt(~a)[b&region]
    if len(x)<8 or len(y)<8:return {'n':[int(len(x)),int(len(y))],'median_px':None,'p90_px':None,'within_2px':None}
    q=np.concatenate([x,y]);return {'n':[int(len(x)),int(len(y))],'median_px':round(float(np.median(q)),3),'p90_px':round(float(np.quantile(q,.9)),3),'within_2px':round(float(np.mean(q<=2)),4)}


def fit(src,ref,fabric):
    candidates,se,pe,union=features(src,ref,fabric); fh,fw=union.shape
    target_support=(union>.10).astype(np.float32)
    target_box=box(target_support)
    if target_box is None: raise ValueError('empty reference union')
    source_h,source_w=src.shape[:2]
    native_size=(fw,fh)
    def level(side):
        ratio=min(1.,side/max(native_size)); wh=(max(8,int(round(fw*ratio))),max(8,int(round(fh*ratio))))
        up=resize(target_support,wh); ep=resize(pe,wh)
        # Slight smoothing to tolerate lossy/halftone preview differences.
        ep=ndi.gaussian_filter(ep, .7)
        yy,xx=np.indices(up.shape); holdout=((xx*4//wh[0]+2*(yy*4//wh[1]))%4==0)
        return wh,up,ep,~holdout,holdout
    lo=level(136); med=level(300)
    best=[]
    def score(p,s,lev, subset='train'):
        wh,up,ep,train,hold=lev; region=train if subset=='train' else hold if subset=='holdout' else np.ones_like(train)
        # p always native coords. Warp native source to reduced film target.
        sx,sy,tx,ty=scaled_params(p,native_size,wh)
        wp=warp(s.astype(np.float32),[sx,sy,tx,ty],up.shape)
        we=ndi.gaussian_filter(warp(se,[sx,sy,tx,ty],up.shape),.75)
        # Soft IoU gracefully tolerates one-preview antialias and mask levels.
        aa,bb=wp[region],up[region]; iou=float(np.minimum(aa,bb).sum()/max(1e-8,np.maximum(aa,bb).sum()))
        edge=cos(we,ep,region)
        anis=abs(np.log(p[0]/p[1]))
        return .43*iou+.57*edge-.5*anis, iou, edge
    cx,cy=(target_box[:2]+target_box[2:])/2
    for name,s in candidates:
        sb=box(s)
        if sb is None or s.mean()<.005:continue
        ss=(target_box[2:]-target_box[:2])/(sb[2:]-sb[:2]); scx,scy=(sb[:2]+sb[2:])/2
        # Isotropic registration is normal. Permit small anisotropy for
        # independent preview export rounding; don't stretch to force results.
        for sx,sy in [(float(np.sqrt(ss.prod())),)*2,tuple(ss)]:
            if not .90<=sx/sy<=1.11: continue
            for grow in (.95,1.,1.05):
                x,y=sx*grow,sy*grow
                for dx in (-.02,0,.02):
                    for dy in (-.02,0,.02):
                        p=[x,y,cx-x*scx+dx*fw,cy-y*scy+dy*fh]
                        val,io,e=score(p,s,lo)
                        best.append((val,name,p,s))
    if not best: raise ValueError('no bounded starting transform')
    best.sort(key=lambda x:x[0],reverse=True)
    # Keep several distinct support hypotheses so occupancy model isn't chosen
    # merely by one approximate initialization.
    seeds=[]; names=set()
    for rec in best:
        if rec[1] not in names: seeds.append(rec);names.add(rec[1])
        if len(seeds)>=5: break
    fits=[]
    for _,name,p,s in seeds:
        initial=np.array(p,float); base=np.sqrt(initial[0]*initial[1]);
        # use bounded log-scales + normalized translation so Powell sees
        # comparable scales; score uses regularization to prefer isotropy.
        def to_local(params):return [np.log(params[0]/base),np.log(params[1]/base),(params[2]-initial[2])/fw,(params[3]-initial[3])/fh]
        def to_native(params):return [base*np.exp(params[0]),base*np.exp(params[1]),initial[2]+params[2]*fw,initial[3]+params[3]*fh]
        def obj(params, lev):
            pp=to_native(params)
            if abs(np.log(pp[0]/pp[1]))>.08: return 100.+abs(np.log(pp[0]/pp[1]))
            return -score(pp,s,lev)[0]
        q0=to_local(initial)
        bnds=[(-.18,.18),(-.18,.18),(-.12,.12),(-.12,.12)]
        opt=minimize(obj,q0,args=(lo,),method='Powell',bounds=bnds,options={'maxiter':12,'xtol':.001,'ftol':.0003})
        out=minimize(obj,opt.x,args=(med,),method='Powell',bounds=bnds,options={'maxiter':9,'xtol':.0003,'ftol':.0002})
        p=to_native(out.x)
        train=score(p,s,med);hold=score(p,s,med,'holdout')
        fits.append((train[0],name,p,s,train,hold))
    fits.sort(key=lambda q:q[0],reverse=True)
    _,name,p,s,train,hold=fits[0]
    # Compute full-resolution correspondence, not a reconstruction score.
    wp=warp(s.astype(np.float32),p,union.shape);we=warp(se,p,union.shape)
    # The source edge map originally lives in source native pixels. Compare
    # with actual plate edges at approximately same blur scale.
    we=ndi.gaussian_filter(we,.5); ep=ndi.gaussian_filter(pe,.5)
    yy,xx=np.indices(union.shape); held=((xx*4//fw+2*(yy*4//fh))%4==0)
    metrics={'source_support_kind':name,'transform_source_to_ref_xy':list(map(float,p)),
        'aspect_ratio_distortion':round(float(max(p[0]/p[1],p[1]/p[0])),5),
        'coarse_train_score':list(map(float,train)),'coarse_holdout_score':list(map(float,hold)),
        'full_support':support_metrics(wp,target_support),'heldout_support':support_metrics(wp,target_support,held),
        'edge_cosine':round(cos(we,ep,np.ones_like(held)),4),'heldout_edge_cosine':round(cos(we,ep,held),4),
        'full_edge_distance':edge_distance(we,ep,np.ones_like(held)),'heldout_edge_distance':edge_distance(we,ep,held),
        'candidate_transforms':[{'support_kind':r[1],'score':r[0],'transform':list(map(float,r[2])),'heldout_score':r[5][0]} for r in fits]}
    # Local patch agreement. Preserve only interior overlapping occupancy and
    # blocks with positively correlated structural edges at the same alignment.
    # These are exploratory sample areas, NOT an assertion each pixel is correct.
    safe=np.zeros(union.shape,bool); patches=[]; sz=48
    for y0 in range(0,fh,sz):
        for x0 in range(0,fw,sz):
            sl=np.s_[y0:min(fh,y0+sz),x0:min(fw,x0+sz)]
            aa,bb=we[sl],ep[sl];pp,qq=wp[sl],target_support[sl]
            if np.count_nonzero((aa>.25)&(bb>.25))<8: continue
            c0=cos(aa,bb,np.ones_like(aa,bool));iou=support_metrics(pp,qq)['iou']
            if c0<.30 or iou<.50:continue
            # Verify local shift optimum over ±3px rather than allowing all
            # blocks to move independently (that would hide registration error).
            scores=[]
            for dx in range(-3,4):
                for dy in range(-3,4):
                    a2=ndi.shift(aa,(dy,dx),order=1,mode='constant',prefilter=False)
                    scores.append((cos(a2,bb,np.ones_like(bb,bool)),dx,dy))
            mx,dx,dy=max(scores,key=lambda a:a[0]);gain=mx-c0
            # A broad feature is not useful for correspondence when no
            # shift has practically discernible effect; require local edge
            # evidence and near-zero shift, then include central region only.
            if (max(abs(dx),abs(dy))<=2 and gain<=.08) or gain<=.015:
                safe[sl]=True;patches.append({'xy':[x0,y0],'edge_cos':round(c0,3),'support_iou':iou,'local_best_shift_xy':[dx,dy],'gain':round(gain,3)})
    inter=(wp>.7)&(union>.12)
    safe &= ndi.binary_erosion(inter,iterations=2)
    # Avoid local region lying on a broad support disagreement; do not mask
    # plate boundaries (important to ask why a pigment is selected).
    metrics['candidate_patch_count']=len(patches)
    metrics['candidate_region_pixels']=int(safe.sum())
    metrics['candidate_region_pct_of_intersection']=round(100*safe.sum()/max(1,np.count_nonzero(inter)),3)
    metrics['candidate_patch_diagnostics']=patches
    med_px=metrics['heldout_edge_distance']['median_px']; score_hold=metrics['coarse_holdout_score'][0]
    adequate=(metrics['heldout_edge_cosine']>=.40 and metrics['heldout_support']['iou']>=.55 and med_px is not None and med_px<=2.5 and safe.sum()>=100)
    metrics['provisional_local_registration_usable']=bool(adequate)
    metrics['warning']='lossy separate preview exports; geometric fit approximate; do not use as approved film mask or train pixel-exact physical color count'
    # Premultiplied native source and alpha resampled separately. Keep the
    # source original and its preview unchanged; never emit recomposed plates.
    a=src[...,3]; wa=warp(a,p,union.shape)
    pre=np.stack([warp(src[...,k]*a,p,union.shape) for k in range(3)],axis=-1)
    wrgb=np.divide(pre,wa[...,None],out=np.zeros_like(pre),where=wa[...,None]>1e-6)
    aligned=np.dstack([wrgb,wa]);return metrics,aligned,safe,wp


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest',type=Path);parser.add_argument('--out-dir',type=Path,required=True);args=parser.parse_args()
    root=args.manifest.resolve().parent; out=args.out_dir.resolve();out.mkdir(parents=True,exist_ok=True)
    j=json.loads(args.manifest.read_text()); report={'provenance':'approximate designer REF preview registration, not exact PDF/tool approved truth','jobs':[]}
    for row in j['jobs']:
        id=row['id'];
        if not id or not all(c.isalnum() or c in '-_' for c in id):raise ValueError('invalid id')
        if not all(p['source']=='ref only' and p['polarity']=='black pigment on white background' for p in row['plates']):raise ValueError('not identified as actual ref preview')
        src=load(row['source']['file'],root,'RGBA');ref=np.stack([1-load(p['file'],root,'L') for p in row['plates']]);fabric=[int(row['fabric'][k:k+2],16)/255 for k in (1,3,5)]
        print(id,flush=True)
        metrics,aligned,safe,wp=fit(src,ref,fabric);d=out/id;d.mkdir(exist_ok=True)
        ap=d/'aligned_source.png'; mp=d/'candidate_region.png';sp=d/'source_support.png'
        Image.fromarray(np.uint8(np.clip(aligned*255+.5,0,255)),'RGBA').save(ap);Image.fromarray(np.uint8(safe)*255).save(mp);Image.fromarray(np.uint8(np.clip(wp*255+.5,0,255))).save(sp)
        rr={**row,'registration':metrics,'aligned_source':str(ap),'candidate_region':str(mp),'source_support':str(sp),'reference_dimensions_wh':[ref.shape[2],ref.shape[1]]}
        report['jobs'].append(rr); print({k:v for k,v in metrics.items() if k not in ('candidate_transforms','candidate_patch_diagnostics')},flush=True)
        # Write partial result after each job for agents working concurrently.
        tmp=out/'registered.json.tmp'
        tmp.write_text(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False))
        tmp.replace(out/'registered.json')

if __name__=='__main__': main()
