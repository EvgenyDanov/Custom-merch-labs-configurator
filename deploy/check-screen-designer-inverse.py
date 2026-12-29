#!/usr/bin/env python3
"""Investigate designer film logic from the authorized REGISTERED REF preview corpus.

No images are exported or written to the repository. This is held-out
spatial prediction of grayscale mask-preview density from source RGB/alpha,
not a measured ink model, production masks, or accuracy against exact PDF
films. Each artwork gets its own fitted coefficients; this does not establish
generalization to another design. Compare model families, not absolute
numbers across differently registered jobs.

Usage: python deploy/check-screen-designer-inverse.py /private/registered.json --out /tmp/summary.json
"""
import argparse,json
from pathlib import Path
import numpy as np
from PIL import Image

MAX_PIXELS=4_000_000
MAX_JOBS=16
MAX_PLATES=16

def load(root, name, mode):
    p=Path(name).resolve()
    if not p.is_relative_to(root):raise ValueError("File outside private corpus")
    with Image.open(p) as im:
        if np.prod(im.size)>MAX_PIXELS:raise ValueError("Preview too large")
        return np.asarray(im.convert(mode),np.float32)/255

def linear(x):return np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
def lab(x):
    z=linear(x)@np.asarray([[.4360747,.2225045,.0139322],[.3850649,.7168786,.0971045],[.1430804,.0606169,.7141733]],np.float32)
    z/=np.asarray([.96422,1.,.82521],np.float32)
    f=np.where(z>216/24389,np.cbrt(z),(24389/27*z+16)/116)
    return np.stack((116*f[:,1]-16,500*(f[:,0]-f[:,1]),200*(f[:,1]-f[:,2])),axis=1).astype(np.float32)

def features(rgb,alpha):
    l=lab(rgb);L=np.clip(l[:,0]/100,0,1);a=l[:,1]/128;b=l[:,2]/128;c=np.sqrt(a*a+b*b)
    # Source hue evidence from opponent RGB/Lab. Chroma weighting suppresses
    # unstable near-neutral hue without inventing a swatch.
    h0=a/np.maximum(c,.035);h1=b/np.maximum(c,.035)
    h2=h0*h0-h1*h1;h3=2*h0*h1
    hue=np.stack((c,a,b,c*h2,c*h3),axis=1)
    tone=np.maximum(0,1-np.abs(L[:,None]-np.linspace(0,1,7,dtype=np.float32)[None,:])*6)
    one=np.ones((len(rgb),1),np.float32)
    common=np.concatenate((one,alpha[:,None]),axis=1)
    return {
        "alpha_only":common,
        "hue_only":np.concatenate((common,hue),axis=1),
        "tone_only":np.concatenate((common,tone),axis=1),
        "rgb_linear":np.concatenate((common,linear(rgb)),axis=1),
        # Tone curves can vary by source hue family, and every plate has its
        # own output. These are digital conditional models, not ICC/process inks.
        "independent_hue_tone":np.concatenate((common,hue,tone,(tone[:,:,None]*hue[:,None,:]).reshape(len(rgb),-1)),axis=1)
    }

def fit(x,y,train,test):
    t=x[train].astype(np.float64);Y=y[train].astype(np.float64)
    # Per-plate density balancing avoids letting the tiny red trace disappear
    # in the majority of white/zero-valued background. Fixed before scoring.
    pred=[]
    for j in range(Y.shape[1]):
        z=Y[:,j];w=1+4*z;tw=t*w[:,None];gram=t.T@tw
        # Fixed mild ridge scaled by training count, intercept unpenalized.
        reg=np.eye(t.shape[1])*max(1.,len(t)*.0004);reg[0,0]=.001
        coeff=np.linalg.solve(gram+reg,tw.T@z)
        pred.append(np.clip(x[test]@coeff,0,1))
    return np.stack(pred,axis=1)

def metrics(y,p):
    e=np.abs(p-y);pred=p>=.25;target=y>=.25
    n=target.sum(axis=0);overlap=(pred&target).sum(axis=0);union=(pred|target).sum(axis=0)
    active=target.sum(axis=0)>0
    balanced=(e.sum(axis=0)/np.maximum(1,len(y))).tolist()
    weighted=(e*y).sum(axis=0)/np.maximum(1e-8,y.sum(axis=0))
    iou=np.divide(overlap,union,out=np.full_like(overlap,np.nan,dtype=float),where=union>0)
    recall=np.divide(overlap,n,out=np.full_like(overlap,np.nan,dtype=float),where=n>0)
    return {"mae_255":round(float(e.mean()*255),3),"macro_weighted_active_mae_255":round(float(weighted[active].mean()*255),3) if active.any() else None,
            "macro_iou_at_25pct":round(float(np.nanmean(iou[active])),4) if active.any() else None,
            "plates":[{"active_pixels":int(n[i]),"mae_255":round(balanced[i]*255,3),"active_density_weighted_mae_255":round(float(weighted[i]*255),3),
                        "iou":round(float(iou[i]),4) if np.isfinite(iou[i]) else None,"recall":round(float(recall[i]),4) if np.isfinite(recall[i]) else None} for i in range(y.shape[1])]}

