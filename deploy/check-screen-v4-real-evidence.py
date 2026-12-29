#!/usr/bin/env python3
"""Offline diagnostics of Studio's *preview* film evidence, not plate validation.

The HTML data export is parsed as literal JSON, never executed. No raw image data
is written. Requires Pillow, numpy, scipy. Input previews are compressed and
approximately registered; apparent ink colors/forward RGB error are descriptive
only and never physical ink measurements, approved forms, or ground truth.

Example:
 python deploy/check-screen-v4-real-evidence.py /private/preview.html \
   --source-manifest /private/corpus/manifest.json --out /tmp/diagnostics.json
The optional manifest supplies original-proxy source diagnostics and fabric
hypotheses; no mask geometry is inferred from this manifest.
"""
import argparse
import base64
import io
import json
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.optimize import lsq_linear

MAX_HTML = 32 * 1024 * 1024
MAX_JOBS = 32
MAX_PLATES = 16
MAX_PIXELS = 4_000_000
MAX_SIDE = 2048
THRESHOLDS = (0.03, 0.10, 0.25, 0.50, 0.75)


def literal_data(path):
    if path.stat().st_size > MAX_HTML:
        raise ValueError("HTML exceeds diagnostic byte limit")
    src = path.read_text(encoding="utf-8-sig")
    marker = "const data="
    start = src.index(marker) + len(marker)
    jobs, _ = json.JSONDecoder().raw_decode(src[start:].lstrip())
    if not isinstance(jobs, list) or not 1 <= len(jobs) <= MAX_JOBS:
        raise ValueError("Unexpected job list")
    return jobs


def decode(uri, mode):
    prefix, data = uri.split(",", 1)
    if prefix not in ("data:image/webp;base64", "data:image/png;base64",
                      "data:image/jpeg;base64"):
        raise ValueError("Expected inline raster image")
    with Image.open(io.BytesIO(base64.b64decode(data, validate=True))) as im:
        w, h = im.size
        if w * h > MAX_PIXELS or max(w, h) > MAX_SIDE:
            raise ValueError(f"Oversized preview {w}x{h}")
        return np.asarray(im.convert(mode), np.float32) / 255.0


def r(x, n=4):
    return round(float(x), n)


def pct(x):
    return r(float(x) * 100, 4)


def bbox(mask):
    ys, xs = np.nonzero(mask)
    if not len(xs):
        return None
    return (int(xs.min()), int(ys.min()), int(xs.max()+1), int(ys.max()+1))


def components(mask):
    labels, n = ndi.label(mask, structure=np.ones((3, 3), dtype=bool))
    sizes = np.bincount(labels.ravel())[1:]
    total = sizes.sum()
    top = sorted(sizes.tolist(), reverse=True)[:3]
    records = []
    if n:
        biggest = np.argsort(sizes)[-min(3, len(sizes)):][::-1]
        objects = ndi.find_objects(labels)
        for k in biggest:
            yy, xx = objects[k]
            region = labels[yy, xx] == k+1
            ys, xs = np.nonzero(region)
            eigen = np.linalg.eigvalsh(np.cov(np.stack((xs, ys)))) if len(xs)>2 else [0,0]
            ratio = float(np.sqrt((max(eigen)+1)/(min(eigen)+1)))
            records.append({"pixels": int(sizes[k]), "bbox_wh": [xx.stop-xx.start, yy.stop-yy.start],
                            "axis_ratio": r(ratio, 2)})
    return {"component_count": int(n), "largest3": top,
            "largest3_share_pct": pct(sum(top)/total) if total else None,
            "dominant": records}


