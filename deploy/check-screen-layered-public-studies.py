"""Aggregate known native source layers + actual named spot channels.
Input local authorized NPZ from generic layer extractor; explicit public roles/ROI.
No physical ink calibration, no code from vendor, no raw art Git.
"""
import argparse,importlib.util,json
from pathlib import Path
import numpy as np
from PIL import Image

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--samples-dir',type=Path,required=True);p.add_argument('--helper',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--private-samples-dir',type=Path);a=p.parse_args();D=a.samples_dir
 spec=importlib.util.spec_from_file_location('r',a.helper);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 cfg=[('Beatles','beatles',[0,.035,1,.965],[0],[(1,'light-midtone'),(2,'dark-gray'),(3,'black-ink'),(4,'highlight-white')],'light/off-white'),('BobMarley','bob',[354/8542,431/11492,8188/8542,11061/11492],[1],[(2,'underbase-white'),(3,'chromatic-ink'),(4,'chromatic-ink'),(5,'chromatic-ink'),(6,'chromatic-ink'),(7,'highlight-white')],'black'),('Butterfly','butterfly',[0,.05,1,.94],[0],[(1,'underbase-white'),(2,'chromatic-ink'),(3,'chromatic-ink'),(4,'black-ink'),(5,'highlight-white')],'documented five-screen construction; substrate mock reference excluded')]
 out=[]
 for name,j,roi,substrate,selected,fabric in cfg:
  z=np.load(D/f'{j}-layer-probe.npz');rgb=z['rgb'];alpha=z['alpha'];masks=z['masks'];layer=json.loads((D/f'{j}-layer-metadata.json').read_text());psd=D/f'{j}-seps.psd'
  # Use a direct metadata resource read for actual channel names/display/profile.
  import struct
  with psd.open('rb') as f:
   f.read(26);n=struct.unpack('>I',f.read(4))[0];f.seek(n,1);nr=struct.unpack('>I',f.read(4))[0];meta=m.resources_info(f.read(nr))
  route={'id':'documented-primary','substrate':fabric,'selectionEvidence':'official PhotoshopSilkScreen named print sequence; exclude unnumbered substrate/reference, technical marks cropped','selected':[{'index':i,'role':k} for i,k in selected]};routes=[route]
  if j=='bob':routes.append({'id':'optional-no-base','substrate':'black, high-opacity ink conditional demo','selectionEvidence':'official study permits omitting white base with suitable high-opacity inks; not an approved universal route','selected':route['selected'][1:]})
  res,priv=m.summarize(np.concatenate([rgb,1-masks],-1),meta,routes,substrate,roi);priv['alpha']=alpha;priv['embedded_rgb']=z['embedded_rgb'];
  if 'rgb_srgb' in z.files:priv['rgb_srgb']=z['rgb_srgb']
  active=priv['active'];source_roi=priv['source_roi'];vis=(alpha>.95)&source_roi
  chroma=rgb.max(-1)-rgb.min(-1)
  evidence={'opaqueLayerWithinROI':float((alpha[source_roi]>.95).mean()),'neutralWithinLayerROI8':float((chroma[vis]<=8/255).mean()),'chromaMedianP90_8':(np.quantile(chroma[vis],[.5,.9])*255).tolist(),'sourceLayerVsCompositeMeanAbs8':float(np.mean(np.abs(rgb[vis]-z['embedded_rgb'][vis]))*255),'activeReferenceAlphaUnder95Pct':float(np.mean(alpha[active]<.95))}
  if j=='butterfly':
   if (D/'butterfly-original.png').exists():
    proxy=np.asarray(Image.open(D/'butterfly-original.png').convert('RGB').resize((rgb.shape[1],rgb.shape[0]),Image.Resampling.BOX),np.float32)/255;priv['rgb_original_proxy']=proxy
    evidence['suppliedOriginalProxyVsNativeLayerMeanAbs8']=float(np.mean(np.abs(proxy-rgb))*255);evidence['suppliedOriginalProxyVsNativeLayerActiveMeanAbs8']=float(np.mean(np.abs(proxy[active]-rgb[active]))*255)
   R,G,B=rgb[...,0],rgb[...,1],rgb[...,2];hue=(np.arctan2(np.sqrt(3)*(G-B),2*R-G-B)/(2*np.pi)+1)%1
   green=(hue>=70/360)&(hue<=160/360)&(chroma>.12)&(rgb.max(-1)>.2)&source_roi;both=(masks[...,2]>.1)&(masks[...,3]>.1)
   evidence['sourceDefinedGreen']={'points':int(green.sum()),'selectedActive':int((green&active).sum()),'blueYellowOverlapFractionInGreen':float((green&both).sum()/max(1,green.sum())),'allArtworkOverlapBlueYellow':float((active&both).sum()/active.sum())}
  if j=='bob':
   if (D/'bob-aligned-probe.npz').exists() and (D/'bob-registration.json').exists():
    q=np.load(D/'bob-aligned-probe.npz');priv['rgb_original_proxy']=q['rgb'];valid=q['source_valid']&vis;evidence['suppliedJPEGApproxRegistration']=json.loads((D/'bob-registration.json').read_text());evidence['suppliedJPEGAlignedVsNativeLayerMeanAbs8']=float(np.mean(np.abs(q['rgb'][valid]-priv.get('rgb_srgb',rgb)[valid]))*255)
   u,v=masks[...,0][source_roi],masks[...,2][source_roi];evidence['unnumberedAuxWhiteVsNumberedBase']={'mae8':float(np.mean(np.abs(u-v))*255),'densityContainment':float(np.minimum(u,v).sum()/min(u.sum(),v.sum())),'fullAuxExcluded':True}
  out.append({'id':name,'sourceLayerMetadata':layer,'spotMetadata':meta,'diagnosticEvidence':evidence,**res})
  if a.private_samples_dir:a.private_samples_dir.mkdir(exist_ok=True,parents=True);np.savez_compressed(a.private_samples_dir/f'{name}-sample.npz',**priv)
  print(name,'source',layer['sourceLayer']['name'],'chroma',evidence['chromaMedianP90_8'],'overlap',[(x['id'],x['selectedCandidateFormCount'],x['multipleAllOver10'],x['multipleNonwhiteOver10']) for x in res['routes']],flush=True)
 a.out.write_text(json.dumps({'caveat':'official educational samples, PSD source-layer native points exact geometry; raw/source sRGB proxy separate and explicitly identified; actual spot-density polarity; no calibrated pigment nor production certification','jobs':out},indent=2,ensure_ascii=False,allow_nan=False))
if __name__=='__main__':main()