def evaluate(root,j):
    reg=j.get("registration",{});out={"id":j["id"],"registration":{key:reg.get(key) for key in ("provisional_local_registration_usable","heldout_support","heldout_edge_cosine","candidate_region_pixels")},
                                      "roles":[p.get("title","unknown") for p in j["plates"]],"provenance":"designer REF grayscale preview; approximate alignment; within-artwork conditional fits"}
    if not reg.get("provisional_local_registration_usable"):out["skipped"]="registration not supported";return out
    src=load(root,j["aligned_source"],"RGBA")
    region=load(root,j["candidate_region"],"L")>=.5
    plates=np.stack([1-load(root,p["file"],"L") for p in j["plates"]],axis=-1)
    if src.shape[:2]!=region.shape or plates.shape[:2]!=region.shape or not 1<=plates.shape[2]<=MAX_PLATES:raise ValueError("inconsistent preview dimensions")
    reliable=region&(src[:,:,3]>=.1)&(plates.max(axis=2)>.1)
    y,x=np.nonzero(reliable);n=len(y)
    if n<300:out["skipped"]="not enough supported samples";return out
    # Preserve all available rare-mask pixels up to bounded size. Fixed
    # checkerboard spatial folds, no neighboring random train/test split.
    block=max(12,round(max(region.shape)/20))
    folds=((y//block)+3*(x//block))%5
    vals=plates[reliable]
    X=features(src[reliable,:3],src[reliable,3])
    fitted={name:np.zeros_like(vals) for name in X}
    for fold in range(5):
        train=folds!=fold;test=~train
        if test.sum()<20 or train.sum()<200:out["skipped"]="insufficient spatial blocks";return out
        for name,f in X.items():fitted[name][test]=fit(f,vals,train,test)
    # An exclusive cluster hypothesis can keep a separately identified W0
    # base but may not have two nonbase inks at the same location.
    pred=fitted["independent_hue_tone"]
    base=[i for i,p in enumerate(j["plates"]) if str(p.get("studio_suggested_ink","")).upper()=="W0"]
    others=[i for i in range(vals.shape[1]) if i not in base]
    hard=pred.copy()
    if others:
        idx=pred[:,others].argmax(axis=1);hard[:,others]=0;hard[np.arange(n),np.asarray(others)[idx]]=pred[np.arange(n),np.asarray(others)[idx]]
    soft=pred.copy()
    if others:soft[:,others]/=np.maximum(1.,soft[:,others].sum(axis=1,keepdims=True))
    out["samples"]=n;out["spatial_block"]=block;out["fold_samples"]=[int((folds==i).sum()) for i in range(5)]
    out["active_nonbase_overlap_frequency"]=round(float(((vals[:,others]>.1).sum(axis=1)>1).mean()),4) if others else None
    out["reference_nonbase_density_sum_above_one"]=round(float((vals[:,others].sum(axis=1)>1.05).mean()),4) if others else None
    out["models"]={name:metrics(vals,p) for name,p in {**fitted,"exclusive_dominant_nonbase":hard,"normalized_nonbase":soft}.items()}
    return out

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("manifest",type=Path);parser.add_argument("--out",type=Path);a=parser.parse_args()
    m=json.loads(a.manifest.read_text());root=a.manifest.parent.resolve()
    if not isinstance(m.get("jobs"),list) or len(m["jobs"])>MAX_JOBS:raise ValueError("invalid jobs")
    rows=[]
    for j in m["jobs"]:
        r=evaluate(root,j);rows.append(r)
        print(json.dumps({"id":r["id"],"samples":r.get("samples"),"overlap":r.get("active_nonbase_overlap_frequency"),"models":{k:[v["mae_255"],v["macro_iou_at_25pct"]] for k,v in r.get("models",{}).items()},"skipped":r.get("skipped")},ensure_ascii=False),flush=True)
    if a.out:
        with a.out.open("x",encoding="utf-8") as f:json.dump({"warning":__doc__,"jobs":rows},f,ensure_ascii=False,indent=2,allow_nan=False)
if __name__=="__main__":main()
