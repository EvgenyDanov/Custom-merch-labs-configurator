#!/usr/bin/env python3
"""Independent source-only diagnostic on frozen controls; no quotation/count.
Only source RGBA is used before the evaluation section. Candidate diagnostics
are not altered using reference masks or authored pigment labels.
"""
import argparse, hashlib, importlib.util, itertools, json, subprocess,time
from pathlib import Path
import numpy as np
from PIL import Image

HERE=Path(__file__).resolve().parent
def sha(x):return hashlib.sha256(np.ascontiguousarray(x).tobytes()).hexdigest()
def file_sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def canonical(x):return hashlib.sha256(json.dumps(x,sort_keys=True,allow_nan=False).encode()).hexdigest()

def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--samples',required=True,type=Path);ap.add_argument('--out',required=True,type=Path)
 ap.add_argument('--candidate-sha',required=True);ap.add_argument('--side',choices=['native','512'],default='native')
 args=ap.parse_args()
 candidate=HERE/'check-screen-local-mixture-fields.py'
 assert file_sha(candidate)==args.candidate_sha,'candidate drift'
 spec=importlib.util.spec_from_file_location('fields',candidate);mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
 manifest=json.loads((HERE/'check-screen-constructive-overlap-frozen.json').read_text())
 results=[]
 for case in manifest['cases']:
  p=args.samples/(case['id']+'.npz'); z=np.load(p,allow_pickle=False); native=np.dstack((z['rgb'],z['alpha']))
  assert sha(native)==case['sourceSha256']
  t=time.monotonic()
  if args.side=='native':
   raw=p.with_suffix('.rgba');raw.write_bytes(native.tobytes())
   anchors=json.loads(subprocess.check_output(['node','--import','tsx',str(HERE/'check-screen-constructive-overlap-source.mts'),str(raw),str(native.shape[1]),str(native.shape[0])],cwd=HERE.parent))
   source=native.astype(np.float32)/255
  else:
   png=p.with_suffix('.png');Image.fromarray(native).save(png)
   source,_,meta=mod.m.analyze_input(png,512,'#191919');anchors=meta['candidates']
  rgb=source[...,:3];visible=source[...,3]>.95
  pre=sha(source);pairs=mod.source_pairs(rgb,visible,anchors);evidence=[]
  for a,b in pairs:
   res=mod.pair_field(rgb,visible,a,b)
   if res is not None:evidence.append((a,b,*res))
  assert sha(source)==pre and sha(native)==case['sourceSha256']
  source_result={'anchors':anchors,'pairs':[[a,b] for a,b in pairs],'evidence':[r for a,b,r,_,_,_ in evidence],
                 'physical_form_count':None,'price':None}
  assert all(r['physical_form_count'] is None and r['automatic_removal_allowed'] is False for a,b,r,_,_,_ in evidence)
  # Evaluation only from here. Resize latent masks with nearest source pixels
  # for optional scaled path; avoid claiming mask registration at boundaries.
  masks=z['masks']; assert sha(masks)==case['latentSha256']
  if masks.shape[:2]!=visible.shape:
   indices=[np.minimum(np.floor(np.arange(n)*old/n).astype(int),old-1) for n,old in zip(visible.shape,masks.shape[:2])]
   masks=masks[np.ix_(*indices)]
  truth=masks>.1; truth_overlap=truth.sum(-1)>1
  palette=np.array(case['pigments'],float)
  # compare visible source regions for independent authored components; latent pigments
  # need not equal displayed source anchors (nonwhite substrate).
  independent=[visible&truth[...,i]&(~truth_overlap) for i in range(truth.shape[-1])]
  protected=[a for a in anchors if a.get('protected')]
  independent_metrics=[]
  lab=mod.m.lab_rgb(rgb)
  for i,q in enumerate(independent):
   if not q.any():continue
   med=np.median(lab[q],axis=0)
   dist=[float(np.linalg.norm(mod.m.lab_rgb(np.array(a['rgb'])[None,:]/255)[0]-med)) for a in protected]
   closest=protected[int(np.argmin(dist))]['rgb'] if dist else None
   independent_metrics.append({'latent_index':i,'pixels':int(q.sum()),'closest_protected_source_RGB':closest,'median_DE76':min(dist) if dist else None})
  rows=[]
  for a,b,r,pred,target,consensus in evidence:
   # Match observed endpoints to distinct authored color identities for scoring only,
   # if both within given predeclared 25-degree hue radius. No pair selection.
   indices=mod.match_pair(a,b,[{'display_rgb':list(c/255),'index':i} for i,c in enumerate(palette)])
   metrics={'consensus_pixels':int(consensus.sum()),'overlap_precision_any_authored':float(truth_overlap[consensus].mean()) if consensus.any() else None,
      'overlap_recall_any_authored':float((consensus&truth_overlap&visible).sum()/max(1,(truth_overlap&visible).sum())),
      'independent_consensus_pixels':[int((consensus&q).sum()) for q in independent]}
   if indices is not None:
    metrics['evaluation_pair_indices']=indices
    metrics['matched_reference']=mod.evaluate_reference(masks[...,indices],visible,pred,target,consensus)
   rows.append({**r,'evaluation':metrics})
  result={'id':case['id'],'category':case['category'],'policy':case['policy'],'source_sha':case['sourceSha256'],'source_result_sha':canonical(source_result),
     'source_shape':list(visible.shape),'source_pair_count':len(pairs),'source_anchor_count':len(anchors),'protected_anchor_count':len(protected),
     'independent_region_anchors':independent_metrics,'source_evidence':rows,'elapsed_seconds':time.monotonic()-t}
  results.append(result)
  print(case['id'],len(anchors),len(pairs),len(rows),'positive',sum(r.get('local_constructive_hypothesis',False) for r in rows),f"{result['elapsed_seconds']:.2f}s",flush=True)
 a,b=results[:2];assert a['source_result_sha']==b['source_result_sha'],'identical-source diagnostic contradiction'
 out={'schema':1,'candidate_sha':args.candidate_sha,'source_manifest_sha':file_sha(HERE/'check-screen-constructive-overlap-frozen.json'),'side':args.side,'physical_form_count':None,'price':None,'identical_source_result':True,'jobs':results}
 args.out.write_text(json.dumps(out,indent=2,allow_nan=False)+'\n')
if __name__=='__main__':main()
