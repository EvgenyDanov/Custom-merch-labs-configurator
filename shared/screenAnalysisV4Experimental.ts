/** Offline-only V4 orchestration. It is not imported by the HTTP worker,
 * and no prices or production forms are produced here. */
import { analyzeScreenRgbaV2,diagnoseScreenRgbaV2,type V2Diagnostic } from './screenAnalysisV2';
import { validateV3Hypothesis, type V3SelectionResult } from './screenV3ModelSelection';
import { proposeV3Density } from './screenV3Density';
import { mapV4ReferencePalette, type V4Pigment } from './screenV4Result';
import { screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysis,type ScreenAnalysisOptions } from './screenAnalysis';
import {discoverV4CandidateHypotheses,type V4CandidateHypothesis,type V4ComparisonSample,type V4CandidateReport} from './screenV4Candidates';
import {proposeV4Density,type V4DensityHypothesis} from './screenV4Density';
import {fitScreenV4Overprint,screenV4ReplayOverprint,type ScreenV4OverprintResult} from './screenV4Overprint';
import {validateV4Spatial} from './screenV4SpatialValidation';
import {checkV4HighResRegistration,discoverV4HighResSupplements,createV4RegisteredPrimary} from './screenV4HighRes';
import {proposeV4ComparativeEdgePalette,fitV4ComparativeEdge} from './screenV4Comparative';
import {diagnoseV4Tonal} from './screenV4Tonal';
import {proposeV4AlphaFamily,type V4AlphaFamilyProposal} from './screenV4AlphaFamily';
import {fitV4HighResSelection} from './screenV4HighResSelection';
import {diagnoseV4Roles} from './screenV4Roles';
import type { V2Rgb,V2Regions } from './screenV2Regions';

