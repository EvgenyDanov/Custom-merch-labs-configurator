/** Offline-only backward model selection. An RGB reconstruction is not a
 * physical screen separation, and the number of presses is intentionally
 * absent. Palette priors are supplied; deterministic disjoint spatial blocks
 * select a single backward path before any held-out loss is consulted. */
import type {V2Rgb} from './screenV2Regions';
import type {V4CandidateEvidence,V4CandidateReport} from './screenV4Candidates';
import type {V4TonalFamily,V4TonalEvidence} from './screenV4Tonal';
import {fitScreenV4Overprint,screenV4ReplayOverprint,type ScreenV4OverprintOptions,type ScreenV4OverprintResult} from './screenV4Overprint';
import {validateV4Spatial,v4SpatialPartition,v4SpatialPartitionBlockSize,type V4SpatialValidation} from './screenV4SpatialValidation';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4SparsePaletteOptions {
  substrateRgb?:V2Rgb;whiteBase?:ScreenV4OverprintOptions['whiteBase'];models?:ScreenV4OverprintOptions['models'];
  opaqueSpace?:ScreenV4OverprintOptions['opaqueSpace'];exhaustive?:boolean;
  allowFabricEndpoint?:boolean;allowWhiteBaseArtwork?:boolean;
  /** Resource bounds only; none is a desired physical palette size. */
  maxSide?:number;maxTrials?:number;maxTotalWork?:number;maxFitWork?:number;maxNativeAuditPixels?:number;
  protectedColors?:readonly V2Rgb[];
  tonalFamilies?:readonly V4TonalFamily[];tonalPalette?:readonly V2Rgb[];tonalEvidence?:readonly V4TonalEvidence[];
}
export interface V4SparseMetric {coverage:number;p95:number;mean:number;max:number;work:number;complete:boolean;exhaustive:boolean;visibleMass:number}
export interface V4SparseSpatial {
  accepted:boolean;sourceAccepted:boolean;baselineAccepted:boolean;relativeAccepted:boolean;
  missingFeatureComponents:number;relativeMissingFeatureComponents:number;reasons:string[];relativeP95:number;
}
export interface V4SparseFitComparison {baseline:V4SparseMetric;alternative:V4SparseMetric;relativeAccepted:boolean;spatial?:V4SparseSpatial}
export interface V4SparsePrior {
  rgb:V2Rgb;index:number;protected:boolean;
  reason:'independent-source'|'explicit-protection'|'unknown-source'|'no-positive-local-evidence'|'reserved-neutral'|'local-witness'|'tonal-witness';
  endpoints:V2Rgb[];positiveComplete:boolean;
}
export interface V4SparseTrial {step:number;removed:V2Rgb;remaining:V2Rgb[];train:V4SparseMetric;passed:boolean;chosen:boolean;reason:string;relative?:V4SparseSpatial}
export interface V4SparsePaletteReport {
  physicalInkCountCertified:false;automaticPriceAllowed:false;diagnosticOnly:true;
  /** Seeds and prior evidence may use the entire same image; only backward
   * search *metrics* exclude held-out pixels. This is not an independent
   * artwork test, training of a model, or a statistical guarantee. */
  selectionEvidenceScope:'same-image-priors';selectionFolds:readonly [0,3];heldoutFolds:readonly [1,2];
  proxy:{width:number;height:number;blockSize:number;trainPixels:number;heldoutPixels:number;trainMass:number;heldoutMass:number};
  priors:V4SparsePrior[];trials:V4SparseTrial[];baselineTrain?:V4SparseMetric;
  frozen?:{removed:V2Rgb[];retained:V2Rgb[];train:V4SparseMetric};
  heldout?:V4SparseFitComparison;wholeProxy?:V4SparseSpatial;
  nativeAudit?:{status:'same-resolution'|'completed'|'budget'|'unobserved';supportPixels:number;auditPixels:number;comparison?:V4SparseFitComparison};
  /** Selected merely as a digitally competitive hypothesis, never a plate
   * count. A bounded nonexhaustive solver remains explicitly identified. */
  selected?:{removed:V2Rgb[];retained:V2Rgb[];searchExhaustive:boolean;digitalOnly:true};
  work:number;budgetExceeded:boolean;trialLimitReached:boolean;greedyOnly:true;
  decision:'invalid'|'empty-split'|'no-eligible'|'baseline-incomplete'|'no-training-improvement'|'heldout-rejected'|'native-audit-rejected'|'digital-alternative'|'budget';
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,DEFAULT_TRIALS=8,DEFAULT_SIDE=160,DEFAULT_WORK=5_000_000,DEFAULT_FIT=600_000;
const colorOk=(c:V2Rgb)=>Array.isArray(c)&&c.length===3&&c.every(v=>Number.isFinite(v)&&v>=0&&v<=255);
const same=(a:V2Rgb,b:V2Rgb)=>a.every((v,i)=>Math.round(v)===Math.round(b[i]));
const key=(c:V2Rgb)=>c.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const at=(d:Pixels,p:number):V2Rgb=>[d[p*4],d[p*4+1],d[p*4+2]];
const reserved=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=7;
function int(v:number|undefined,fallback:number,min:number,max:number){return Number.isFinite(v)?Math.max(min,Math.min(max,Math.floor(v!))):fallback;}
function blank():V4SparsePaletteReport{return {physicalInkCountCertified:false,automaticPriceAllowed:false,diagnosticOnly:true,selectionEvidenceScope:'same-image-priors',selectionFolds:[0,3],heldoutFolds:[1,2],proxy:{width:0,height:0,blockSize:0,trainPixels:0,heldoutPixels:0,trainMass:0,heldoutMass:0},priors:[],trials:[],work:0,budgetExceeded:false,trialLimitReached:false,greedyOnly:true,decision:'invalid'};}
interface Raster {data:Pixels;width:number;height:number}
/** Fixed alpha-weighted exact area proxy. Palette decisions are never made
 * by hidden transparent RGB or interpolation of a non-observed source. */
function areaProxy(data:Pixels,w:number,h:number,side:number):Raster {
  if(Math.max(w,h)<=side)return {data,width:w,height:h};
  const width=Math.max(1,Math.round(w*side/Math.max(w,h))),height=Math.max(1,Math.round(h*side/Math.max(w,h))),sx=w/width,sy=h/height;
  const out=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const x0=x*sx,x1=(x+1)*sx,y0=y*sy,y1=(y+1)*sy;let sumA=0,r=0,g=0,b=0;
    for(let yy=Math.floor(y0);yy<Math.min(h,Math.ceil(y1));yy++)for(let xx=Math.floor(x0);xx<Math.min(w,Math.ceil(x1));xx++){
      const wt=(Math.min(x1,xx+1)-Math.max(x0,xx))*(Math.min(y1,yy+1)-Math.max(y0,yy)),p=4*(yy*w+xx),a=data[p+3]*wt;sumA+=a;r+=a*data[p];g+=a*data[p+1];b+=a*data[p+2];
    }
    if(sumA>0)out.set([r/sumA,g/sumA,b/sumA,sumA/(sx*sy)],4*(y*width+x));
  }
  return {data:out,width,height};
}
function split(proxy:Raster){
  const {data,width:w,height:h}=proxy,train=new Uint8Array(w*h),held=new Uint8Array(w*h),summary={width:w,height:h,blockSize:v4SpatialPartitionBlockSize(w,h),trainPixels:0,heldoutPixels:0,trainMass:0,heldoutMass:0};
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,a=data[4*p+3]/255,f=v4SpatialPartition(x,y,w,h);
    if(f===0||f===3){train[p]=1;if(a){summary.trainPixels++;summary.trainMass+=a;}}
    else{held[p]=1;if(a){summary.heldoutPixels++;summary.heldoutMass+=a;}}
  }
  return {train,held,summary};
}
function priors(palette:readonly V2Rgb[],evidence:readonly V4CandidateEvidence[],o:V4SparsePaletteOptions):V4SparsePrior[]{
  return palette.map((rgb,index)=>{
    const ev=evidence.filter(e=>same(e.rgb,rgb));
    const guard=(reason:V4SparsePrior['reason']):V4SparsePrior=>({rgb,index,protected:true,reason,endpoints:[],positiveComplete:false});
    if((o.protectedColors??[]).some(c=>same(c,rgb)))return guard('explicit-protection');
    if(reserved(rgb))return guard('reserved-neutral');
    // Even a conflicting low-resolution-only exact partial line is a
    // positive independent observation. Do not remove it in this stricter
    // backward search; comparative alpha-edge research is separate.
    if(ev.some(e=>e.independent||e.exactIndependent||e.scales.some(s=>s.exactCore||s.exactLine||s.isolatedMarks||s.artifact.independentPartialPlateaus||s.artifact.independentPartialLines||s.artifact.independentDetachedMarks)))return guard('independent-source');
    if(!ev.length)return guard('unknown-source');
    const validEndpoints=(e:readonly V2Rgb[])=>e.length>0&&e.every(c=>!same(c,rgb)&&palette.some(p=>same(p,c)));
    const deps=ev.flatMap(e=>e.dependency&&e.dependency.supportPixels>0&&(e.dependency.witnessedPixels>0||(e.dependency.alphaEdge?.fittedPixels??0)>0)&&
      !e.dependency.lowerScaleIndependentConflict&&validEndpoints(e.dependency.endpoints)?[e.dependency]:[]);
    deps.sort((a,b)=>Number(b.completeDependency)-Number(a.completeDependency)||b.witnessedPixels/Math.max(1,b.supportPixels)-a.witnessedPixels/Math.max(1,a.supportPixels));
    if(deps.length)return {rgb,index,protected:false,reason:'local-witness',endpoints:deps[0].endpoints,positiveComplete:deps[0].completeDependency};
    const tonal=(o.tonalEvidence??[]).find(e=>same(e.sourceRgb,rgb)&&e.witnessedAll&&!e.localOnly&&e.sourcePixels>0&&e.witnessedPixels===e.sourcePixels&&validEndpoints(e.endpointRgbs));
    if(tonal)return {rgb,index,protected:false,reason:'tonal-witness',endpoints:tonal.endpointRgbs,positiveComplete:true};
    if(o.tonalPalette){const j=o.tonalPalette.findIndex(c=>same(c,rgb)),f=(o.tonalFamilies??[]).find(f=>j>=0&&f.witnessedIndices.includes(j)&&!f.localOnlyIndices.includes(j)&&validEndpoints(f.endpointRgbs));
      if(f)return {rgb,index,protected:false,reason:'tonal-witness',endpoints:f.endpointRgbs,positiveComplete:false};}
    return guard('no-positive-local-evidence');
  });
}
const metric=(r:ScreenV4OverprintResult):V4SparseMetric=>({coverage:r.fittedCoverage,p95:r.p95DeltaE,mean:r.meanDeltaE,max:r.maxDeltaE,work:r.work,complete:r.complete,exhaustive:r.searchExhaustive,visibleMass:r.visibleMass});
interface Evaluated {result:ScreenV4OverprintResult;metrics:V4SparseMetric;prediction?:Uint8ClampedArray;palette:readonly V2Rgb[]}
function masked(data:Pixels,mask:Uint8Array):Uint8ClampedArray{
  const out=new Uint8ClampedArray(data);for(let p=0;p<mask.length;p++)if(!mask[p])out[p*4+3]=0;return out;
}
function stitched(a:Uint8ClampedArray,b:Uint8ClampedArray,mask:Uint8Array):Uint8ClampedArray{
  const out=a.slice();for(let p=0;p<mask.length;p++)if(!mask[p])out.set(b.subarray(4*p,4*p+4),4*p);return out;
}
function spatial(data:Pixels,base:Pixels,alt:Pixels,w:number,h:number,mask?:Uint8Array):V4SparseSpatial{
  if(mask){data=masked(data,mask);base=masked(base,mask);alt=masked(alt,mask);}
  const v=(a:Pixels,b:Pixels):V4SpatialValidation=>validateV4Spatial(a,b,w,h),x=v(data,base),y=v(data,alt),z=v(base,alt);
  return {accepted:x.accepted&&y.accepted&&z.accepted,sourceAccepted:y.accepted,baselineAccepted:x.accepted,relativeAccepted:z.accepted,
    missingFeatureComponents:y.missingFeatureComponents,relativeMissingFeatureComponents:z.missingFeatureComponents,
    reasons:[...new Set([...x.reasonCodes,...y.reasonCodes,...z.reasonCodes])],relativeP95:z.p95};
}
/** Fixed diagnostic noninferiority bounds, compared both with current and
 * original baseline so a chain of individually tiny degradations cannot
 * defeat the experiment. No desired number of inks enters these scores. */
