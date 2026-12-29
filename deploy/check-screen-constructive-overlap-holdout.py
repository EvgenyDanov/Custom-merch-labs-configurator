#!/usr/bin/env python3
"""Frozen synthetic source-only overlap controls; no pricing/count ground truth.
Use observed RGB/alpha ONLY as inference input. Masks and declared provenance
are evaluation metadata, not permissible candidate features. No real art.
"""
import argparse, hashlib, json
from pathlib import Path
import numpy as np
from PIL import Image
import io

W,H=288,240
Y,X=np.mgrid[:H,:W]
def disk(cx,cy,rx,ry): return ((X-cx)/rx)**2+((Y-cy)/ry)**2<=1
def sha(x): return hashlib.sha256(np.ascontiguousarray(x).tobytes()).hexdigest()
def render(base,pigments,masks):
    # deliberately simple digital, componentwise absorption, no physical print claim
    rgb=np.broadcast_to(np.array(base,dtype=float)/255,(H,W,3)).copy()
    for c,m in zip(pigments,masks): rgb*=1-m[...,None]*(1-np.array(c)/255)
    return np.uint8(np.rint(rgb*255))
def make():
    full=np.ones((H,W),np.float32)
    clear=np.zeros_like(full)
    a=disk(110,110,86,63).astype(np.float32)
    b=disk(175,127,59,86).astype(np.float32)
    shades=[(35,178,205),(245,219,38)]
    base=(249,246,241)
    def pack(id,kind,base,pigs,ms,alpha=None,rgb=None,policy='diagnostic-only',note=''):
        alpha=full if alpha is None else alpha
        rgb=render(base,pigs,ms) if rgb is None else rgb
        return dict(id=id,category=kind,policy=policy,base=base,pigments=pigs,
                    rgb=rgb,alpha=np.uint8(np.rint(alpha*255)),masks=np.stack(ms,axis=-1),note=note)
    out=[]
    out.append(pack('cross-flat','ambiguous-equivalent',base,shades,[a,b],policy='indeterminate',note='same pixels as exclusive three-spot history'))
    r=out[-1]['rgb']
    c=(a>0)&(b>0)
    out.append(pack('cross-flat-exclusive','ambiguous-equivalent',base,[*shades,tuple(r[c][0])],[a*(1-b),b*(1-a),c.astype(np.float32)],rgb=r,policy='indeterminate',note='exact same observation; incompatible latent history'))
    p=np.clip((X-17)/139,0,1)*((Y>25)&(Y<179))
    q=np.clip((Y-39)/134,0,1)*((X>61)&(X<260))
    out.append(pack('cross-gradual','continuous-crossing',(233,233,233),[(194,48,124),(37,150,219)],[p,q],note='two independently graded fields, both anchors'))
    p=((X+2*Y)%15<7)*disk(107,107,88,84)
    q=((2*X-Y)%19<8)*disk(179,126,82,73)
    out.append(pack('cross-halftones','binary-halftone',base,shades,[p.astype(float),q.astype(float)],note='coherent binary crossing fields'))
    p=((Y>35)&(Y<205)&(np.abs(X-90-.35*Y)<33)).astype(float)
    q=((X>30)&(X<245)&(np.abs(Y-156+.3*X)<26)).astype(float)
    out.append(pack('cross-stripes','coherent-crossing',(241,232,218),[(239,94,58),(51,157,189)],[p,q]))
    # Negative: third exact spot lies on same digital mixture colour, but is independent spatially.
    pure=np.zeros((H,W,3),np.uint8); pure[:]=base
    c1=disk(67,80,40,52);c2=disk(195,68,57,38);c3=disk(155,162,42,37)
    mix=tuple(render(base,shades,[full,full])[0,0])
    out.append(pack('separate-mixed-look','independent-spots',base,[*shades,mix],[c1.astype(float),c2.astype(float),c3.astype(float)],policy='preserve-independent-support',note='third color lies on digital absorption surface but separate island'))
    # Tiny detached spot same colour as crossing, plus near shade.
    c3=((X>=22)&(X<=24)&(Y>=209)&(Y<=213))
    c4=disk(243,204,17,11)
    r=render(base,shades,[a,b]);r[c3]=mix;r[c4]=(48,171,192)
    out.append(pack('cross-tiny-twin','independent-spots',base,[*shades,mix,(48,171,192)],[a,b,c3.astype(float),c4.astype(float)],rgb=r,policy='preserve-independent-support',note='mixed-color detached tiny accent and genuine close shade'))
    p=np.clip((X-24)/112,0,1)*disk(117,111,100,95)
    q=np.clip((Y-10)/140,0,1)*disk(165,134,95,85)
    c=np.exp(-(((X-235)/22)**2+((Y-52)/15)**2))
    r=render((255,255,255),shades,[p,q]); r=np.uint8(np.rint(r*(1-c[...,None])+np.array([93,171,120])*c[...,None]))
    out.append(pack('open-tonal-third','continuous-control',(255,255,255),[*shades,(93,171,120)],[p,q,c],rgb=r,policy='no-automatic-route-proof'))
    alpha=np.where((a+b)>0,1.,0.)
    out.append(pack('cross-transparent','alpha-control',base,shades,[a,b],alpha=alpha,note='transparent outside overlap; alpha unchanged'))
    p=np.clip((Y-20)/175,0,1)*disk(137,118,113,105)
    q=np.clip((X-20)/240,0,1)*disk(148,130,105,95)
    r=render((217,207,191),[(59,95,179),(221,161,39)],[p,q])
    buf=io.BytesIO();Image.fromarray(r).save(buf,format='JPEG',quality=78,subsampling=2);buf.seek(0)
    out.append(pack('cross-compressed','compression-control',(217,207,191),[(59,95,179),(221,161,39)],[p,q],rgb=np.array(Image.open(buf)),policy='no-automatic-route-proof'))
    # Same hue neighbourhood with independent opaque regions: masks only label known digital construction.
    p=(X>37)&(X<121)&(Y>39)&(Y<194)
    q=(X>131)&(X<191)&(Y>39)&(Y<194)
    c=disk(235,130,24,44)
    out.append(pack('close-independent','independent-spots',(255,255,255),[(35,147,118),(48,155,125),(51,130,107)],[p.astype(float),q.astype(float),c.astype(float)],policy='preserve-independent-support'))
    # Smooth complex neutral-like image, no bounded constructive route asserted.
    p=np.clip(.5+.32*np.sin(X/31+Y/22)+.12*np.cos(Y/9),0,1)
    q=np.clip(.5+.4*np.sin(X/19-Y/33),0,1)
    c=np.clip((np.sin(X/7+Y/19)+1)*.5,0,1)
    out.append(pack('open-muted','continuous-control',(250,242,235),[(158,117,86),(104,90,81),(142,133,117)],[p,q,c],policy='no-automatic-route-proof'))
    return out

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--out-dir',type=Path);ap.add_argument('--manifest',type=Path);args=ap.parse_args()
    out=[]
    for case in make():
        rgb,alpha,masks=(case.pop(k) for k in ('rgb','alpha','masks'))
        out.append({**case,'shape':[H,W],'sourceSha256':sha(np.dstack((rgb,alpha))),'latentSha256':sha(masks),'supportShares':[(m>.1).mean() for m in masks.transpose(2,0,1)]})
        if args.out_dir:
            args.out_dir.mkdir(parents=True,exist_ok=True)
            np.savez_compressed(args.out_dir/(case['id']+'.npz'),rgb=rgb,alpha=alpha,masks=masks)
    assert out[0]['sourceSha256']==out[1]['sourceSha256'] and out[0]['latentSha256']!=out[1]['latentSha256']
    payload=json.dumps({'schema':1,'scope':'digital-construction-only; no unique physical count/automatic-price ground truth','cases':out},indent=2,default=lambda v:v.item())+'\n'
    if args.manifest:args.manifest.write_text(payload)
    else:print(payload,end='')
if __name__=='__main__':main()