export type V4Decision='baseline'|'density-certified'|'overprint-certified'|'candidate-certified'|'high-res-certified'|'alternative-reference'|'photo-retained'|'conflict';
export interface V4Trial { method:string; sourceRgb:V2Rgb[]; accepted:boolean; reason:string; modeledCoverage?:number;p95?:number; diagnostics?:unknown }
export interface V4Diagnostic {analysis:ScreenAnalysis;decision:V4Decision;baseline:ScreenAnalysis;trials:V4Trial[];reason:string;}
export interface V4ExperimentalOptions {comparisonSamples?:readonly V4ComparisonSample[];maxModelTrials?:number;maxModelWork?:number;/** Optional limited pilot: only positive alpha-family and native supplement paths. Never a production default. */densityAndNativeOnly?:boolean}
const hex=(rgb:V2Rgb)=>'#'+rgb.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const rgb=(s:string):V2Rgb=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
const signature=(a:ScreenAnalysis)=>screenSourceInks(a.inks).map(x=>x.sourceHex.toLowerCase()).sort().join(',');
function isPhotoVeto(d:V2Diagnostic):boolean{
 const s=d.suitability;
 return d.analysis.reviewCodes?.includes('photo')===true||d.analysis.continuousToneUnconfirmed===true||!!s&&(s.kind==='photo'||s.broadPhoto||s.lowChromaConflict||s.localPhotoConflict);
}
function exactSmallPalette(data:Uint8Array|Uint8ClampedArray,analysis:ScreenAnalysis):boolean{
 const set=new Set<string>();for(let i=0;i<data.length;i+=4){if(data[i+3]&&data[i+3]!==255)return false;if(data[i+3])set.add('#'+[data[i],data[i+1],data[i+2]].map(n=>n.toString(16).padStart(2,'0')).join(''));if(set.size>12)return false;}
 const source=new Set(screenSourceInks(analysis.inks).map(x=>x.sourceHex.toLowerCase()));return set.size===source.size&&[...set].every(s=>source.has(s));
}
function replayV3Density(raw:Uint8Array|Uint8ClampedArray,proof:V3SelectionResult):Uint8ClampedArray|undefined{
 const m=proof.reconstruction?.masks,palette=proof.reconstruction?.palette;if(!m||!palette||m.primary.length!==raw.length/4)return;
 const out=new Uint8ClampedArray(raw);const lerp=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[Math.round(a[0]+(b[0]-a[0])*t),Math.round(a[1]+(b[1]-a[1])*t),Math.round(a[2]+(b[2]-a[2])*t)];
 for(let p=0;p<m.primary.length;p++){if(!raw[p*4+3])continue;const i=m.primary[p],j=m.secondary[p],t=m.mix[p]/255,c=palette[i]?.rgb;if(!c)return;const value=j===-1?c:j===-2?lerp(c,m.background,t):j===-3?lerp(c,[0,0,0],t):palette[j]?lerp(c,palette[j].rgb,t):undefined;if(!value)return;out.set(value,p*4);}
 return out;
}
function positiveV3Density(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions,d:V2Diagnostic):{trial:V4Trial;analysis?:ScreenAnalysis}|undefined{
 const r=d.regions,m=d.reconstruction;if(!r||!m||r.overflow)return;
 const h0=proposeV3Density(data,w,h,r);if(!h0)return;
 const proof=validateV3Hypothesis(data,w,h,r,h0,o.fabricHex,m),candidate=proof.reconstruction?.palette??[];
 const protectedLegacy=d.legacy.evidence?.independentSpots??[];const lostLegacy=h0.removed.some(c=>protectedLegacy.includes(hex(c)));
 // The complete local alpha ladder is an independent digital witness. No
 // merely lower RGB error, global gamut fit, or equipment cap authorizes
 // deleting a separately observed opaque anchor.
 const replay=proof.status==='accepted'?replayV3Density(data,proof):undefined;const spatial=replay?validateV4Spatial(data,replay,w,h):undefined;
 const safe=spatial?.accepted===true&&proof.status==='accepted'&&proof.reconstruction?.accepted===true&&!lostLegacy&&proof.alternative!==undefined&&
 proof.alternative.coverage>=98.5&&proof.alternative.p95<=6&&proof.alternative.largestResidual===0&&proof.anchors.every(a=>a.unwitnessedLabeledPixels===0&&a.unwitnessedOtherPixels===0&&a.protectedFlatPixels===0);
 const sourceRgb=candidate.map(c=>c.rgb),trial:V4Trial={method:'alpha-linked-density',sourceRgb,accepted:safe,reason:lostLegacy?'Независимая опора прежней модели не удалена.':proof.reason,modeledCoverage:proof.alternative?.coverage,p95:proof.alternative?.p95,diagnostics:{anchors:proof.anchors,spatial:spatial?{accepted:spatial.accepted,reasons:spatial.reasonCodes,p95:spatial.p95,missing:spatial.missingFeatureComponents}:undefined}};
 if(!safe||!candidate.length)return {trial};
 const pigment:V4Pigment[]=candidate.map(c=>({rgb:c.rgb,coverage:c.weight*100/Math.max(Number.MIN_VALUE,r.visibleWeight)}));
 const a=mapV4ReferencePalette(pigment,o,true,proof.alternative!.coverage);
 if(a.formCountsUnconfirmed){trial.accepted=false;trial.reason='Некорректная или неподтверждённая итоговая палитра.';return {trial};}return {trial,analysis:a};
}
interface Alternative {
 method:string;sourceRgb:V2Rgb[];regions:V2Regions;removed:V2Rgb[];positiveLocal:boolean;
 supportIndices?:Uint32Array[];evidence:unknown;subsetOfBaseline:boolean;
}
const candidateKey=(palette:readonly V2Rgb[])=>palette.map(hex).sort().join(',');
const sourceColors=(a:ScreenAnalysis)=>screenSourceInks(a.inks).map(x=>rgb(x.sourceHex));
function isSubset(a:readonly V2Rgb[],b:readonly V2Rgb[]){const keys=new Set(b.map(hex));return a.every(c=>keys.has(hex(c)));}
/** An independent old spot must have one-to-one representation in retained
 * colors or positive dependency removals. A near colour cannot account for
 * two distinct anchors. Model selection never drops an unsupported tiny ink. */