function comparable(a:V4SparseMetric,b:V4SparseMetric){return a.complete&&b.complete&&b.coverage>=a.coverage-.75&&b.p95<=a.p95+1&&b.mean<=a.mean+.45;}
function loss(m:V4SparseMetric){return m.mean+.05*m.p95+.02*(100-m.coverage);}
/** Bounded native support mask is a final audit, never selection feedback.
 * Retain a two-pixel local context around eliminated candidates. Any cap
 * means no confirmed alternative, not a physical minimum printable detail. */
function nativeSupport(data:Pixels,w:number,h:number,palette:readonly V2Rgb[],removed:ReadonlySet<number>,maxPixels:number){
  const mask=new Uint8Array(w*h);let supportPixels=0,auditPixels=0;
  for(let p=0;p<w*h;p++)if(data[4*p+3]){
    const color=at(data,p);let id=-1,best=24*24+.01;
    for(let j=0;j<palette.length;j++){const d=d2(color,palette[j]);if(d<best){best=d;id=j;}}
    if(!removed.has(id))continue;supportPixels++;
    const x=p%w,y=Math.floor(p/w);for(let yy=Math.max(0,y-2);yy<=Math.min(h-1,y+2);yy++)for(let xx=Math.max(0,x-2);xx<=Math.min(w-1,x+2);xx++){
      const q=yy*w+xx;if(data[4*q+3]&&!mask[q]){mask[q]=1;auditPixels++;}
    }
    if(auditPixels>maxPixels)return {mask,supportPixels,auditPixels,withinBudget:false};
  }
  return {mask,supportPixels,auditPixels,withinBudget:true};
}
/** Propose a sparse alternative only after greedy training-only selection,
 * one held-out replay, complete stitched-proxy comparison and (if reduced)
 * a native source-support audit. Bounded/nonexhaustive model search is
 * explicitly marked even on success. Never imported by quote workers. */
