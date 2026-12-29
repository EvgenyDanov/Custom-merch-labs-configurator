#!/usr/bin/env python3
"""Compare a known local original to the source preview in a private manifest.

This never uses preview film PNGs to reconstruct the original. It produces a
bounded 2048 px proxy of a locally supplied original and a straight resampling
onto the source-preview field, and records spatial/alpha and RGB differences.
PDF (source only) uses pdftoppm first page. No external uploads, no production
color model, no evidence of exact film alignment.
"""
import argparse
import json
from pathlib import Path
import subprocess
import numpy as np
from scipy import ndimage as ndi
from PIL import Image


def grad(a):
    g=np.zeros(a.shape[:2],dtype=np.float32)
    for k in range(a.shape[-1]):
        x=ndi.gaussian_filter(a[...,k],.8)
        g=np.maximum(g,np.hypot(ndi.sobel(x,axis=0)/8,ndi.sobel(x,axis=1)/8))
    return g


def comp(a,background): return a[...,:3]*a[...,3:]+np.array(background)*(1-a[...,3:])


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('manifest',type=Path);p.add_argument('--out-dir',type=Path,required=True);a=p.parse_args()
    root=a.manifest.resolve().parent;out=a.out_dir.resolve();out.mkdir(exist_ok=True,parents=True)
    manifest=json.loads(a.manifest.read_text()); report={'provenance':'local original proxy vs exported HTML source only; wrong geometry must not be forced','jobs':[]}
    for r in manifest['jobs']:
        id=r['id'];d=out/id;d.mkdir(exist_ok=True)
        if 'original' not in r: continue
        orig=Path(r['original']).resolve(); preview=Path(r['source']['file']).resolve()
        if not preview.is_relative_to(root) or not orig.is_file() or orig.stat().st_size>100_000_000:raise ValueError('invalid bound/path')
        nativeproxy=d/'original-proxy.png';source_match=d/'original-at-preview-size.png'
        if orig.suffix.lower()=='.pdf':
            subprocess.run(['pdftoppm','-f','1','-l','1','-scale-to','2048','-png','-singlefile',str(orig),str(nativeproxy.with_suffix(''))],check=True,capture_output=True,timeout=60)
            with Image.open(nativeproxy) as im: dims=None;icc=False;method='PDF first page rendered to 2048 px, not pixel-exact original'; proxy=im.convert('RGBA')
        else:
            # Some real originals exceed Pillow's warning limit but are
            # specifically authorized and bounded here (<=110M decoded).
            with Image.open(orig) as im:
                dims=im.size
                if dims[0]*dims[1]>110_000_000 or max(dims)>16000:raise ValueError('original dimension limit')
                icc=bool(im.info.get('icc_profile'));method='native raster bounded LANCZOS proxy (ICC not converted)'
                if orig.suffix.lower() in ('.jpg','.jpeg'):im.draft('RGB',(2048,2048))
                im.thumbnail((2048,2048),Image.Resampling.LANCZOS,reducing_gap=3);proxy=im.convert('RGBA')
                proxy.save(nativeproxy)
        with Image.open(preview) as im:
            target=im.convert('RGBA');tw,th=target.size
        approx=proxy.resize((tw,th),Image.Resampling.LANCZOS);approx.save(source_match)
        x=np.asarray(target,dtype=np.float32)/255.;y=np.asarray(approx,dtype=np.float32)/255.;bg=[int(r['fabric'][k:k+2],16)/255 for k in (1,3,5)]
        xc,yc=comp(x,bg),comp(y,bg); gx,gy=grad(xc),grad(yc); alpha_diff=np.abs(x[...,3]-y[...,3]);delta=np.abs(xc-yc).max(axis=-1);ed=np.linalg.norm(gx)*np.linalg.norm(gy)
        edged=float(np.sum(gx*gy)/max(ed,1e-10));arity=float(max((proxy.width/proxy.height)/(tw/th),(tw/th)/(proxy.width/proxy.height)))
        metrics={'id':id,'source_proxy':str(nativeproxy),'source_preview_size_original_proxy':str(source_match),'original_dimensions_wh':list(dims) if dims is not None else None,'proxy_dimensions_wh':list(proxy.size),'preview_dimensions_wh':[tw,th], 'proxy_method':method,'embedded_icc_not_converted':icc,'aspect_ratio_distortion':arity,'edge_cosine':edged,'alpha_mean_error_8bit':float(alpha_diff.mean()*255),'alpha_p95_error_8bit':float(np.quantile(alpha_diff,.95)*255),'composited_rgb_max_channel_mean_error_8bit':float(delta.mean()*255),'composited_rgb_max_channel_p95_error_8bit':float(np.quantile(delta,.95)*255),'source_geometry_match_plausible':bool(arity<1.01 and edged>.88 and alpha_diff.mean()<.04)}
        if metrics['source_geometry_match_plausible']:
            metrics['warning']='straight original→preview scale plausible. Source previews may be compressed or color-profile transformed; use independent original-proxy comparison for color probes only.'
        else:metrics['warning']='original does not match preview sufficiently; do not transfer film alignment'
        report['jobs'].append(metrics);(out/'original-proxies.json').write_text(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False));print(metrics,flush=True)

if __name__=='__main__':main()
