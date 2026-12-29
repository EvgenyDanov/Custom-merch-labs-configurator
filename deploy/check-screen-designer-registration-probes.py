#!/usr/bin/env python3
"""Private local original-proxy comparison for registered designer previews.

Uses the same approximate transform, not independent film registration. Adds
source-original proxy alignment, mask-specific geometry diagnostics, and mass
coverage of candidate interior. No physical color calibration or exact plate
validation. All paths refer to local authorized private images.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from PIL import Image
spec=importlib.util.spec_from_file_location('reg',Path(__file__).with_name('check-screen-designer-registration.py'));reg=importlib.util.module_from_spec(spec);spec.loader.exec_module(reg)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('registered',type=Path);p.add_argument('original_proxies',type=Path);p.add_argument('--out-dir',type=Path,required=True);a=p.parse_args()
    root=a.registered.resolve().parent;out=a.out_dir.resolve();out.mkdir(exist_ok=True,parents=True)
    j=json.loads(a.registered.read_text());o={r['id']:r for r in json.loads(a.original_proxies.read_text())['jobs']}
    result={'provenance':'original proxy vs lossy ref geometry; not physical ink count/film accuracy','jobs':[]}
    for r in j['jobs']:
        id=r['id'];d=out/id;d.mkdir(exist_ok=True);aligned=reg.load(r['aligned_source'],root,'RGBA');shape=aligned.shape[:2];region=reg.load(r['candidate_region'],root,'L')>.5;bg=[int(r['fabric'][k:k+2],16)/255 for k in (1,3,5)];comp=aligned[...,:3]*aligned[...,3:]+np.array(bg)*(1-aligned[...,3:]);grad=reg.edge_map(np.concatenate([comp,aligned[...,3:]],axis=-1))
        entry={**r,'original_source_match':o.get(id),'plate_correspondence_diagnostics':[]}
        if id in o and o[id]['source_geometry_match_plausible']:
            src=reg.load(o[id]['source_preview_size_original_proxy'],root,'RGBA');p=r['registration']['transform_source_to_ref_xy'];wa=reg.warp(src[...,3],p,shape);pre=np.stack([reg.warp(src[...,k]*src[...,3],p,shape) for k in range(3)],axis=-1);wrgb=np.divide(pre,wa[...,None],out=np.zeros_like(pre),where=wa[...,None]>1e-6);other=np.dstack([wrgb,wa]);op=d/'aligned_original_proxy.png';Image.fromarray(np.uint8(np.clip(other*255+.5,0,255)),'RGBA').save(op);entry['aligned_original_proxy']=str(op)
            c2=wrgb*wa[...,None]+np.array(bg)*(1-wa[...,None]);err=np.max(np.abs(comp-c2),axis=-1)[region]
            entry['aligned_source_preview_vs_original_proxy_region']={'n':len(err),'mean_max_channel_8bit':float(err.mean()*255) if len(err) else None,'p95_max_channel_8bit':float(np.quantile(err,.95)*255) if len(err) else None,'approximate':True}
        for p in r['plates']:
            density=1-reg.load(p['file'],root,'L');mass=density.sum();edge=reg.edge_map(density[...,None]);strong=edge>.25;dist=ndi.distance_transform_edt(~(grad>.25))[strong];s=r['registration']['provisional_local_registration_usable']
            entry['plate_correspondence_diagnostics'].append({'title':p['title'],'field_density_mass':float(mass),'candidate_region_mass_pct':float(density[region].sum()/max(1e-9,mass)*100),'strong_edge_points':int(len(dist)),'strong_edge_nearest_source_distance_median_px':float(np.median(dist)) if len(dist)>4 else None,'strong_edge_nearest_source_distance_p90_px':float(np.quantile(dist,.90)) if len(dist)>4 else None,'strong_edge_near_source_pct_2px':float(np.mean(dist<=2)*100) if len(dist)>4 else None,'warning':'source gradients may be absent from a tonal/underbase form; descriptive only'})
        result['jobs'].append(entry); print(id,entry.get('aligned_source_preview_vs_original_proxy_region'),[(m['title'],round(m['candidate_region_mass_pct'],1),m['strong_edge_nearest_source_distance_p90_px']) for m in entry['plate_correspondence_diagnostics']],flush=True)
    (out/'registered-native.json').write_text(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False))

if __name__=='__main__':main()