export function diagnoseV4SparsePalette(data:Pixels,w:number,h:number,palette:readonly V2Rgb[],candidateEvidence:readonly V4CandidateEvidence[]|V4CandidateReport,options:V4SparsePaletteOptions={}):V4SparsePaletteReport {
  const out=blank(),substrate=options.substrateRgb??[255,255,255];
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAX_PIXELS||!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||data.length!==w*h*4||
    !Array.isArray(palette)||palette.length<1||palette.length>MAX_PALETTE||!palette.every(colorOk)||new Set(palette.map(key)).size!==palette.length||!colorOk(substrate)||!candidateEvidence)return out;
  const evidence:readonly V4CandidateEvidence[]=Array.isArray(candidateEvidence)?candidateEvidence:(candidateEvidence as V4CandidateReport).evidence;
  if(!Array.isArray(evidence))return out;
  const maxTrials=int(options.maxTrials,DEFAULT_TRIALS,0,20),maxTotalWork=int(options.maxTotalWork,DEFAULT_WORK,1,20_000_000),maxFitWork=int(options.maxFitWork,DEFAULT_FIT,1,5_000_000),nativeCap=int(options.maxNativeAuditPixels,100_000,1,300_000);
  const proxy=areaProxy(data,w,h,int(options.maxSide,DEFAULT_SIDE,32,256)),part=split(proxy);out.proxy=part.summary;out.priors=priors(palette,evidence,options);
  if(part.summary.trainMass<4||part.summary.heldoutMass<4){out.decision='empty-split';return out;}
  if(!out.priors.some(p=>!p.protected)){out.decision='no-eligible';return out;}
  const fit=(r:Raster,indexes:readonly number[],mask:Uint8Array):Evaluated|undefined=>{
    const work=Math.min(maxFitWork,maxTotalWork-out.work);if(work<=0){out.budgetExceeded=true;return;}
    const colors=indexes.map(i=>palette[i]),ink=colors.map(rgb=>({rgb}));
    const result=fitScreenV4Overprint(r.data,r.width,r.height,ink,{substrateRgb:substrate,whiteBase:options.whiteBase??'none',models:options.models,
      opaqueSpace:options.opaqueSpace??'encoded',exhaustive:options.exhaustive,allowFabricEndpoint:options.allowFabricEndpoint,allowWhiteBaseArtwork:options.allowWhiteBaseArtwork,
      maxWork:work,maxDeltaE:6,includeMasks:true,evaluationMask:mask});out.work+=result.work;
    if(!result.complete&&result.reason==='budget')out.budgetExceeded=true;
    let prediction:Uint8ClampedArray|undefined;
    if(result.complete&&result.masks){let complete=true;for(let p=0;p<mask.length;p++)if(mask[p]&&r.data[4*p+3]&&!result.masks.model[p]){complete=false;break;}
      if(complete)prediction=screenV4ReplayOverprint(result.masks,ink,substrate);}
    return {result,metrics:metric(result),palette:colors,prediction};
  };
  const indexes=palette.map((_,i)=>i),initial=fit(proxy,indexes,part.train);
  out.baselineTrain=initial?.metrics;if(!initial?.prediction){out.decision=out.budgetExceeded?'budget':'baseline-incomplete';return out;}
  let remaining=indexes.slice(),current=initial,removed:number[]=[],step=0;
  const find=(colors:V2Rgb[])=>colors.map(c=>palette.findIndex(p=>same(c,p)));
  for(;remaining.length>1&&out.trials.length<maxTrials&&!out.budgetExceeded;step++){
    const allowed=remaining.filter(i=>!out.priors[i].protected&&out.priors[i].endpoints.every(c=>remaining.some(j=>j!==i&&same(palette[j],c)))&&
      removed.every(j=>!find(out.priors[j].endpoints).includes(i)));
    if(!allowed.length)break;
    allowed.sort((a,b)=>Number(out.priors[b].positiveComplete)-Number(out.priors[a].positiveComplete)||key(palette[a]).localeCompare(key(palette[b])));
    let best:{trial:V4SparseTrial;fit:Evaluated;index:number;next:number[]}|undefined;
    for(const i of allowed){
      if(out.trials.length>=maxTrials||out.budgetExceeded)break;
      const next=remaining.filter(j=>j!==i),test=fit(proxy,next,part.train);if(!test)break;
      const prior=out.priors[i],m=test.metrics;
      let passed=!!test.prediction&&comparable(initial.metrics,m)&&comparable(current.metrics,m),relative:V4SparseSpatial|undefined;
      if(passed){relative=spatial(proxy.data,initial.prediction,test.prediction!,proxy.width,proxy.height,part.train);
        // A poor baseline is still useful as a diagnostic comparator, but
        // only relative spatial equivalence is evaluated in selection.
        passed=relative.relativeAccepted&&relative.relativeMissingFeatureComponents===0&&relative.missingFeatureComponents===0;
      }
      const trial:V4SparseTrial={step,removed:prior.rgb,remaining:next.map(j=>palette[j]),train:m,passed,chosen:false,
        reason:passed?'training-noninferior':test.prediction?'training-loss-or-feature':'bounded-fit-incomplete',relative};out.trials.push(trial);
      if(passed&&(!best||loss(m)<loss(best.fit.metrics)-1e-9||Math.abs(loss(m)-loss(best.fit.metrics))<=1e-9&&key(palette[i])<key(palette[best.index])))best={trial,fit:test,index:i,next};
    }
    if(!best||out.budgetExceeded)break;
    best.trial.chosen=true;current=best.fit;removed.push(best.index);remaining=best.next;
  }
  out.trialLimitReached=out.trials.length>=maxTrials;
  if(!removed.length){out.decision=out.budgetExceeded?'budget':'no-training-improvement';return out;}
  out.frozen={removed:removed.map(i=>palette[i]),retained:remaining.map(i=>palette[i]),train:current.metrics};
  // Freeze candidate path BEFORE heldout evaluation. Failure below never
  // causes the search to choose a different subset or re-use heldout loss.
  const held0=fit(proxy,indexes,part.held),held1=fit(proxy,remaining,part.held);
  if(!held0?.prediction||!held1?.prediction){out.decision=out.budgetExceeded?'budget':'heldout-rejected';return out;}
  const heldSpatial=spatial(proxy.data,held0.prediction,held1.prediction,proxy.width,proxy.height,part.held);
  out.heldout={baseline:held0.metrics,alternative:held1.metrics,relativeAccepted:comparable(held0.metrics,held1.metrics)&&heldSpatial.accepted,spatial:heldSpatial};
  if(!out.heldout.relativeAccepted){out.decision='heldout-rejected';return out;}
  const all0=stitched(initial.prediction,held0.prediction,part.train),all1=stitched(current.prediction!,held1.prediction,part.train);
  out.wholeProxy=spatial(proxy.data,all0,all1,proxy.width,proxy.height);
  if(!out.wholeProxy.accepted){out.decision='heldout-rejected';return out;}
  let exhaustive=initial.metrics.exhaustive&&current.metrics.exhaustive&&held0.metrics.exhaustive&&held1.metrics.exhaustive;
  if(proxy.width===w&&proxy.height===h){out.nativeAudit={status:'same-resolution',supportPixels:0,auditPixels:0};}
  else{
    const audit=nativeSupport(data,w,h,palette,new Set(removed),nativeCap);
    if(!audit.withinBudget){out.nativeAudit={status:'budget',supportPixels:audit.supportPixels,auditPixels:audit.auditPixels};out.budgetExceeded=true;out.decision='native-audit-rejected';return out;}
    if(!audit.supportPixels){out.nativeAudit={status:'unobserved',supportPixels:0,auditPixels:0};out.decision='native-audit-rejected';return out;}
    const native={data,width:w,height:h},a=fit(native,indexes,audit.mask),b=fit(native,remaining,audit.mask);
    if(!a?.prediction||!b?.prediction){out.nativeAudit={status:'budget',supportPixels:audit.supportPixels,auditPixels:audit.auditPixels};out.decision='native-audit-rejected';return out;}
    const ss=spatial(data,a.prediction,b.prediction,w,h,audit.mask),comparison={baseline:a.metrics,alternative:b.metrics,relativeAccepted:comparable(a.metrics,b.metrics)&&ss.accepted,spatial:ss};
    out.nativeAudit={status:'completed',supportPixels:audit.supportPixels,auditPixels:audit.auditPixels,comparison};
    if(!comparison.relativeAccepted){out.decision='native-audit-rejected';return out;}exhaustive&&=a.metrics.exhaustive&&b.metrics.exhaustive;
  }
  out.selected={removed:out.frozen.removed,retained:out.frozen.retained,searchExhaustive:exhaustive,digitalOnly:true};out.decision='digital-alternative';return out;
}
