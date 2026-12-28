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
import { ScreenProxyInference } from './screenProxyInference';
import {canTryExactSourceSampling,exactSourceSamplingProof} from './screenExactSampling';
import { SCREEN_PHOTOGRAPHIC_REASON } from '../../shared/screenPhotoSuitability';
import { layerExtent } from '../../shared/prints';
import type { ScreenJob, ScreenJobResult } from './screenQuote';

// A source identity includes the original bytes, not just the colors of the proxy.
// This prevents a visibly similar low-resolution rendering from accidentally sharing forms.
const hashes=new Map<string,string>();
// The v2 feature branch is testable through the normal constructor. Keep an
// explicit rollback switch for comparative tests and staging.
const v2Inference=new ScreenProxyInference();
const analyze=process.env.SCREEN_SEPARATION_V2==='0'?analyzeScreenRgba:v2Inference.analyze.bind(v2Inference);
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
  const sample=(maxSide:number,smooth:boolean,plan=job.plan)=>renderScreenProxy(job.product,job.project,plan,job.uploadsDir,
    id=>fontCatalog.ensureRegistered(id),maxSide,{imageSmoothingEnabled:smooth,imageCache});
  const proxy=await sample(512,true);
  let visible=false;for(let i=3;i<proxy.rgba.length;i+=4)if(proxy.rgba[i]){visible=true;break;}
  let analysis=analyze(proxy.rgba,proxy.width,proxy.height,job.options);
  // A small original scaled UP can show several interpolated RGB bands on
  // the smooth proxy. If the two analyses corroborate the exact source
  // swatches at native-or-higher resolution, use the unfiltered result.
  // Never apply to a continuous-tone conflict or a potentially lost texel.
  if(process.env.SCREEN_SEPARATION_V2!=='0'&&visible&&canTryExactSourceSampling(job,proxy.width,proxy.height,analysis)){
    const nearest=await sample(512,false);
    const near=analyze(nearest.rgba,nearest.width,nearest.height,job.options);
    if(exactSourceSamplingProof(analysis,near,nearest.rgba))analysis={...near,
      reason:[near.reason,'Исходные плашечные цвета подтверждены второй выборкой без интерполяции.'].filter(Boolean).join(' ')};
  }
  // A resampled preview can create RGB shades that are not independent inks.
  // Ordinary accepted spot/raster estimates keep the existing fast path. For
  // a color-count-only abstention, require agreement of two different actual
  // composition samplings (larger smooth raster and source-preserving nearest).
  // This never changes the render/export or overrides a fabrication constraint,
  // missing book, ambiguous fabric choice, or independent hue evidence.
  if(visible&&analysis.resampleEligible&&job.options.technology==='plastisol'&&
    // resampleEligible already checks the physical independent-spot floor,
    // including the shared white form.
    job.project.layers.some(l=>l.type==='image'&&Math.max(l.srcWidthPx??0,l.srcHeightPx??0)>512)){
    const high=await sample(1024,true);
    const hi=analyze(high.rgba,high.width,high.height,job.options);
    const sufficientlyModeled=(a:typeof analysis)=>a.mode!=='tonal'||(a.evidence?.modeledCoverage??0)>=90;
    if(hi.status==='ok'&&sufficientlyModeled(hi)&&screenRescueConsistent(analysis,hi,analysis.evidence?.independentSpots)){
      const nearest=await sample(512,false);
      const near=analyze(nearest.rgba,nearest.width,nearest.height,job.options);
      if(near.status==='ok'&&sufficientlyModeled(near)&&screenSamplesAgree(hi,near)&&
        screenRescueConsistent(analysis,near,analysis.evidence?.independentSpots)&&
        screenProtectedSpotsFit(hi,near.evidence?.independentSpots??[])&&screenProtectedSpotsFit(near,hi.evidence?.independentSpots??[])){
        analysis={...hi,reason:[hi.reason,'Предварительный подбор подтверждён двумя способами выборки исходных оттенков.'].filter(Boolean).join(' ')};
      }
    }
  }
  // A small photo may be diluted by a much larger neighbouring spot graphic
  // in the 512px group proxy. Check bounded physical subregions, rendering
  // the SAME ordered composition (including covering layers and clipping),
  // never inspecting an occluded original in isolation. Do not replace the
  // whole-group palette or claim a form count from a subregion.
  if(visible&&analysis.inks.length&&!analysis.reviewCodes?.includes('photo')&&job.project.layers.length>1){
    const g=job.plan,fullArea=(g.x1-g.x0)*(g.y1-g.y0);
    const regions=job.project.layers.flatMap(layer=>{
      if(layer.type!=='image'||Math.min(layer.srcWidthPx??0,layer.srcHeightPx??0)<32)return [];
      const b=layerExtent(layer),x0=Math.max(g.x0,b.x0),y0=Math.max(g.y0,b.y0),x1=Math.min(g.x1,b.x1),y1=Math.min(g.y1,b.y1);
      const area=(x1-x0)*(y1-y0);
      if(x1<=x0||y1<=y0||area>=fullArea*.85)return [];
      return [{...g,x0,y0,x1,y1}];
    });
    const unique=[...new Map(regions.map(r=>[JSON.stringify([r.x0,r.y0,r.x1,r.y1]),r])).values()];
    const MAX_REGIONS=8;
    for(const region of unique.slice(0,MAX_REGIONS)){
      const sub=await sample(384,true,region);
      const check=analyze(sub.rgba,sub.width,sub.height,job.options);
      if(check.reviewCodes?.includes('photo')){
        analysis={...analysis,status:'manual',formCountsUnconfirmed:true,inference:undefined,reviewCodes:[...new Set([...(analysis.reviewCodes??[]),'photo' as const])],
          reason:[SCREEN_PHOTOGRAPHIC_REASON,analysis.reason].filter(Boolean).join(' '),resampleEligible:false};
        break;
      }
      if(check.continuousToneUnconfirmed&&!analysis.continuousToneUnconfirmed){
        // A smaller independent continuous field can survive only in the
        // actual composition subregion. Treat it as unconfirmed even without
        // a confident photo label; continue looking for a definite photo.
        analysis={...analysis,status:'manual',formCountsUnconfirmed:true,continuousToneUnconfirmed:true,inference:undefined,
          reviewCodes:[...new Set([...(analysis.reviewCodes??[]).filter(code=>code!=='form-limit'),'complex' as const])],
          reason:['В отдельной области макета не подтверждено воспроизведение непрерывных цветовых переходов; требуется проверка технологом.',analysis.reason].filter(Boolean).join(' '),resampleEligible:false};
      }
    }
    if(unique.length>MAX_REGIONS&&!analysis.reviewCodes?.includes('photo')&&(analysis.status==='ok'||analysis.reviewCodes?.every(c=>c==='form-limit'))){
      // Never approve a group after leaving potentially relevant image
      // regions unexamined. This applies only to unusually large composites.
      analysis={...analysis,status:'manual',reviewCodes:[...new Set([...(analysis.reviewCodes??[]),'complex' as const])],
        reason:['Слишком много отдельных изображений в общей печатной группе; требуется проверка полноцветных областей.',analysis.reason].filter(Boolean).join(' '),resampleEligible:false};
    }
  }
  if(job.project.layers.some((layer,i)=>layer.type==='image'&&layer.file&&sourceIdentity(job,layer.file).key!==sources[i]?.key))throw new Error('Source changed');
  const designKey=crypto.createHash('sha256').update(JSON.stringify([job.geometryKey,sources.map(s=>s?.hash??null)])).digest('hex');
  return {analysis,designKey,visible};
}

if(parentPort)parentPort.on('message',(job:ScreenJob)=>{
  void run(job).then(value=>parentPort!.postMessage(value),()=>parentPort!.postMessage(null));
});
