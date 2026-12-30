import { MAX_PRINT_UPLOAD_BYTES,PRINT_UPLOAD_NAME } from '../../shared/printUpload';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import type { Db } from './db';
import { FontCatalog } from './fonts';
import { renderScreenProxy,type ScreenDecodedSourceInfo } from './export';
import type {Image} from '@napi-rs/canvas';
import {screenRescueConsistent,screenSamplesAgree,screenProtectedSpotsFit} from '../../shared/screenEvidence';
import { analyzeScreenRgba,screenSourceInks,type ScreenAnalysis } from '../../shared/screenAnalysis';
import {finalizeVerifiedV2SourcePalette} from '../../shared/screenAnalysisV2';
import {inspectScreenV5TextGroup} from './screenV5TextGroup';
import {inspectScreenV5DisjointRectGroup,inspectScreenV5VectorGroup,inspectScreenV5VectorComposition,inspectScreenV5MixedAuthoredGroup} from './screenV5Vector';
import {inspectScreenV4NativeGroup} from './screenV4NativeGroup';
import {inspectScreenV5StraightGroup} from './screenV5StraightGroup';
import {proveRasterGradient} from './screenGradientProof';
import type {V2Rgb} from '../../shared/screenV2Regions';
import { ScreenProxyInference } from './screenProxyInference';
import {canTryExactSourceSampling,exactSourceSamplingProof} from './screenExactSampling';
import {verifiedOpaqueMatteFrame} from './screenOpaqueMatteFrame';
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
const sourceStatKey=(full:string,stat:fs.Stats)=>JSON.stringify([full,stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs]);
function sourceIdentity(job:ScreenJob,file:string) {
  if(!PRINT_UPLOAD_NAME.test(file))throw new Error('Invalid source');
  const full=path.join(job.uploadsDir,file);
  const stat=fs.lstatSync(full);
  if(!stat.isFile()||stat.size<1||stat.size>MAX_PRINT_UPLOAD_BYTES)throw new Error('Invalid source bytes');
  const key=sourceStatKey(full,stat);
  return {full,key,size:stat.size};
}
function sourceDigest(job:ScreenJob,file:string) {
  const {full,key,size}=sourceIdentity(job,file);
  const old=hashes.get(key);if(old)return {key,hash:old};
  // Keep the worker's digest buffer bounded independently of the upload
  // ceiling; hash the exact bytes without retaining a full 40 MiB file.
  const digest=crypto.createHash('sha256'),buf=Buffer.allocUnsafe(Math.min(size,256*1024));
  const fd=fs.openSync(full,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try{
    const before=fs.fstatSync(fd);
    if(!before.isFile()||sourceStatKey(full,before)!==key)throw new Error('Source changed');
    let pos=0;
    while(pos<size){
      const read=fs.readSync(fd,buf,0,Math.min(buf.length,size-pos),pos);
      if(!read)throw new Error('Source changed');
      digest.update(buf.subarray(0,read));pos+=read;
    }
    if(sourceStatKey(full,fs.fstatSync(fd))!==key)throw new Error('Source changed');
  }finally{fs.closeSync(fd);}
  const hash=digest.digest('hex');
  if(sourceIdentity(job,file).key!==key)throw new Error('Source changed');
  hashes.set(key,hash);
  if(hashes.size>256)hashes.delete(hashes.keys().next().value!);
  return {key,hash};
}

const sourceKeys=(a:ScreenAnalysis)=>screenSourceInks(a.inks).map(c=>c.sourceHex.toLowerCase()).sort().join(',');
const confirmed=(a:ScreenAnalysis)=>a.status!=='empty'&&!a.formCountsUnconfirmed&&!a.reviewCodes?.includes('complex')&&!a.reviewCodes?.includes('invalid');
const literalRgb=(hex:string):V2Rgb=>[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
type PaintWitness={sourceHex:string;state:string;composed:{contributionMass:number}};
function literalPalette(paints:readonly PaintWitness[]){
  const live=paints.filter(p=>p.state==='visible'),total=live.reduce((sum,p)=>sum+p.composed.contributionMass,0);
  if(!Number.isFinite(total)||total<=0)return [];
  return live.map(p=>({rgb:literalRgb(p.sourceHex),coverage:p.composed.contributionMass*100/total}));
}
// The positive authored-source proof is scoped to the already rendered
// composition and uses only actual surviving literal paint contributions.
// This is an evidence route inside the current estimator, not a second
// pricing engine. Structural work limits, replay and the outer whole-job
// deadline apply; wall-clock progress must never select a cheaper palette.
// Any unsupported/costly/incomplete source falls back.
async function authoredProof(job:ScreenJob,prior:ScreenAnalysis,sources:(ReturnType<typeof sourceDigest>|null)[],fontCatalog:FontCatalog,proxy:Awaited<ReturnType<typeof renderScreenProxy>>,decoded:ReadonlyMap<string,ScreenDecodedSourceInfo>):Promise<ScreenAnalysis>{
  if(process.env.SCREEN_SEPARATION_V2==='0'||job.options.technology!=='plastisol'||prior.status==='empty'||prior.continuousToneUnconfirmed||
    prior.reviewCodes?.some(code=>code==='photo'||code==='invalid'))return prior;
  const layers=job.plan.layerIndices.map(i=>job.project.layers[i]);
  let palette:ReturnType<typeof literalPalette>=[],fractionalVector=false,exactHighStatic=false,opaqueTwoStopVector=false;
  if(layers.length>0&&layers.length<=8&&layers.every(l=>l?.visible&&l.type==='text'&&!l.file)){
    const declared=[...new Set(layers.map(l=>l.color?.toLowerCase()))].sort().join(',');
    if(confirmed(prior)&&sourceKeys(prior)===declared)return prior;
    const a=await inspectScreenV5TextGroup(job.product,job.project,job.plan,job.uploadsDir,
      {maxSide:512,maxDiagnosticColors:8,maxRenderPixels:4_000_000,retryHigher:false},id=>fontCatalog.ensureRegistered(id));
    if(a.reason==='accepted'&&a.completeVisibilityWitness&&a.composedReplay)palette=literalPalette(a.paints);
  }else if(layers.length===1){
    const l=layers[0],source=sources[job.plan.layerIndices[0]];
    // Native source identity and dimensions are known by the actual quote
    // path. Do not spend a worker deadline on an unbounded SVG proof.
    if(!l?.visible||l.type!=='image'||!l.file?.endsWith('.svg')||!source||
      !l.srcWidthPx||!l.srcHeightPx)return prior;
    if(l.srcWidthPx*l.srcHeightPx>262144){
      const a=await inspectScreenV5DisjointRectGroup(job.product,job.project,job.plan,job.uploadsDir,proxy,decoded,source.hash,confirmed(prior)?sourceKeys(prior).split(','):undefined);
      if(a&&a.sourceHash===source.hash)palette=literalPalette(a.paints);
    }else{
    // The new explicit gradient proof is a bounded rescue of unresolved
    // counts only. Do not spend extra render work or change a confirmed count.
    let a=await inspectScreenV5VectorGroup(job.product,job.project,job.plan,job.uploadsDir,
      {maxSide:512,maxDiagnosticColors:8,maxRenderPixels:5_000_000,fractionalPaintOpacity:true,singleInkGradient:!confirmed(prior),localLeafUse:true});
    // The usual route remains unchanged. Retry only its pre-render count
    // rejection, never spent pixel work, and only to confirm a previously
    // unresolved palette with 9–12 already detected exact source keys.
    if(a.sourceHash===source.hash&&a.reason==='diagnostic-work-budget'&&a.detail==='source-color-count-budget'&&
      prior.status==='manual'&&prior.formCountsUnconfirmed&&prior.reviewCodes?.length&&prior.reviewCodes.every(c=>c==='complex'||c==='form-limit')){
      const keys=sourceKeys(prior).split(',');
      if(keys.length>=9&&keys.length<=12&&new Set(keys).size===keys.length&&keys.every(k=>/^#[a-f0-9]{6}$/.test(k))){
        a=await inspectScreenV5VectorGroup(job.product,job.project,job.plan,job.uploadsDir,
          {maxSide:512,maxDiagnosticColors:keys.length,maxRenderPixels:5_000_000,exactStaticSourceColors:keys});
        exactHighStatic=true;
      }
    }
    // The existing one-ink opacity gradient remains untouched. A separate
    // literal two-stop source proof may run only after the normal parser
    // declined before rendering. Unlike a guessed raster corridor, two
    // explicit source colors can correct even a confirmed phantom overcount.
    if(a.sourceHash===source.hash&&a.reason==='unsupported-vector'&&a.gradientSyntaxPresent&&!exactHighStatic){
      const two=await inspectScreenV5VectorGroup(job.product,job.project,job.plan,job.uploadsDir,
        {maxSide:512,maxDiagnosticColors:8,maxRenderPixels:5_000_000,opaqueTwoStopGradient:true});
      if(two.sourceHash===source.hash&&two.reason==='accepted'&&two.opaqueTwoStopGradient&&two.canonicalHighParity&&two.completeVisibilityWitness&&two.nativeReplay&&two.composedReplay&&
        two.paints.every(p=>p.state==='visible')){a=two;opaqueTwoStopVector=true;}
    }
    if(a.sourceHash===source.hash&&a.reason==='accepted'&&a.completeVisibilityWitness&&a.nativeReplay&&a.composedReplay){palette=literalPalette(a.paints);fractionalVector=a.fractionalPaintOpacity===true;}
    }
  }else if(layers.length>=2&&layers.length<=4&&layers.every(l=>l?.visible&&l.type==='image'&&l.file?.endsWith('.svg'))){
    const a=await inspectScreenV5VectorComposition(job.product,job.project,job.plan,job.uploadsDir,
      {maxSide:512,maxDiagnosticColors:8,maxRenderPixels:5_000_000,localLeafUse:true,...(confirmed(prior)?{confirmedSourceKeys:sourceKeys(prior).split(',')}: {})});
    if(a&&a.sourceHashes.every((v,i)=>v===sources[job.plan.layerIndices[i]]?.hash))palette=literalPalette(a.paints);
  }else if(layers.length>=2&&layers.length<=4&&layers.filter(l=>l?.visible&&l.type==='image'&&l.file?.endsWith('.svg')).length===1&&layers.every(l=>l?.visible&&(l.type==='image'&&l.file?.endsWith('.svg')||l.type==='text'&&!l.file))){
    const a=await inspectScreenV5MixedAuthoredGroup(job.product,job.project,job.plan,job.uploadsDir,
      {maxSide:512,maxDiagnosticColors:8,maxRenderPixels:5_000_000,localLeafUse:true,...(confirmed(prior)?{confirmedSourceKeys:sourceKeys(prior).split(',')}: {})},id=>fontCatalog.ensureRegistered(id));
    if(a&&a.sourceHash===sources[a.sourceLayerIndex]?.hash)palette=literalPalette(a.paints);
  }
  if(!palette.length)return prior;
  const result=finalizeVerifiedV2SourcePalette(palette,job.options,'authored');
  // Do not perturb previously confirmed source keys or effect references
  // where the actual source palette and physical form rows agree.
  if(!result||exactHighStatic&&(sourceKeys(prior)!==sourceKeys(result)||prior.inks.length!==result.inks.length)||confirmed(prior)&&sourceKeys(prior)===sourceKeys(result)&&prior.inks.length===result.inks.length)return prior;
  if(opaqueTwoStopVector)return {...result,mode:'tonal',reason:[result.reason,'Исходные краски авторского градиента подтверждены; промежуточные оттенки воспроизводятся растровым переходом. Плотности и наложения проверит технолог.'].filter(Boolean).join(' ')};
  return fractionalVector?{...result,mode:'tonal',reason:[result.reason,'Прозрачность авторских элементов предполагает растровое нанесение; плотности и наложения проверит технолог.'].filter(Boolean).join(' ')}:result;
}

// A small exact native RGB palette can contain narrow genuine shapes that
// disappear or turn into interpolation colors in the 512px source proxy.
// This witness is not a new inference engine: use the existing finalizer,
// with full placement, independent opaque native geometry and actual-render
// replay required for each color. Never infer a knockout or mixed ink.
async function nativeLiteralProof(job:ScreenJob,prior:ScreenAnalysis,sources:(ReturnType<typeof sourceDigest>|null)[]):Promise<ScreenAnalysis|undefined>{
 if(process.env.SCREEN_SEPARATION_V2==='0'||job.options.technology!=='plastisol'||prior.status==='empty'||prior.continuousToneUnconfirmed||
  prior.reviewCodes?.some(c=>c==='photo'||c==='invalid')||job.plan.layerIndices.length!==1||job.project.layers.filter(x=>x.visible).length!==1)return;
 const i=job.plan.layerIndices[0],l=job.project.layers[i],source=sources[i];
 const smallLimit=1048576,pixels=(l?.srcWidthPx??0)*(l?.srcHeightPx??0);
 const large=pixels>smallLimit,limit=large?2097152:smallLimit;
 if(!l?.visible||l.type!=='image'||!l.file||!(/\.(?:png|webp|svg)$/.test(l.file))||!source||!Number.isSafeInteger(pixels)||pixels<1||pixels>limit||large&&!l.file.endsWith('.png')||l.file.endsWith('.svg')&&pixels>262144)return;
 // Larger source is a deliberately narrower PRICE-abstention rescue:
 // never revise an already confirmed count, never add or merge colors,
 // and never use this to override photo/material/ink-book conflicts.
 // The complete exact source palette must have been detected already,
 // and the independent source+actual composition replay must agree.
 if(large&&(prior.status!=='manual'||!prior.formCountsUnconfirmed||!prior.reviewCodes?.length||!prior.reviewCodes.every(c=>c==='complex'||c==='form-limit')))return;
 const keys=large?sourceKeys(prior).split(','):undefined;
 if(keys&&(!keys.length||keys.length>4||keys.some(k=>!/^#[0-9a-f]{6}$/.test(k))))return;
 const q=await inspectScreenV5StraightGroup(job.product,job.project,job.plan,job.uploadsDir,{maxSide:512,maxColors:large?4:8,maxPixels:limit,...(keys?{binaryAlphaOnly:true,coherentSourceKeys:keys}: {})});
 if(q.reason!=='accepted'||q.sourceHash!==source.hash||!q.witnesses.length||q.witnesses.some(w=>!w.nativeIndependent||!w.nativeOpaquePixels||!w.proxyPositivePixels||!w.proxyOpaquePositivePixels||!Number.isFinite(w.proxyMass)||w.proxyMass<=0))return;
 const total=q.witnesses.reduce((sum,w)=>sum+w.proxyMass,0);
 if(!Number.isFinite(total)||total<=0)return;
 const result=finalizeVerifiedV2SourcePalette(q.witnesses.map(w=>({rgb:w.rgb,coverage:100*w.proxyMass/total})),job.options,'native-literal');
 if(!result||large&&(sourceKeys(prior)!==sourceKeys(result)||prior.inks.length!==result.inks.length))return;
 if(confirmed(prior)&&sourceKeys(prior)===sourceKeys(result)&&prior.inks.length===result.inks.length)return prior;
 return result;
}

// Original PNG or strict lossless WebP may lose its opacity ladder in the smooth proxy.
// Actual source and geometry must be independently replayed before changing
// the estimate. Composite/straight/color quantization are NOT activated.
async function nativeAlphaProof(job:ScreenJob,prior:ScreenAnalysis,sources:(ReturnType<typeof sourceDigest>|null)[]):Promise<ScreenAnalysis|undefined>{
 if(process.env.SCREEN_SEPARATION_V2==='0'||job.options.technology!=='plastisol'||prior.status==='empty'||prior.continuousToneUnconfirmed||
   prior.reviewCodes?.some(c=>c==='photo'||c==='invalid')||job.plan.layerIndices.length!==1)return;
 const i=job.plan.layerIndices[0],l=job.project.layers[i],source=sources[i];
 if(!l?.visible||l.type!=='image'||!l.file||!(/\.(?:png|webp|svg)$/.test(l.file))||!source||!l.srcWidthPx||!l.srcHeightPx||job.project.layers.filter(x=>x.visible).length!==1)return;
 const pixels=l.srcWidthPx*l.srcHeightPx,smallLimit=262144,largeLimit=524288,large=pixels>smallLimit;
 // Larger inputs use ONLY the bounded discrete ladder witness, never the
 // general local/composite search. Skip already small confirmed palettes;
 // the cost guard is independent of the configured press limit.
 if(!Number.isSafeInteger(pixels)||pixels<1||pixels>largeLimit||l.file.endsWith('.svg')&&large||large&&prior.inks.length<5&&!prior.formCountsUnconfirmed)return;
 const q=await inspectScreenV4NativeGroup(job.product,job.project,job.plan,job.uploadsDir,{maxSide:512,maxDiagnosticColors:8,maxNativeWork:15_000_000,maxPixels:large?largeLimit:smallLimit,alphaFamilyOnly:true});
 const h=q.hypotheses.find(x=>x.method==='alpha-family');
 if(q.reason!=='accepted'||q.sourceHash!==source.hash||!h||h.inkWitnesses.some(x=>!x.nativePurePixels||!x.proxyPurePixels||!x.proxyContributionPixels))return;
 const total=h.inkWitnesses.reduce((s,x)=>s+x.proxyContributionMass,0);if(!Number.isFinite(total)||total<=0)return;
 const result=finalizeVerifiedV2SourcePalette(h.inkWitnesses.map(x=>({rgb:x.rgb,coverage:100*x.proxyContributionMass/total})),job.options,'alpha-density');
 if(!result)return;
 if(confirmed(prior)&&sourceKeys(prior)===sourceKeys(result)&&prior.inks.length===result.inks.length)return prior;
 return result;
}

async function run(job:ScreenJob):Promise<ScreenJobResult> {
  const started=performance.now();
  const fontCatalog=new FontCatalog({dataDir:job.dataDir,getSetting:()=>job.fontManifest} as unknown as Db);
  // Read only trusted canonical project/group data supplied by the main process.
  const sources=job.project.layers.map(layer=>layer.type==='image'&&layer.file?sourceDigest(job,layer.file):null);
  const imageCache=new Map<string,Image>();
  const primaryDecoded=new Map<string,ScreenDecodedSourceInfo>();
  const sample=(maxSide:number,smooth:boolean,plan=job.plan,decodedSources?:Map<string,ScreenDecodedSourceInfo>)=>renderScreenProxy(job.product,job.project,plan,job.uploadsDir,
    id=>fontCatalog.ensureRegistered(id),maxSide,{imageSmoothingEnabled:smooth,imageCache,decodedSources});
  const proxy=await sample(512,true,job.plan,primaryDecoded);
  let visible=false;for(let i=3;i<proxy.rgba.length;i+=4)if(proxy.rgba[i]){visible=true;break;}
  let analysis=analyze(proxy.rgba,proxy.width,proxy.height,job.options);
  // Only retry an already inconclusive non-photo composition, with worker-
  // verified geometric opaque frame metadata. The complete existing V2
  // analysis/suitability still runs; no direct color merging or result force.
  if(process.env.SCREEN_SEPARATION_V2!=='0'&&visible&&analysis.status==='manual'&&analysis.formCountsUnconfirmed&&!analysis.continuousToneUnconfirmed&&
    analysis.reviewCodes?.length&&analysis.reviewCodes.every(c=>c==='complex'||c==='form-limit')){
    try{
      // The new large-alpha stream may spend at most one second and never
      // starts/continues beyond this worker-run checkpoint. The hard outer
      // 6s quote deadline and existing intrinsic/normal paths are unchanged.
      const frame=await verifiedOpaqueMatteFrame(job,proxy,imageCache,primaryDecoded,started+3000,job.project.layers.length===1?sources[0]?.hash:undefined);
      if(frame){
        const contextual=analyze(proxy.rgba,proxy.width,proxy.height,{...job.options,sourceOpaqueFrame:frame});
        if(contextual.reviewCodes?.includes('photo')||contextual.continuousToneUnconfirmed||
          contextual.evidence?.opaqueDarkMatte&&!contextual.formCountsUnconfirmed)analysis=contextual;
      }
    }catch{/* No source proof: preserve original analysis. */}
  }
  const literal=visible?await nativeLiteralProof(job,analysis,sources).catch(()=>undefined):undefined;
  // A verified literal result has already replayed the actual composition.
  // Returning through the common identity path below avoids contradictory
  // generic resampling or density rescue on the identical verified palette.
  if(literal)analysis=literal;
  // A proved literal or density source already independently replays the
  // actual composed proxy. Try the bounded single-source density witness before
  // generic resampling, with no elapsed-time-dependent palette decision.
  const nativeAlpha=visible&&!literal?await nativeAlphaProof(job,analysis,sources).catch(()=>undefined):undefined;
  if(nativeAlpha)analysis=nativeAlpha;
  const nativeVerified=!!literal||!!nativeAlpha;
  // A small original scaled UP can show several interpolated RGB bands on
  // the smooth proxy. If the two analyses corroborate the exact source
  // swatches at native-or-higher resolution, use the unfiltered result.
  // Never apply to a continuous-tone conflict or a potentially lost texel.
  if(!nativeVerified&&process.env.SCREEN_SEPARATION_V2!=='0'&&visible&&canTryExactSourceSampling(job,proxy.width,proxy.height,analysis)){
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
  if(!nativeVerified&&visible&&analysis.resampleEligible&&job.options.technology==='plastisol'&&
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
    if(unique.length>MAX_REGIONS&&!analysis.reviewCodes?.includes('photo')&&!analysis.formCountsUnconfirmed){
      // Never approve a group after leaving potentially relevant image
      // regions unexamined. This applies only to unusually large composites.
      analysis={...analysis,status:'manual',formCountsUnconfirmed:true,inference:undefined,reviewCodes:[...new Set([...(analysis.reviewCodes??[]).filter(code=>code!=='form-limit'),'complex' as const])],
        reason:['Слишком много отдельных изображений в общей печатной группе; требуется проверка полноцветных областей.',analysis.reason].filter(Boolean).join(' '),resampleEligible:false};
    }
  }
  if(visible&&!nativeVerified)analysis=await authoredProof(job,analysis,sources,fontCatalog,proxy,primaryDecoded).catch(()=>analysis);
  const source=sources[job.plan.layerIndices[0]];
  if(visible&&!nativeVerified&&source&&process.env.SCREEN_SEPARATION_V2!=='0'){
    const gradient=await proveRasterGradient(job,analysis,source.hash,proxy,sample,started+5000).catch(()=>undefined);
    if(gradient)analysis=gradient;
  }
  if(job.project.layers.some((layer,i)=>layer.type==='image'&&layer.file&&sourceIdentity(job,layer.file).key!==sources[i]?.key))throw new Error('Source changed');
  const designKey=crypto.createHash('sha256').update(JSON.stringify([job.geometryKey,sources.map(s=>s?.hash??null)])).digest('hex');
  return {analysis,designKey,visible};
}

if(parentPort)parentPort.on('message',(job:ScreenJob)=>{
  void run(job).then(value=>parentPort!.postMessage(value),()=>parentPort!.postMessage(null));
});