def plane_stats(planes, labels):
    total = planes.sum(axis=0)
    stats=[]
    for i, (a,name) in enumerate(zip(planes,labels)):
        others = np.max(np.delete(planes, i, axis=0), axis=0) if len(planes)>1 else np.zeros_like(a)
        mass = a.sum(dtype=np.float64)
        # grayscale film values are density proxies; no alpha application.
        stats.append({"label": name, "coverage_pct": pct(a.mean()),
          "exclusive_mass_when_other_le_10_pct": pct(a[others<=0.10].sum()/mass) if mass else None,
          "density_overlap_smaller_pct": {lab: pct(np.minimum(a,b).sum()/max(1e-12,min(mass,b.sum()))) for lab,b in zip(labels,planes) if lab!=name},
          "thresholds": {str(t): {"field_pct":pct(np.mean(a>t)), **components(a>t)} for t in THRESHOLDS}})
    pairs=[]
    for i,a in enumerate(planes):
        for j in range(i+1,len(planes)):
            b=planes[j]; num=np.minimum(a,b).sum()
            ma=a.sum();mb=b.sum()
            ae,be=a>0.10,b>0.10
            co=np.sum(ae&be)
            pairs.append({"labels":[labels[i],labels[j]],"shared_mass_relative_to_each_pct":[pct(num/max(ma,1e-12)),pct(num/max(mb,1e-12))],
                          "smaller_containment_pct":pct(num/max(min(ma,mb),1e-12)),
                          "binary_support_overlap_relative_to_each_pct":[pct(co/max(ae.sum(),1)),pct(co/max(be.sum(),1))]})
    joint={}
    for t in THRESHOLDS:
        counts=np.sum(planes>t,axis=0); union=(counts>0)
        joint[str(t)]={"field_union_pct":pct(union.mean()),"painted_pixels_multi_plate_pct":pct((counts>1).sum()/max(union.sum(),1)),
                     "painted_pixels_mean_plate_count":r(counts[union].mean()) if union.any() else None}
    return {"planes":stats,"pairs":pairs,"total_coverage_pct":pct(total.mean()),
            "joint_threshold_statistics":joint}