function injectiveCoverage(required:readonly V2Rgb[],offered:readonly V2Rgb[],maxDelta=4){
 const unique=Array.from(new Map(required.map(c=>[hex(c),c])).values()),labs=offered.map(screenRgbToLab),owners=new Int16Array(labs.length).fill(-1);
 function place(i:number,seen:Set<number>):boolean{const from=screenRgbToLab(unique[i]);const candidates=labs.map((c,j)=>({j,e:screenDeltaE2000(from,c)})).filter(c=>c.e<=maxDelta).sort((a,b)=>a.e-b.e);for(const {j} of candidates){if(seen.has(j))continue;seen.add(j);if(owners[j]<0||place(owners[j],seen)){owners[j]=i;return true;}}return false;}
 return unique.every((_,i)=>place(i,new Set()));
}
function candidateAlternative(h:V4CandidateHypothesis,baseline:V2Rgb[],report:V4CandidateReport):Alternative|undefined{
 if(!h.removed.length||h.method==='v3-density'||!h.proposed.length)return;
 const retained=h.proposed.every(c=>report.evidence.some(e=>e.source===h.source&&hex(e.rgb)===hex(c)&&e.independent));
 const positiveLocal=retained&&h.removals.length===h.removed.length&&h.removals.every(r=>r.completeDependency&&r.endpoints.length>0&&r.checkedPixels===r.supportPixels&&r.witnessedPixels===r.supportPixels);
 return {method:h.method,sourceRgb:h.proposed,regions:h.regions,removed:h.removed,positiveLocal,supportIndices:h.removals.map(r=>r.supportIndices??new Uint32Array(0)),evidence:h.removals,subsetOfBaseline:isSubset(h.proposed,baseline)&&isSubset(h.removed,baseline)};
}
function densityAlternative(h:V4DensityHypothesis,baseline:V2Rgb[]):Alternative|undefined{
 if(h.method==='alpha-linked'||!h.removed.length||!h.retainedIndices.length)return;
 const sourceRgb=h.retainedIndices.map(i=>h.regions.candidates[i].rgb);
 return {method:h.method,sourceRgb,regions:h.regions,removed:h.removed,positiveLocal:h.evidence.every(e=>e.witnessedAll),evidence:h.evidence,subsetOfBaseline:isSubset(sourceRgb,baseline)&&isSubset(h.removed,baseline)};
}
function alignedLabels(a:Alternative,data:Uint8Array|Uint8ClampedArray):Int16Array{
 const map=a.regions.candidates.map(c=>a.sourceRgb.findIndex(x=>hex(x)===hex(c.rgb))),labels=new Int16Array(a.regions.labels.length).fill(-1);
 for(let p=0;p<labels.length;p++){const id=a.regions.labels[p];if(id>=0&&id<map.length&&map[id]>=0){const c=a.sourceRgb[map[id]],i=p*4;if(data[i+3]>=232&&Math.max(Math.abs(data[i]-c[0]),Math.abs(data[i+1]-c[1]),Math.abs(data[i+2]-c[2]))<=8)labels[p]=map[id];}}return labels;
}
function reconstruct(data:Uint8Array|Uint8ClampedArray,fit:ScreenV4OverprintResult,palette:V2Rgb[],fabric:V2Rgb,evaluationMask?:Uint8Array):Uint8ClampedArray|undefined{
 const m=fit.masks;if(!m)return;const replay=screenV4ReplayOverprint(m,palette.map(rgb=>({rgb})),fabric),output=new Uint8ClampedArray(data);
 for(let p=0;p<m.sourceAlpha.length;p++){
  if(!data[p*4+3]||evaluationMask&&!evaluationMask[p])continue;if(m.sourceAlpha[p]!==data[p*4+3]||!m.model[p])return;
  output.set(replay.subarray(p*4,p*4+3),p*4);
 }return output;
}
function modelTrial(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions,alt:Alternative,baseline:ScreenAnalysis,old:V2Diagnostic,options:V4ExperimentalOptions):{trial:V4Trial;analysis?:ScreenAnalysis;decision?:V4Decision}{
 const oldPalette=sourceColors(baseline),legacy=old.legacy.evidence?.independentSpots?.map(rgb)??[],baselineConfirmed=!baseline.formCountsUnconfirmed&&!baseline.reviewCodes?.some(c=>c==='photo'||c==='complex'||c==='invalid'||c==='alpha'||c==='technology');
 const trial:V4Trial={method:alt.method,sourceRgb:alt.sourceRgb,accepted:false,reason:'Гипотеза не подтверждена.',diagnostics:alt.evidence};
 if(!alt.positiveLocal){trial.reason='Нет полного независимого локального свидетельства для каждого удалённого цвета.';return {trial};}
 if(!injectiveCoverage(legacy,[...alt.sourceRgb,...alt.removed])||baselineConfirmed&&!injectiveCoverage(oldPalette,[...alt.sourceRgb,...alt.removed])){trial.reason='Независимые исходные опоры не покрываются гипотезой.';return {trial};}
 if(alt.sourceRgb.length>=oldPalette.length&&baselineConfirmed){trial.reason='Нет доказанного упрощения подтверждённой палитры.';return {trial};}
 if(alt.sourceRgb.length>16||alt.sourceRgb.length<1){trial.reason='Модель вышла за вычислительный бюджет; число форм не ограничивалось станком.';return {trial};}
 const palette=alt.sourceRgb,labels=alignedLabels(alt,data),fabric=rgb(o.fabricHex),darkBase=o.technology==='plastisol'&&o.fabricHex.toLowerCase()!=='#ffffff';
 const work=Math.max(1000,Math.min(10_000_000,Math.floor(Number.isFinite(options.maxModelWork)?options.maxModelWork!:2_500_000)));
 const fitOptions={substrateRgb:fabric,allowWhiteBase:darkBase,whiteBase:darkBase?'solid' as const:'none' as const,maxWork:work,maxDeltaE:6,includeMasks:true,includeResidual:true,localEvidence:{labels,requirePairWitness:true,radius:Math.min(12,Math.max(4,Math.round(Math.max(w,h)/90)))}};
 // A previously confirmed tonal model may have global residuals unrelated
 // to one false edge swatch. Independently validate a *local intervention*
 // without requiring a second global model to duplicate the whole image.
 // This branch requires every source color removal to be witnessed, all
 // existing colors retained, and evaluates EVERY affected source pixel.
 const prior=old.reconstruction,priorMask=prior?.masks,priorIds=prior?.palette.flatMap((c,i)=>alt.removed.some(x=>hex(x)===hex(c.rgb))?[i]:[])??[];
 const local=baselineConfirmed&&alt.subsetOfBaseline&&!!alt.supportIndices?.length&&alt.supportIndices.every(a=>a.length>0)&&prior?.accepted===true&&!!priorMask&&priorIds.length===alt.removed.length;
 const evaluationMask=local?new Uint8Array(w*h):undefined;
 if(evaluationMask)for(const indices of alt.supportIndices!)for(const p of indices){if(p>=w*h){trial.reason='Неверная регистрация исходного свидетельства.';return {trial};}evaluationMask[p]=1;}
 if(evaluationMask&&priorMask){const used=new Set(priorIds);for(let p=0;p<evaluationMask.length;p++)if(used.has(priorMask.primary[p])||used.has(priorMask.secondary[p]))evaluationMask[p]=1;}
 const fit=fitScreenV4Overprint(data,w,h,palette.map(c=>({rgb:c})),{...fitOptions,opaqueSpace:alt.method==='local-dependency'?'encoded':'linear',...(evaluationMask?{evaluationMask}:{})});
 const out=reconstruct(data,fit,palette,fabric,evaluationMask),spatial=out?validateV4Spatial(data,out,w,h):undefined;
 trial.modeledCoverage=fit.fittedCoverage;trial.p95=fit.p95DeltaE;
 trial.diagnostics={localIntervention:local,complete:fit.complete,work:fit.work,fitCoverage:fit.fittedCoverage,p95:fit.p95DeltaE,overlap:fit.overlapCoverage,localPairs:fit.localPairEvidence,spatial:spatial?{accepted:spatial.accepted,reasons:spatial.reasonCodes,coverage:spatial.coverage,p95:spatial.p95,missing:spatial.missingFeatureComponents}:undefined,witness:alt.evidence};
 const everyInk=local||fit.paletteSupport.every(s=>s.fittedDensityMass>0&&s.pixels>0);
 const positive=fit.complete&&fit.searchExhaustive&&fit.fittedCoverage>=98.5&&fit.p95DeltaE<=6&&fit.localPairEvidence.complete&&fit.localPairEvidence.unwitnessedPixels===0&&spatial?.accepted===true&&everyInk;
 if(!positive){trial.reason=fit.complete?'Независимая проверка воспроизведения не пройдена.':'Исчерпан бюджет подбора наложения.';return {trial};}
 // Separate from the reconstruction: require independently positive graphic/
 // limited tonal evidence when starting from an unconfirmed baseline.
 const suitability=old.suitability;
 if(!baselineConfirmed&&!(suitability?.graphicEvidence||suitability?.kind==='tonal')){trial.reason='Цифровая модель найдена, но пригодность не доказана.';return {trial};}
 const pigments:V4Pigment[]=palette.map((c,i)=>({rgb:c,coverage:local?(screenSourceInks(baseline.inks).find(x=>x.sourceHex===hex(c))?.coverage??0):(fit.paletteSupport[i]?.fittedDensityPercent??0)}));
 const result=mapV4ReferencePalette(pigments,o,true,fit.fittedCoverage);if(result.formCountsUnconfirmed){trial.reason='Некорректная или неподтверждённая итоговая палитра.';return {trial};}trial.accepted=true;trial.reason='Локально доказанные зависимости и независимая пространственная реконструкция согласованы.';
 return {trial,analysis:result,decision:local?'candidate-certified':'overprint-certified'};
}
function rawExplainsPalette(data:Uint8Array|Uint8ClampedArray,proposal:V4AlphaFamilyProposal,prior:ScreenAnalysis):boolean{
 const colors=sourceColors(prior),source=proposal.palette;
 for(const c of colors){if(source.some(a=>screenDeltaE2000(screenRgbToLab(c),screenRgbToLab(a))<=3))continue;
  let witnessed=0;for(let p=0;p<data.length/4;p++){const i=p*4,a=data[i+3];if(!a||Math.max(Math.abs(data[i]-c[0]),Math.abs(data[i+1]-c[1]),Math.abs(data[i+2]-c[2]))>6)continue;
    if(a===255||proposal.assignments[p]<0||proposal.density[p]===0)return false;witnessed++;}
  if(!witnessed)return false;
 }return true;
}
export function diagnoseScreenRgbaV4Experimental(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions,options:V4ExperimentalOptions={}):V4Diagnostic{
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048||w*h>1_048_576||!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||data.length!==w*h*4||!o||typeof o.fabricHex!=='string'||!/^#[0-9a-f]{6}$/i.test(o.fabricHex)||!Number.isInteger(o.maxForms)||o.maxForms<1||o.maxForms>32||!['plastisol','water','discharge'].includes(o.technology)){const a:ScreenAnalysis={status:'manual',inks:[],formCountsUnconfirmed:true,reviewCodes:['invalid'],resampleEligible:false,reason:'Недопустимый ввод V4.'};return {analysis:a,baseline:a,decision:'baseline',trials:[],reason:a.reason!};}
 // Exact small opaque palette uses the current fast path; fractional alpha
 // must not bypass density inference merely because it has ≤12 RGB values.
 const colors=new Set<number>();let hasPartial=false;for(let i=0;i<data.length;i+=4){if(data[i+3]){hasPartial||=data[i+3]<255;colors.add(data[i]*65536+data[i+1]*256+data[i+2]);}if(colors.size>12)break;}
 if(!options.comparisonSamples?.length&&!hasPartial&&colors.size<=12){const fast=analyzeScreenRgbaV2(data,w,h,o);if(fast.status==='empty'||fast.reviewCodes?.includes('invalid')||exactSmallPalette(data,fast))return {analysis:fast,baseline:fast,decision:'baseline',trials:[],reason:'Проверенная точная исходная палитра или пустой/недопустимый ввод.'};}
 const d=diagnoseScreenRgbaV2(data,w,h,o),baseline=colors.size<=12?analyzeScreenRgbaV2(data,w,h,o):d.analysis;
 const fallback=(decision:V4Decision,reason:string,trials:V4Trial[]=[]):V4Diagnostic=>({analysis:baseline,baseline,decision,reason,trials});
 if(baseline.status==='empty'||baseline.reviewCodes?.includes('invalid'))return fallback('baseline','Пустой или недопустимый ввод.');
 if(baseline.reviewCodes?.includes('photo')||baseline.continuousToneUnconfirmed||isPhotoVeto(d))return fallback('photo-retained','Сохраняется независимая проверка непрерывного тона.');
 const trials:V4Trial[]=[],accepted:{analysis:ScreenAnalysis;decision:V4Decision;trial:V4Trial}[]=[];let rawFamily:V4AlphaFamilyProposal|undefined;
 const density=positiveV3Density(data,w,h,o,d);
 if(density){trials.push(density.trial);if(density.analysis&&signature(density.analysis)!==signature(baseline))accepted.push({analysis:density.analysis,decision:'density-certified',trial:density.trial});}
 // Direct raw alpha-family recovery must account for every visible pixel,
 // every exact opaque anchor and each coherent low-alpha stripe. No global
 // division by alpha. The old photo guard was evaluated separately above.
 if(hasPartial||data.some((v,i)=>i%4===3&&v>0&&v<255)){
  const family=proposeV4AlphaFamily(data,w,h),p=family.proposal;rawFamily=p;
  if(p&&family.complete&&p.validation.accepted&&p.densityPixels>0&&(baseline.formCountsUnconfirmed||baseline.status!=='ok'||p.palette.length<=sourceColors(baseline).length||rawExplainsPalette(data,p,baseline))){
    const legacyRequired=d.legacy.evidence?.independentSpots??[];const a=mapV4ReferencePalette(p.palette.map((c,i)=>({rgb:c,coverage:p.coverage[i]})),o,!legacyRequired.length||legacyRequired.every(x=>p.palette.some(c=>screenDeltaE2000(screenRgbToLab(c),screenRgbToLab(rgb(x)))<=3))||rawExplainsPalette(data,p,baseline),p.validation.coverage);
    if(!a.formCountsUnconfirmed&&signature(a)!==signature(baseline)){
      const trial:V4Trial={method:'raw-alpha-family',sourceRgb:p.palette,accepted:true,reason:'Прямое объяснение каждого видимого пикселя по локальной плотности и точным опорам.',modeledCoverage:p.validation.coverage,p95:p.validation.p95,diagnostics:{densityPixels:p.densityPixels,straightPixels:p.straightPixels,work:family.work}};
      trials.push(trial);accepted.push({analysis:a,decision:'density-certified',trial});
    }
  }
 }
 // Two independent density models cannot silently disagree. Check native
 // corroboration before returning; do not hide a genuine high-res-only ink.
 if(accepted.length){const winner=accepted.find(a=>accepted.every(b=>signature(a.analysis)===signature(b.analysis)))??accepted.find(a=>a.trial.method==='raw-alpha-family'&&rawFamily&&accepted.every(b=>signature(a.analysis)===signature(b.analysis)||rawExplainsPalette(data,rawFamily!,b.analysis))); 
  if(winner){const samples=Array.isArray(options.comparisonSamples)?options.comparisonSamples.slice(0,2):[];const native=samples.length?discoverV4HighResSupplements(data,w,h,samples,sourceColors(winner.analysis)):undefined;
   if(!native?.supplements.length)return {baseline,analysis:winner.analysis,decision:winner.decision,trials,reason:'Воспроизводимая локальная связь плотности и альфы; независимые опоры сохранены.'};
  }
  for(const a of accepted)a.trial.accepted=false;accepted.length=0;
 }
 const r=d.regions;if(!r||!r.candidates.length)return fallback('baseline','Нет региональной основы.',trials);
 const oldPalette=sourceColors(baseline);
 const supplied=Array.isArray(options.comparisonSamples)?options.comparisonSamples.slice(0,2).map((s,i)=>({...s,name:`source-${i}-${Math.max(s.width,s.height)}`})):[];
 const reg=supplied.length&&oldPalette.length?discoverV4HighResSupplements(data,w,h,supplied,oldPalette):undefined;
 const registered=supplied.filter(s=>checkV4HighResRegistration(data,w,h,s).accepted);
 if(options.densityAndNativeOnly&&!reg?.supplements.length)return fallback('baseline','Ограниченный эксперимент: проверены плотность и нативные опоры; остальные исследовательские гипотезы не используются.',trials);
 const proposals=discoverV4CandidateHypotheses(data,w,h,r,{sourcePalette:oldPalette,comparisonSamples:registered});
 if(reg?.supplements.length)trials.push({method:'high-resolution-anchor',sourceRgb:[...oldPalette,...reg.supplements.map(s=>s.rgb)],accepted:false,reason:'Сохранить новые геометрически обоснованные опоры для альтернативного исследования; число форм не утверждено.',diagnostics:reg});
 const edge=reg?proposeV4ComparativeEdgePalette(proposals,reg,baseline,Math.max(w,h)):undefined;
 const sample=edge?registered.find(s=>(s.name??'alternate')===edge.sampleName&&Math.max(s.width,s.height)===edge.sampleSide):undefined;
 if(edge&&sample){const f=fitV4ComparativeEdge(data,w,h,{...sample,name:edge.sampleName},o,edge,baseline,Math.min(1_800_000,options.maxModelWork??1_800_000));const t:V4Trial={method:'multi-scale-edge-equivalence',sourceRgb:edge.retained,accepted:false,reason:f.reason,modeledCoverage:f.coverage,p95:f.p95,diagnostics:{evidence:edge,metrics:f.metrics}};trials.push(t);if(f.accepted&&f.paletteSupport){const a=mapV4ReferencePalette(f.paletteSupport,o,true,f.coverage!);if(!a.formCountsUnconfirmed){t.accepted=true;accepted.push({analysis:a,decision:'candidate-certified',trial:t});}}}
 const alternatives=proposals.hypotheses.flatMap(h=>{const alt=candidateAlternative(h,oldPalette,proposals);return alt?[alt]:[];});
 const densities=proposeV4Density(data,w,h,r,{substrateRgb:rgb(o.fabricHex)});
 const tonal=d.suitability?.kind==='tonal'?diagnoseV4Tonal(data,w,h,r,{substrateRgb:rgb(o.fabricHex),maxWork:6_000_000}):undefined;
 if(tonal&&(tonal.families.length||tonal.hypotheses.length))trials.push({method:'tonal-corridor',sourceRgb:tonal.hypotheses[0]?.retainedIndices.map(i=>r.candidates[i].rgb)??oldPalette,accepted:false,reason:'Тональный коридор — физические роли ткани, подложки и верхнего белого отдельно не подтверждены.',diagnostics:{families:tonal.families,complete:tonal.complete}});
 if(o.technology==='discharge'||o.fabricHex.toLowerCase()!=='#ffffff'||tonal?.families.length){const roles=diagnoseV4Roles(data,w,h,{fabricHex:o.fabricHex,technology:o.technology,palette:screenSourceInks(baseline.inks).map(c=>({rgb:rgb(c.sourceHex),coverage:c.coverage})),tonalFamilies:tonal?.families,regions:r,maxWork:5_000_000});if(roles.roleAmbiguities.length||roles.alternativePlans.length)trials.push({method:'physical-role-diagnostic',sourceRgb:oldPalette,accepted:false,reason:'Условия белых форм и ткани — отдельная технологическая гипотеза, не автоматический пересчёт.',diagnostics:roles});}

 for(const h of densities.hypotheses){const alt=densityAlternative(h,oldPalette);if(alt)alternatives.push(alt);}
 const seen=new Set<string>();const limit=Math.max(0,Math.min(5,Math.floor(Number.isFinite(options.maxModelTrials)?options.maxModelTrials!:3)));let modelTrials=0;
 alternatives.sort((a,b)=>Number(b.positiveLocal)-Number(a.positiveLocal)||a.sourceRgb.length-b.sourceRgb.length||a.method.localeCompare(b.method));
 for(const alt of alternatives){const key=candidateKey(alt.sourceRgb);if(seen.has(key)||key===candidateKey(oldPalette))continue;seen.add(key);if(!alt.positiveLocal){trials.push({method:alt.method,sourceRgb:alt.sourceRgb,accepted:false,reason:'Требуется полное локальное доказательство альтернативы.',diagnostics:alt.evidence});continue;}if(modelTrials>=limit)break;modelTrials++;
   const t=modelTrial(data,w,h,o,alt,baseline,d,options);trials.push(t.trial);if(t.analysis&&t.decision)accepted.push({analysis:t.analysis,decision:t.decision,trial:t.trial});}
 if(reg?.supplements.length){
  const baselineTrusted=!baseline.formCountsUnconfirmed&&!baseline.reviewCodes?.some(c=>c==='photo'||c==='complex'||c==='invalid'||c==='alpha'||c==='technology');
  if(baselineTrusted&&registered.length){const base=screenSourceInks(baseline.inks).map(c=>({rgb:rgb(c.sourceHex),coverage:Math.max(Number.MIN_VALUE,c.coverage)})),dark=o.technology==='plastisol'&&o.fabricHex.toLowerCase()!=='#ffffff';const selected=fitV4HighResSelection(data,w,h,registered,base,reg,{baselineConfirmed:true,substrateRgb:rgb(o.fabricHex),whiteBase:dark?'solid':'none',maxWork:Math.min(3_000_000,options.maxModelWork??3_000_000)});const t:V4Trial={method:'native-anchor-ablation',sourceRgb:selected.palette,accepted:false,reason:selected.reason,modeledCoverage:selected.coverage,p95:selected.p95,diagnostics:selected.trials};trials.push(t);if(selected.accepted&&selected.paletteSupport){const a=mapV4ReferencePalette(selected.paletteSupport,o,true,selected.coverage??0);if(!a.formCountsUnconfirmed){t.accepted=true;return {baseline,analysis:a,decision:'high-res-certified',trials,reason:'Нативная опора и её вклад подтверждены независимой проверкой двух разрешений.'};}}}
  if(baseline.formCountsUnconfirmed||sourceColors(baseline).length+reg.supplements.length>32)return fallback('conflict','Положительная нативная опора остаётся отдельной неподтверждённой гипотезой.',trials);
  // Native corroboration is positive contradictory source evidence, not a
  // vague lack of confidence. Preserve every old row AND the newly observed
  // anchor; no cheaper automatic count may silently ignore a real wire.
  const old=screenSourceInks(baseline.inks).map(c=>({rgb:rgb(c.sourceHex),coverage:Math.max(Number.MIN_VALUE,c.coverage)})),keys=new Set(old.map(c=>hex(c.rgb)));
  for(const s of reg.supplements)if(!keys.has(hex(s.rgb))){const higher=registered.find(v=>v.name===s.sampleName);const pixels=higher?higher.width*higher.height:Math.max(1,w*h);old.push({rgb:s.rgb,coverage:Math.max(.000001,100*s.opaqueSupportPixels/pixels)});keys.add(hex(s.rgb));}
  const a=mapV4ReferencePalette(old,o,false,0);return {baseline,analysis:a,decision:'conflict',trials,reason:'В исходнике более высокого разрешения найдены отдельные опоры; исходное число красок не подтверждено.'};
 }
 if(!accepted.length)return fallback('baseline','Независимое улучшение исходной оценки пока не подтверждено.',trials);
 const best=accepted.find(a=>accepted.every(b=>signature(a.analysis)===signature(b.analysis)));
 if(!best)return fallback('conflict','Несколько несовместимых цифровых палитр. Сохраняется исходная оценка.',trials);
 return {baseline,analysis:best.analysis,decision:best.decision,trials,reason:best.trial.reason};
}
export function analyzeScreenRgbaV4Experimental(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions,options:V4ExperimentalOptions={}):ScreenAnalysis{
 return diagnoseScreenRgbaV4Experimental(data,w,h,o,options).analysis;
}

