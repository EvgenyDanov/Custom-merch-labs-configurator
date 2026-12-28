/** Offline comparative model selection for previously confirmed tonal/spot
 * approximations. A digital edge-only alternative must be positively
 * corroborated in a registered, higher source sample and reconstruct both
 * views almost as well as the existing estimate. This is not a physical
 * press calibration and never sees the equipment form limit. */
import {extractV2Regions,type V2Rgb} from './screenV2Regions';
import {discoverV4CandidateHypotheses,type V4CandidateEvidence,type V4ComparisonSample,type V4CandidateReport} from './screenV4Candidates';
import {checkV4HighResRegistration,discoverV4HighResSupplements,type V4HighResReport} from './screenV4HighRes';
import type {ScreenAnalysisOptions,ScreenAnalysis} from './screenAnalysis';
import {screenSourceInks} from './screenAnalysis';
import {fitScreenV4Overprint,screenV4ReplayOverprint} from './screenV4Overprint';
import {validateV4Spatial} from './screenV4SpatialValidation';
type Pixels=Uint8Array|Uint8ClampedArray;
const hex=(c:V2Rgb)=>'#'+c.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
const rgb=(s:string):V2Rgb=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
const reserved=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=7;
export interface V4ComparativeEvidence {removed:V2Rgb[];retained:V2Rgb[];sampleName:string;sampleSide:number;edgeObservations:{rgb:V2Rgb;edgeFraction:number;largestNonEdge:number;highSide:number;lowResIndependent:boolean}[]}
export interface V4ComparativeResult {accepted:boolean;reason:string;evidence?:V4ComparativeEvidence;metrics?:{sample:string;accepted:boolean;baselineCoverage:number;alternativeCoverage:number;baselineP95:number;alternativeP95:number;baselineMean:number;alternativeMean:number;relativeP95:number;relativeMissing:number;spatialReasons:string[]}[];coverage?:number;p95?:number;paletteSupport?:{rgb:V2Rgb;coverage:number}[]}
function highEvidence(e:V4CandidateEvidence,name:string,side:number){const candidates=e.scales.filter(s=>s.name===name&&s.side===side);return candidates.length===1?candidates[0]:undefined;}
/** An edge-dominated mode must have no independent native support (opaque
 * or translucent), and its non-edge fragments must stay within the local
 * filtering kernel. A high-res check, not arbitrary 0.01%-of-picture area.
 * Apparent lower-resolution runs may be aliasing only if independently
 * registered finer source disproves them AND both reconstructions pass. */