def source_stats(src):
    h,w=src.shape[:2]; a=src[...,3]
    strip=max(1,min(3,h//4,w//4))
    edge=np.concatenate((src[:strip].reshape(-1,4),src[-strip:].reshape(-1,4),src[:,:strip].reshape(-1,4),src[:,-strip:].reshape(-1,4)))
    opq=a>=247/255
    dark=opq & (np.max(src[...,:3],axis=-1)<=24/255)
    labels,_=ndi.label(dark,structure=np.ones((3,3),bool))
    seen=np.unique(np.r_[labels[0],labels[-1],labels[:,0],labels[:,-1]])
    seen=seen[seen>0]
    border_dark=np.isin(labels,seen) if len(seen) else np.zeros_like(dark)
    touches_transparency=ndi.binary_dilation(a<=8/255)&dark
    seen_transp=np.unique(labels[touches_transparency]);seen_transp=seen_transp[seen_transp>0]
    boundary_dark=np.isin(labels,np.union1d(seen,seen_transp))
    def variance_fractions(m):
        c=src[...,:3][m]
        if len(c)<3:return None
        if len(c)>100000:c=c[np.linspace(0,len(c)-1,100000,dtype=np.intp)]
        lin=rgb_linear(c)
        eigen=np.maximum(0,np.linalg.eigvalsh(np.cov(lin.T)))[::-1]
        return [r(v/eigen.sum()) for v in eigen] if eigen.sum()>1e-12 else None
    return {"dimensions_wh":[w,h],"alpha_le_8_pct":pct((a<=8/255).mean()),"alpha_ge_247_pct":pct((a>=247/255).mean()),
            "alpha_bbox_at_10pct_xyxy":bbox(a>0.1),"edge_rgb_q05_q50_q95":np.round(np.quantile(edge[:,:3],[.05,.5,.95],axis=0)*255,1).tolist(),
            "edge_alpha_q05_q50_q95":np.round(np.quantile(edge[:,3],[.05,.5,.95])*255,1).tolist(),
            "linear_rgb_variance_fractions_opaque":variance_fractions(opq),
            "linear_rgb_variance_fractions_opaque_excluding_nearblack":variance_fractions(opq&~dark),
            "opaque_max_rgb_le_24_pct":pct(dark.mean()),
            "opaque_dark_mass_connected_canvas_edge_pct":pct(border_dark.sum()/dark.sum()) if dark.any() else None,
            "opaque_dark_mass_connected_edge_or_transparency_pct":pct(boundary_dark.sum()/dark.sum()) if dark.any() else None}



def rgb_linear(x):
    return np.where(x<=.04045, x/12.92, ((x+.055)/1.055)**2.4)


def linear_rgb(x):
    x=np.clip(x,0,1)
    return np.where(x<=.0031308,12.92*x,1.055*x**(1/2.4)-.055)


def hypothesis_supports(src, fabric):
    alpha=src[...,3]
    # Dark/light border evidence is NOT permission to remove opaque pixels.
    # This tests assumed source occupancy for exploratory registration only.
    rgba=np.concatenate((src[:3].reshape(-1,4),src[-3:].reshape(-1,4),src[:,:3].reshape(-1,4),src[:,-3:].reshape(-1,4)))
    edge=np.median(rgba[:,:3],axis=0)
    if np.any(alpha<=.10):yield "alpha-10pct", alpha>0.10
    for t in (12/255,24/255,48/255):
        contrast=np.max(np.abs(src[...,:3]-edge),axis=-1)*alpha
        yield f"edge-relative-{round(t*255)}", contrast>t
        # The black print may occupy enclosed dark interior regions; a
        # closed-shape support hypothesis is for registration only, not a
        # foreground segmentation or a decision to count/remove black ink.
        yield f"edge-relative-filled-{round(t*255)}", ndi.binary_fill_holes(contrast>t)
        if fabric is not None:
            contrast=np.max(np.abs(src[...,:3]-fabric),axis=-1)*alpha
            yield f"fabric-relative-{round(t*255)}", contrast>t


def resize_f32(a, wh):
    return np.asarray(Image.fromarray(a.astype(np.float32),"F").resize(wh,Image.Resampling.BILINEAR),np.float32)


def registration(src, planes, fabric):
    # Approximate support registration with constrained translation and bbox scaling.
    # Source/masks are separate exported proxies; reference union used *only* for this
    # diagnostic, never for production inference. No film- or alignment-accuracy claim.
    fh,fw=planes.shape[1:];sh,sw=src.shape[:2]
    union=planes.max(axis=0)>0.10
    box=bbox(union)
    if box is None: return None
    dx0,dy0,dx1,dy1=box
    scale=min(1.,128/max(fh,fw)); lowwh=(max(8,round(fw*scale)),max(8,round(fh*scale)))
    lo=resize_f32(union.astype(np.float32),lowwh)>0.5
    dsx,dsy=lowwh[0]/fw,lowwh[1]/fh
    best=None
    for name,support in hypothesis_supports(src,fabric):
        b=bbox(support)
        if b is None: continue
        sx0,sy0,sx1,sy1=b
        # Occupancy bounding rectangles may differ because some colors absent; keep exact
        # raw bbox-derived transform candidates but mark anisotropy explicitly.
        sx=(dx1-dx0)/max(1,sx1-sx0);sy=(dy1-dy0)/max(1,sy1-sy0)
        scale_ratio=max(sx,sy)/max(min(sx,sy),1e-8)
        if scale_ratio>1.25: continue
        sc=min(1.,128/max(sh,sw)); swh=(max(8,round(sw*sc)),max(8,round(sh*sc)))
        si=resize_f32(support.astype(np.float32),swh)
        ssx,ssy=swh[0]/sw,swh[1]/sh
        cx,cy=(sx0+sx1)/2,(sy0+sy1)/2
        dcx,dcy=(dx0+dx1)/2,(dy0+dy1)/2
        for expand in (.95,1.,1.05):
            xs,ys=sx*expand,sy*expand
            for shiftx in (-.025,0,.025):
                tx=(dcx+shiftx*fw)-xs*cx
                for shifty in (-.025,0,.025):
                    ty=(dcy+shifty*fh)-ys*cy
                    # Coordinates are native pixel centers; low resolution approximation.
                    mat=np.diag([ssy/(ys*dsy),ssx/(xs*dsx)])
                    offset=(-ty*ssy/ys,-tx*ssx/xs)
                    pred=ndi.affine_transform(si,mat,offset=offset,output_shape=lo.shape,order=1,mode="constant",cval=0)>0.5
                    den=np.sum(pred|lo)
                    iou=float(np.sum(pred&lo)/max(1,den))
                    val=iou-.05*abs(np.log(scale_ratio))
                    if best is None or val>best[0]: best=(val,iou,name,scale_ratio,xs,ys,tx,ty,support)
    if best is None: return None
    _,_,name,ratio,xs,ys,tx,ty,support=best
    mat=np.diag([1/ys,1/xs]); offset=(-ty/ys,-tx/xs)
    pred=ndi.affine_transform(support.astype(np.float32),mat,offset=offset,output_shape=union.shape,order=1, mode="constant",cval=0)>0.5
    support_iou=np.sum(pred&union)/max(1,np.sum(pred|union))
    return {"source_support_kind":name,"bbox_union_support_iou_proxy":r(support_iou),"source_to_film_scale_xy":[r(xs),r(ys)],"source_to_film_shift_xy":[r(tx),r(ty)],
            "source_to_film_aspect_ratio_distortion":r(ratio),"aligned_source_support_pct":pct(pred.mean()),"reference_union_support_pct":pct(union.mean()),
            "approximate":True,"fit_allowed":bool(support_iou>=.80 and ratio<=1.15)}, pred, mat, offset


def weighted_quantile(x,w,q):
    order=np.argsort(x,kind="stable")
    cum=np.cumsum(w[order],dtype=np.float64)
    if cum[-1]<=0:return None
    return np.interp(np.asarray(q)*cum[-1],cum,x[order])


def describe_colors(target, planes, labels, pred):
    # Not estimates of paint swatches: these are source RGB statistics under film footprints.
    results=[]
    for i,(density,name) in enumerate(zip(planes,labels)):
        others=np.max(np.delete(planes,i,axis=0),axis=0) if len(planes)>1 else np.zeros_like(density)
        row={"label":name}
        for kind,support in (("coverage_ge_25pct",(density>=.25)&pred),
                             ("exclusive_ge_25pct",(density>=.25)&(others<=.10)&pred)):
            n=int(support.sum())
            if n<12: row[kind]={"pixels":n};continue
            val=target[support]; w=density[support]
            qq=np.stack([weighted_quantile(val[:,k],w,[.1,.5,.9]) for k in range(3)],axis=1)
            row[kind]={"pixels":n,"source_srgb_q10_q50_q90":np.round(qq*255,1).tolist()}
        results.append(row)
    return results


def bounded_fit(weights, base, target, train, test):
    # Held-out blocks: coefficients fitted only on train; known films are inputs.
    # Caps apply only to diagnostic latent RGB values, not number of plates.
    atr=weights[train];ytr=target[train]-base[train]
    if len(atr)>30000:
        take=np.linspace(0,len(atr)-1,30000,dtype=np.intp)
        atr,ytr=atr[take],ytr[take]
    lo=np.zeros((weights.shape[-1],3)); hi=np.ones_like(lo)
    colors=np.stack([lsq_linear(atr,ytr[:,k],bounds=(0.,1.),lsmr_tol="auto").x for k in range(3)],axis=1)
    pred=np.clip(weights[test]@colors+base[test],0.,1.)
    err=np.abs(linear_rgb(pred)-linear_rgb(target[test]))*255
    return {"rgb_mae_srgb255":r(np.mean(err),3),"rgb_error_p95_of_channel_mean_srgb255":r(np.percentile(err.mean(axis=1),95),3),
            "fitted_model_colors_srgb255":np.round(linear_rgb(colors)*255,1).tolist(),"train_rank":int(np.linalg.matrix_rank(atr)),"train_condition":r(np.linalg.cond(atr),2) if np.linalg.matrix_rank(atr)==atr.shape[1] else None}


def fit_models(target_rgb, planes, fabric, common_support):
    # Linear-light target, assumed fabric. Even an exact fit is not spectral prediction.
    target=rgb_linear(target_rgb)
    fabric=rgb_linear(fabric)
    h,w=target.shape[:2]; y,x=np.indices((h,w)); block=max(8,round(max(h,w)/20))
    # Restrict to actual union of reference coverage and independently inferred foreground.
    # Include rare wire even in one block; report rank/conditioning to avoid claiming
    # reliable fitted inks when held-out blocks lack training evidence.
    test=common_support & (((y//block + 3*(x//block))%5)==0)
    train=common_support & ~test
    if test.sum()<100 or train.sum()<300:return None
    d=np.moveaxis(planes,0,-1).astype(np.float64);k=d.shape[-1]
    result={"train_pixels":int(train.sum()),"test_pixels":int(test.sum()),"common_support_only":True}
    # Competing one-ink-per-pixel proxy; optionally density-variable dominant ink.
    ix=np.argmax(d,axis=-1)
    one=np.eye(k)[ix]*np.max(d,axis=-1,keepdims=True)
    result["single_dominant_density"]=bounded_fit(one,(1-np.sum(one,axis=-1,keepdims=True))*fabric,target,train,test)
    # Known plate sequence alpha-over in both listed order and reverse. Order itself
    # is not necessarily print order; do not select by held-out score to improve model.
    for title,order in (("listed_alpha_over",list(range(k))),("reverse_alpha_over",list(range(k-1,-1,-1)))):
        wt=np.zeros_like(d); trans=np.ones((h,w))
        for i in reversed(order):
            wt[...,i]=d[...,i]*trans
            trans*=1-d[...,i]
        result[title]=bounded_fit(wt,trans[...,None]*fabric,target,train,test)
    # Areal mixture normalizes overlap to 100%; explicitly different from true overlap.
    tot=d.sum(axis=-1,keepdims=True)
    wt=d/np.maximum(tot,1.)
    result["normalized_areal_mixture"]=bounded_fit(wt,(1-np.minimum(tot,1.))*fabric,target,train,test)
    return result


def parse_manifest(path):
    if path is None:return []
    root=path.parent.resolve()
    data=json.loads(path.read_text())
    rows=[j for j in data["jobs"] if j["id"].endswith("-original-proxy")]
    if len(rows)>MAX_JOBS:raise ValueError("Too many source manifest jobs")
    for row in rows:
        p=(root/row["source"]).resolve()
        if not p.is_relative_to(root):raise ValueError("Source escapes manifest directory")
        row["resolved_source"]=p
    return rows


def original_proxy(row):
    with Image.open(row["resolved_source"]) as im:
        if np.prod(im.size)>MAX_PIXELS*2 or max(im.size)>MAX_SIDE:
            raise ValueError("Original proxy exceeds dimension limits")
        a=np.asarray(im.convert("RGBA"),np.float32)/255
    return source_stats(a)


def probe_source_colors(path, color_list):
    """Explicit source-only probes, not a discovery rule or area cutoff."""
    results=[]
    for side in (2048,1024,512):
        with Image.open(path) as im:
            im.thumbnail((side,side),Image.Resampling.LANCZOS)
            src=np.asarray(im.convert("RGBA"),np.float32)
        alpha=src[...,3]
        mask=alpha>=247
        interior=ndi.distance_transform_edt(mask)>=2
        for color in color_list:
            c=color.removeprefix("#")
            if len(c)!=6:raise ValueError("RGB probe must be six hex digits")
            center=np.array([int(c[k:k+2],16) for k in (0,2,4)])
            distance=np.linalg.norm(src[...,:3]-center,axis=-1)
            for radius in (12,24):
                visible=(distance<radius)&(alpha>0)
                opaque=visible&mask
                results.append({"side":side,"color":color,"srgb_euclidean_radius":radius,
                    "visible_pixels":int(visible.sum()),"opaque_pixels":int(opaque.sum()),
                    "opaque_pct_of_visible":pct(opaque.sum()/visible.sum()) if visible.any() else None,
                    "opaque_interior_at_least_2px_pixels":int(np.sum(visible&interior)),
                    "opaque_components":components(opaque)})
    return results


def evaluate(path, manifest=None, probe_map=None):
    records=literal_data(path); source_rows=parse_manifest(manifest)
    if probe_map and not source_rows:raise ValueError("--probe-json requires --source-manifest")
    if source_rows and len(source_rows)!=len(records):raise ValueError("Manifest/export job count mismatch; order must match")
    report={"schemaVersion":1,"provenance":"designer-preview/unverified","warning":"Compressed, approximately registered preview analysis. No measured ink reflectance or designer approval. RGB comparisons use hypothesized backdrop and fitted reference masks; diagnostic only.","jobs":[]}
    for ix,j in enumerate(records):
        if not 1<=len(j["rows"])<=MAX_PLATES:raise ValueError("Unexpected number of plates")
        src=decode(j["photo"],"RGBA")
        planes=np.stack([1-decode(r["ref"],"L") for r in j["rows"]])
        labels=[r["title"] for r in j["rows"]]
        source_row=source_rows[ix] if source_rows else None
        # Technology/fabric supplied explicitly by manifest: assumptions from prior
        # notes, not independently confirmed. Without manifest skip fabric models.
        fabric=None
        if source_row:
            hexval=source_row["fabricHex"].removeprefix("#")
            fabric=np.array([int(hexval[k:k+2],16)/255 for k in (0,2,4)])
        res={"title":j["title"],"film_preview_dimensions_wh":[planes.shape[2],planes.shape[1]],"documented_plane_count":len(planes),
             "source_preview":source_stats(src),"mask_evidence":plane_stats(planes,labels)}
        if source_row:
            res["source_original_proxy"]=original_proxy(source_row)
            res["fabric_hypothesis_hex"]=source_row["fabricHex"]
            res["technology_documentation"]=source_row["technology"]
            res["style_hypothesis"]=source_row["style"]
            probes=(probe_map or {}).get(source_row["family"],[])
            if probes:
                if not isinstance(probes,list) or len(probes)>32:raise ValueError("Invalid probe list")
                res["source_only_color_probes"]=probe_source_colors(source_row["resolved_source"],probes)
        reg=registration(src,planes,fabric)
        if reg is not None:
            reg,pred,mat,offset=reg
            res["registration_diagnostic"]=reg
            if fabric is not None and reg["fit_allowed"]:
                # Resample premultiplied linear-light RGB and alpha separately.
                h,w=planes.shape[1:]; a=src[...,3]
                aligned_a=ndi.affine_transform(a,mat,offset=offset,output_shape=(h,w),order=1,mode="constant",cval=0)
                c=rgb_linear(src[...,:3])
                premult=np.stack([ndi.affine_transform(c[...,k]*a,mat,offset=offset,output_shape=(h,w),order=1,mode="constant",cval=0) for k in range(3)],axis=-1)
                target=linear_rgb(premult+(1-aligned_a[...,None])*rgb_linear(fabric))
                common=pred & (planes.max(axis=0)>.10)
                res["source_color_footprints"]=describe_colors(target,planes,labels,pred)
                res["forward_proxy_fit"]=fit_models(target,planes,fabric,common)
        report["jobs"].append(res)
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html",type=Path)
    parser.add_argument("--source-manifest",type=Path)
    parser.add_argument("--probe-json",type=Path,help="Optional dictionary: family -> array of hex RGB probes")
    parser.add_argument("--out",type=Path)
    args=parser.parse_args()
    out=json.dumps(evaluate(args.html,args.source_manifest,json.loads(args.probe_json.read_text()) if args.probe_json else None),ensure_ascii=False,indent=2,allow_nan=False)
    if args.out:
        with args.out.open("x",encoding="utf-8") as f:f.write(out+"\n")
    else:print(out)


if __name__=="__main__":main()