/** Derive both proxies from the same authorized source raster. The caller must pass the true decoder/rasterizer output, not unrelated artwork. */
export function diagnoseScreenRgbaV4Registered(sample:V4ComparisonSample,o:ScreenAnalysisOptions,options:Omit<V4ExperimentalOptions,'comparisonSamples'>={}):V4Diagnostic{
 const side=Math.min(512,Math.max(sample.width,sample.height)),p=createV4RegisteredPrimary(sample,side);if(!p){const a:ScreenAnalysis={status:'manual',inks:[],formCountsUnconfirmed:true,reviewCodes:['invalid']};return {analysis:a,baseline:a,decision:'baseline',trials:[],reason:'Невозможно зарегистрировать исходный прокси.'};}
 return diagnoseScreenRgbaV4Experimental(p.data,p.width,p.height,o,{...options,comparisonSamples:Math.max(sample.width,sample.height)>side?[sample]:[]});
}

/** Limited experimental pilot prioritizes the two positively tested classes
 * (alpha-linked source structure and native-only protected detail) and
 * unchanged V2 fallback, avoiding expensive unproved model exploration. */
export function diagnoseScreenRgbaV4LeanExperimental(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions,options:Omit<V4ExperimentalOptions,'densityAndNativeOnly'>={}):V4Diagnostic{
 return diagnoseScreenRgbaV4Experimental(data,w,h,o,{...options,densityAndNativeOnly:true});
}