export function proposeV4ComparativeEdgePalette(report:V4CandidateReport,reg:V4HighResReport,baseline:ScreenAnalysis,primarySide:number):V4ComparativeEvidence|undefined{
 if(baseline.status!=='ok'||baseline.formCountsUnconfirmed||baseline.reviewCodes?.length||reg.supplements.length)return;
 const source=screenSourceInks(baseline.inks).map(c=>rgb(c.sourceHex));if(source.length<2||source.length>10)return;
 const check=reg.sampleChecks.filter(s=>s.accepted&&s.sampleSide>=primarySide*1.5).sort((a,b)=>b.sampleSide-a.sampleSide)[0];if(!check)return;
 const evidence=source.map(c=>report.evidence.find(e=>e.source==='supplied'&&hex(e.rgb)===hex(c)));if(evidence.some(e=>!e))return;
 const removed:V2Rgb[]=[],retained:V2Rgb[]=[],edgeObservations:V4ComparativeEvidence['edgeObservations']=[];
 for(const c of source){const ev=evidence.find(e=>e&&hex(e.rgb)===hex(c))!,highest=highEvidence(ev,check.sampleName,check.sampleSide);
   if(!highest)return;const a=highest.artifact,edgeFraction=a.edgeBandPixels/Math.max(1,a.supportPixels),span=2*Math.ceil(check.sampleSide/512)+1;
   const localFragments=Math.max(...a.largestNonEdgeBox)<=span&&a.largestNonEdgeComponent<=span*span/2;
   // Exact/continuous high-res geometry is protected at ANY opacity. An
   // edge-only candidate can remain independent when it is a deliberately
   // drawn outline: this is why relative spatial replay is mandatory.
   const removal=!reserved(c)&&a.supportPixels>0&&edgeFraction>=.80&&ev.artifactEvidence.edgeBandFraction>=.80&&localFragments&&
    !highest.independent&&!a.independentPartialPlateaus&&!a.independentPartialLines&&!a.independentDetachedMarks&&highest.compactCores===0&&highest.exactCore===0&&highest.exactLine===0&&highest.largestDetachedComponent<=1&&ev.stableScales<=1;
   if(removal){removed.push(c);edgeObservations.push({rgb:c,edgeFraction,largestNonEdge:a.largestNonEdgeComponent,highSide:highest.side,lowResIndependent:ev.independent});}
   else{if(!highest.independent&&!ev.independent)return;retained.push(c);}
 }
 if(!removed.length||!retained.length)return;
 return {removed,retained,sampleName:check.sampleName,sampleSide:check.sampleSide,edgeObservations};
}
export function fitV4ComparativeEdge(data:Pixels,w:number,h:number,comparison:V4ComparisonSample,o:ScreenAnalysisOptions,evidence:V4ComparativeEvidence,baseline:ScreenAnalysis,maxWork=1_800_000):V4ComparativeResult{
 const source=screenSourceInks(baseline.inks).map(c=>rgb(c.sourceHex)),palette=evidence.retained,sourceKeys=new Set(source.map(hex));
 if(!source.length||[...palette,...evidence.removed].some(c=>!sourceKeys.has(hex(c)))||new Set([...palette,...evidence.removed].map(hex)).size!==source.length||evidence.removed.length+palette.length!==source.length||comparison.name!==evidence.sampleName)return {accepted:false,reason:'Несогласованный участок сравнительного теста.',evidence};
 if(Math.max(comparison.width,comparison.height)!==evidence.sampleSide||!checkV4HighResRegistration(data,w,h,comparison).accepted)return {accepted:false,reason:'Переданный образец не зарегистрирован с исходником.',evidence};
 // A report object is not proof of identity. Independently re-derive the
 // source and edge evidence from the exact received arrays before evaluating
 // a cheaper palette. The additional work occurs only for a shortlisted trial.
 const reg=discoverV4HighResSupplements(data,w,h,[comparison],source),actual=discoverV4CandidateHypotheses(data,w,h,extractV2Regions(data,w,h),{sourcePalette:source,comparisonSamples:[comparison]}),fresh=proposeV4ComparativeEdgePalette(actual,reg,baseline,Math.max(w,h));
 const key=(a:readonly V2Rgb[])=>a.map(hex).sort().join(',');
 if(!fresh||key(fresh.removed)!==key(evidence.removed)||key(fresh.retained)!==key(palette)||evidence.edgeObservations.length!==evidence.removed.length)return {accepted:false,reason:'Исходное локальное свидетельство не воспроизведено.',evidence};
 const full=[{data,width:w,height:h,name:'primary'},comparison],metrics:NonNullable<V4ComparativeResult['metrics']>=[];let coverage=100,p95=0,paletteSupport:V4ComparativeResult['paletteSupport'];
 for(const s of full){const fabric=rgb(o.fabricHex),dark=o.technology==='plastisol'&&o.fabricHex.toLowerCase()!=='#ffffff',opts={substrateRgb:fabric,whiteBase:dark?'solid' as const:'none' as const,opaqueSpace:'encoded' as const,maxWork,includeMasks:true,maxDeltaE:6};
  const a=fitScreenV4Overprint(s.data,s.width,s.height,source.map(rgb=>({rgb})),opts),b=fitScreenV4Overprint(s.data,s.width,s.height,palette.map(rgb=>({rgb})),opts);
  if(!a.complete||!b.complete||!a.masks||!b.masks||b.paletteSupport.some(p=>p.fittedDensityMass<=0))return {accepted:false,reason:'Бюджет или неполная цифровая реконструкция.',evidence,metrics};
  const ap=screenV4ReplayOverprint(a.masks,source.map(rgb=>({rgb})),fabric),bp=screenV4ReplayOverprint(b.masks,palette.map(rgb=>({rgb})),fabric);
  for(let i=0;i<s.data.length/4;i++)if(s.data[4*i+3]&&(!a.masks.model[i]||!b.masks.model[i]))return {accepted:false,reason:'Есть непросчитанные видимые пиксели.',evidence,metrics};
  const x=validateV4Spatial(s.data,ap,s.width,s.height),y=validateV4Spatial(s.data,bp,s.width,s.height),r=validateV4Spatial(ap,bp,s.width,s.height);
  // Compare changes against a sub-JND aggregate bound, never against an
  // equipment target. Full-source validation also checks localized independent
  // features; successful high-level coverage alone is insufficient.
  const accepted=x.accepted&&y.accepted&&r.accepted&&b.p95DeltaE-a.p95DeltaE<=1&&b.meanDeltaE-a.meanDeltaE<=.5&&a.fittedCoverage-b.fittedCoverage<=1;
  metrics.push({sample:s.name??'alternate',accepted,baselineCoverage:a.fittedCoverage,alternativeCoverage:b.fittedCoverage,baselineP95:a.p95DeltaE,alternativeP95:b.p95DeltaE,baselineMean:a.meanDeltaE,alternativeMean:b.meanDeltaE,relativeP95:r.p95,relativeMissing:r.missingFeatureComponents,spatialReasons:[...x.reasonCodes,...y.reasonCodes,...r.reasonCodes]});
  coverage=Math.min(coverage,b.fittedCoverage);p95=Math.max(p95,b.p95DeltaE);
  if(!accepted)return {accepted:false,reason:'Упрощённая палитра не прошла сравнительное пространственное воспроизведение.',evidence,metrics,coverage,p95};
  if(s.name==='primary')paletteSupport=b.paletteSupport.map(x=>({rgb:x.rgb,coverage:x.fittedDensityPercent}));
 }
 return {accepted:true,reason:'Нативная проверка не обнаружила независимой краски; обе палитры почти эквивалентны на двух зарегистрированных масштабах.',evidence,metrics,coverage,p95,paletteSupport};
}
