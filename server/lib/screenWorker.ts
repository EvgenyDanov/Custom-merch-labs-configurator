import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import type { Db } from './db';
import { FontCatalog } from './fonts';
import { renderScreenProxy } from './export';
import type {Image} from '@napi-rs/canvas';
import {screenRescueConsistent,screenSamplesAgree,screenProtectedSpotsFit} from '../../shared/screenEvidence';
import { analyzeScreenRgba } from '../../shared/screenAnalysis';
import type { ScreenJob, ScreenJobResult } from './screenQuote';

// A source identity includes the original bytes, not just the colors of the proxy.
// This prevents a visibly similar low-resolution rendering from accidentally sharing forms.
const hashes=new Map<string,string>();
function sourceIdentity(job:ScreenJob,file:string) {
  if(!/^[a-f0-9-]{36}\.(?:png|jpg|svg)$/i.test(file))throw new Error('Invalid source');
  const full=path.join(job.uploadsDir,file);
  const stat=fs.lstatSync(full);
  if(!stat.isFile()||stat.size<1||stat.size>20*1024*1024)throw new Error('Invalid source bytes');
  const key=JSON.stringify([full,stat.size,stat.mtimeMs,stat.ctimeMs]);
  return {full,key};
}
function sourceDigest(job:ScreenJob,file:string) {
  const {full,key}=sourceIdentity(job,file);
  const old=hashes.get(key);if(old)return {key,hash:old};
  const hash=crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  if(sourceIdentity(job,file).key!==key)throw new Error('Source changed');
  hashes.set(key,hash);
  if(hashes.size>256)hashes.delete(hashes.keys().next().value!);
  return {key,hash};
}

async function run(job:ScreenJob):Promise<ScreenJobResult> {
  const fontCatalog=new FontCatalog({dataDir:job.dataDir,getSetting:()=>job.fontManifest} as unknown as Db);
  // Read only trusted canonical project/group data supplied by the main process.
  const sources=job.project.layers.map(layer=>layer.type==='image'&&layer.file?sourceDigest(job,layer.file):null);
  const imageCache=new Map<string,Image>();
  const sample=(maxSide:number,smooth:boolean)=>renderScreenProxy(job.product,job.project,job.plan,job.uploadsDir,
    id=>fontCatalog.ensureRegistered(id),maxSide,{imageSmoothingEnabled:smooth,imageCache});
  const proxy=await sample(512,true);
  let visible=false;for(let i=3;i<proxy.rgba.length;i+=4)if(proxy.rgba[i]){visible=true;break;}
  let analysis=analyzeScreenRgba(proxy.rgba,proxy.width,proxy.height,job.options);
  // A resampled preview can create RGB shades that are not independent inks.
  // Ordinary accepted spot/raster estimates keep the existing fast path. For
  // a color-count-only abstention, require agreement of two different actual
  // composition samplings (larger smooth raster and source-preserving nearest).
  // This never changes the render/export or overrides a fabrication constraint,
  // missing book, ambiguous fabric choice, or independent hue evidence.
  if(visible&&analysis.resampleEligible&&job.options.technology==='plastisol'&&
    (analysis.evidence?.independentSpots.length??0)+analysis.inks.filter(i=>i.role==='underbase').length<=job.options.maxForms&&
    job.project.layers.some(l=>l.type==='image'&&Math.max(l.srcWidthPx??0,l.srcHeightPx??0)>512)){
    const high=await sample(1024,true);
    const hi=analyzeScreenRgba(high.rgba,high.width,high.height,job.options);
    const sufficientlyModeled=(a:typeof analysis)=>a.mode!=='tonal'||(a.evidence?.modeledCoverage??0)>=90;
    if(hi.status==='ok'&&sufficientlyModeled(hi)&&screenRescueConsistent(analysis,hi,analysis.evidence?.independentSpots)){
      const nearest=await sample(512,false);
      const near=analyzeScreenRgba(nearest.rgba,nearest.width,nearest.height,job.options);
      if(near.status==='ok'&&sufficientlyModeled(near)&&screenSamplesAgree(hi,near)&&
        screenRescueConsistent(analysis,near,analysis.evidence?.independentSpots)&&
        screenProtectedSpotsFit(hi,near.evidence?.independentSpots??[])&&screenProtectedSpotsFit(near,hi.evidence?.independentSpots??[])){
        analysis={...hi,reason:[hi.reason,'Предварительный подбор подтверждён двумя способами выборки исходных оттенков.'].filter(Boolean).join(' ')};
      }
    }
  }
  if(job.project.layers.some((layer,i)=>layer.type==='image'&&layer.file&&sourceIdentity(job,layer.file).key!==sources[i]?.key))throw new Error('Source changed');
  const designKey=crypto.createHash('sha256').update(JSON.stringify([job.geometryKey,sources.map(s=>s?.hash??null)])).digest('hex');
  return {analysis,designKey,visible};
}

if(parentPort)parentPort.on('message',(job:ScreenJob)=>{
  void run(job).then(value=>parentPort!.postMessage(value),()=>parentPort!.postMessage(null));
});
