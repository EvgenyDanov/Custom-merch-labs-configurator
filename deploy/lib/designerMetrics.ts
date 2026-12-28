/** Offline evaluation only. RGB swatches and digital candidate counts are not physical separations. */
import {screenDeltaE2000,screenRgbToLab,type ScreenAnalysis,type ScreenInk} from '../../shared/screenAnalysis';

export type MetricReferenceRole='ink'|'underbase'|'underbase-white'|'top-white'|'process'|'unknown'|'special-effect';
export interface MetricReferenceForm {id:string;role:MetricReferenceRole;sourceHex?:string;referenceHex?:string}
export interface DesignerMetricJob {
  id:string;provenance:'designer-approved'|'studio-generated'|'unverified';
  fabricHex:string;technology:string;style:'spot'|'process';expectedSuitability?:'spot'|'review';
  physicalForms:readonly MetricReferenceForm[];
}
export interface DesignerMatch {
  referenceId:string;candidateIndex:number;role:MetricReferenceRole;
  sourceDeltaE:number|null;inkDeltaE:number|null;comparison:'source-rgb'|'ink-rgb'|'both'|'role-only';
}
type PaletteOptions={maxForms?:number;maxDeltaE?:number;/** False when candidate hex is a source-color placeholder, not a picked ink. */pickedInkAvailable?:boolean;compareInkHex?:boolean};
const HEX=/^#[0-9a-f]{6}$/i;
const valid=(s:string|undefined):s is string=>typeof s==='string'&&HEX.test(s);
const rgb=(s:string):[number,number,number]=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number];
const white=(s:string|undefined)=>valid(s)&&Math.min(...rgb(s))>=248&&Math.max(...rgb(s))-Math.min(...rgb(s))<=4;
const delta=(a:string|undefined,b:string|undefined):number|null=>valid(a)&&valid(b)?screenDeltaE2000(screenRgbToLab(rgb(a)),screenRgbToLab(rgb(b))):null;
function candidateRole(c:ScreenInk):'ink'|'underbase'|'underbase-white'|'top-white' {
  return c.role==='underbase'?(c.whiteArtwork?'underbase-white':'underbase'):(white(c.sourceHex)?'top-white':'ink');
}
function roleMatches(r:MetricReferenceForm,c:ScreenInk){
  const role=candidateRole(c);
  // A standalone explicitly white source may be documented as ordinary ink on a white garment.
  // A combined underbase is never split into two virtual candidates.
  return r.role===role||(r.role==='ink'&&role==='top-white'&&white(r.sourceHex??r.referenceHex));
}
function evaluable(r:MetricReferenceForm,pickedInkAvailable=true){
  return ['underbase','underbase-white','top-white'].includes(r.role)||
    (r.role==='ink'&&(valid(r.sourceHex)||(pickedInkAvailable&&valid(r.referenceHex))));
}
function compatible(r:MetricReferenceForm,c:ScreenInk,threshold:number,pickedInkAvailable:boolean):Omit<DesignerMatch,'referenceId'|'candidateIndex'>|undefined {
  if(!evaluable(r,pickedInkAvailable)||!roleMatches(r,c))return;
  const source=delta(r.sourceHex,candidateRole(c)==='underbase-white'?c.whiteArtwork?.sourceHex:c.sourceHex);
  const ink=pickedInkAvailable?delta(r.referenceHex,c.hex):null;
  if((valid(r.sourceHex)&&source===null)||(pickedInkAvailable&&valid(r.referenceHex)&&ink===null))return;
  if((source??0)>threshold||(ink??0)>threshold)return;
  return {role:r.role,sourceDeltaE:source,inkDeltaE:ink,comparison:source!==null?(ink!==null?'both':'source-rgb'):(ink!==null?'ink-rgb':'role-only')};
}
type Edge={to:number;rev:number;capacity:number;cost:number;match?:DesignerMatch};
/** Successive shortest augmenting paths (unit-capacity min-cost max-flow).
 * Maximize the number of compatible pairs first; then minimize total declared-domain distance.
 * Unlike a greedy sort, a very close pair may be sacrificed to recover two valid forms. */
function matchForms(forms:readonly MetricReferenceForm[],inks:readonly ScreenInk[],threshold:number,pickedInkAvailable:boolean):DesignerMatch[]{
  const n=forms.length,m=inks.length,source=n+m,sink=source+1,len=sink+1;
  const graph:Edge[][]=Array.from({length:len},()=>[]);
  function edge(u:number,v:number,cost:number,match?:DesignerMatch){
    graph[u].push({to:v,rev:graph[v].length,capacity:1,cost,match});
    graph[v].push({to:u,rev:graph[u].length-1,capacity:0,cost:-cost});
  }
  forms.forEach((f,i)=>{
    edge(source,i,0);
    inks.forEach((ink,j)=>{
      const pair=compatible(f,ink,threshold,pickedInkAvailable);
      if(pair){
        const d=[pair.sourceDeltaE,pair.inkDeltaE].filter((x):x is number=>x!==null);
        const score=d.length?d.reduce((a,b)=>a+b,0)/d.length:0;
        edge(i,n+j,score,{referenceId:f.id,candidateIndex:j,...pair});
      }
    });
  });
  inks.forEach((_,j)=>edge(n+j,sink,0));
  for(;;){
    const dist=Array<number>(len).fill(Infinity),prev=Array<{u:number;edge:number}|undefined>(len).fill(undefined);
    dist[source]=0;
    for(let k=0;k<len-1;k++){
      let changed=false;
      for(let u=0;u<len;u++)if(Number.isFinite(dist[u])){
        for(let ei=0;ei<graph[u].length;ei++){
          const e=graph[u][ei];
          if(e.capacity&&dist[u]+e.cost<dist[e.to]-1e-10){dist[e.to]=dist[u]+e.cost;prev[e.to]={u,edge:ei};changed=true}
        }
      }
      if(!changed)break;
    }
    if(!prev[sink])break;
    for(let v=sink;v!==source;){
      const p=prev[v]!;
      const e=graph[p.u][p.edge];e.capacity=0;graph[v][e.rev].capacity=1;v=p.u;
    }
  }
  return graph.slice(0,n).flatMap(edges=>edges.filter(e=>e.match&&e.capacity===0).map(e=>e.match!));
}

export function evaluateDesignerPalette(job:DesignerMetricJob,analysis:ScreenAnalysis,options:PaletteOptions={}){
  const threshold=options.maxDeltaE??10,maxForms=options.maxForms??6,pickedInkAvailable=options.compareInkHex??options.pickedInkAvailable??true;
  if(!Number.isFinite(threshold)||threshold<0||!Number.isInteger(maxForms)||maxForms<1)throw new RangeError('Invalid metric thresholds');
  if(new Set(job.physicalForms.map(f=>f.id)).size!==job.physicalForms.length)throw new Error('Duplicate physical form IDs');
  const ordinarySpot=job.style==='spot'&&['plastisol','water'].includes(job.technology)&&
    !job.physicalForms.some(f=>['process','special-effect'].includes(f.role));
  const approved=job.provenance==='designer-approved';
  const reviewCodes=analysis.reviewCodes??[];
  const photo=reviewCodes.includes('photo');
  const estimateCount=analysis.inks.length;
  const referenceCount=job.physicalForms.length,physicalReferenceKnown=referenceCount>0;
  const unconfirmed=!!analysis.formCountsUnconfirmed||!!analysis.continuousToneUnconfirmed||photo||
    reviewCodes.some(code=>['complex','invalid','alpha','fabric','technology'].includes(code))||
    (analysis.status==='manual'&&reviewCodes.length===0);
  // A manual form-limit ("can't print this set on this machine") can still be a numeric estimate;
  // other manual reasons without explicit evidence must not become a confirmed count.
  const invalidResult=analysis.status==='empty'&&(physicalReferenceKnown||estimateCount>0||job.expectedSuitability==='review');
  const confirmed=ordinarySpot&&physicalReferenceKnown&&!unconfirmed&&!invalidResult;
  const countError=confirmed?estimateCount-referenceCount:null;
  const countExact=countError===null?null:countError===0;
  const confidentlyWrongCount=approved&&confirmed&&countError!==0;
  const suitabilityExpected=!ordinarySpot?null:job.expectedSuitability??null;
  const predictedSuitability=analysis.status==='manual'?'review':analysis.status==='empty'?'empty':'spot';
  const suitabilityCorrect=suitabilityExpected===null||predictedSuitability==='empty'?null:suitabilityExpected===predictedSuitability;
  // The independent source-domain check must not mistake a poor picked-ink
  // match for an absent source pigment. Explicit source RGB only, no fallback.
  const sourceForms=ordinarySpot?job.physicalForms.filter(f=>valid(f.sourceHex)&&evaluable(f,false)):[];
  const sourceMatches=matchForms(sourceForms,analysis.inks,threshold,false);
  const matchedSourceIds=new Set(sourceMatches.map(m=>m.referenceId));
  const sourceMissingReferenceIds=sourceForms.filter(f=>!matchedSourceIds.has(f.id)).map(f=>f.id);
  const sourcePaletteMissing=approved&&analysis.status==='ok'&&ordinarySpot&&sourceMissingReferenceIds.length>0;
  const unsafeSourceAuto=sourcePaletteMissing;
  const unsafeAuto=approved&&analysis.status==='ok'&&ordinarySpot&&(confidentlyWrongCount||suitabilityExpected==='review'||referenceCount>maxForms||unsafeSourceAuto);
  const safeManual=approved&&ordinarySpot&&analysis.status==='manual'&&(!confirmed||countExact===true)&&!unsafeAuto;
  const matches=ordinarySpot?matchForms(job.physicalForms,analysis.inks,threshold,pickedInkAvailable):[];
  const scorableForms=ordinarySpot?job.physicalForms.filter(f=>evaluable(f,pickedInkAvailable)):[];
  const unscoredReferenceIds=job.physicalForms.filter(f=>!scorableForms.includes(f)).map(f=>f.id);
  const matchedReferenceIds=new Set(matches.map(m=>m.referenceId));
  const matchedCandidates=new Set(matches.map(m=>m.candidateIndex));
  const fullyScorable=ordinarySpot&&physicalReferenceKnown&&unscoredReferenceIds.length===0;
  // Missing/unknown reference colors make unmatched candidates indeterminate, not false positives.
  const unmatchedCandidateIndices=analysis.inks.map((_,i)=>i).filter(i=>!matchedCandidates.has(i));
  const missingReferenceIds=scorableForms.filter(f=>!matchedReferenceIds.has(f.id)).map(f=>f.id);
  const precision=fullyScorable&&estimateCount>0?matches.length/estimateCount:null;
  const recall=scorableForms.length?matches.length/scorableForms.length:null;
  return {
    id:job.id,provenance:job.provenance,ordinarySpot,approved,referenceCount:physicalReferenceKnown?referenceCount:null,physicalReferenceKnown,estimateCount,confirmed,countError,
    absoluteCountError:countError===null?null:Math.abs(countError),countExact,confidentlyWrongCount,unsafeAuto,safeManual,invalidResult,sourcePaletteMissing,unsafeSourceAuto,
    suitabilityExpected,predictedSuitability,suitabilityCorrect,photo,overEquipmentLimit:ordinarySpot&&referenceCount>maxForms,
    estimatedOverLimit:confirmed?estimateCount>maxForms:null,thresholdAlert:ordinarySpot&&referenceCount>maxForms&&analysis.status==='ok',
    sourcePalette:{matches:sourceMatches,scorableReferenceCount:sourceForms.length,missingReferenceIds:sourceMissingReferenceIds,recall:sourceForms.length?sourceMatches.length/sourceForms.length:null},
    palette:{matches,scorableReferenceCount:scorableForms.length,unscoredReferenceIds,missingReferenceIds,unmatchedCandidateIndices,
      precision,recall,fullyScorable,pickedInkAvailable,thresholdDeltaE:threshold,
      comparisonSemantics:'approximate sRGB D65 CIEDE2000; source-to-source and ink-to-ink separately, not measured print color' as const},
  };
}
export type DesignerPaletteMetrics=ReturnType<typeof evaluateDesignerPalette>;

export interface DensityPlane{
  width:number;height:number;coverage:Uint8Array;
  /** Film/plate density, NOT reconstructed RGB mixing weights. 255 = full ink. */
  semantics:'physical-film';
  /** Whether source alpha has already been applied to these densities. */
  alphaBaked:boolean;
}
type MaskUnavailableReason='missing-reference'|'missing-prediction'|'unaligned-dimensions'|'invalid-plane'|'different-alpha-semantics'|'not-physical-film';
type MaskValues={weightedIoU:number|null;weightedDice:number|null;meanAbsoluteDensityError:number;foregroundMeanAbsoluteDensityError:number|null;overlapDensity:number;unionDensity:number;referenceDensity:number;predictedDensity:number;pixels:number};
export type MaskComparison={status:'compared';values:MaskValues}|{status:'excluded';reason:MaskUnavailableReason};
function validPlane(p:DensityPlane){
  return Number.isSafeInteger(p.width)&&Number.isSafeInteger(p.height)&&p.width>0&&p.height>0&&
    Number.isSafeInteger(p.width*p.height)&&p.coverage instanceof Uint8Array&&p.coverage.length===p.width*p.height&&typeof p.alphaBaked==='boolean';
}
export function compareDesignerMasks(reference:DensityPlane|undefined,prediction:DensityPlane|undefined):MaskComparison{
  if(!reference)return {status:'excluded',reason:'missing-reference'};
  if(!prediction)return {status:'excluded',reason:'missing-prediction'};
  if(reference.semantics!=='physical-film'||prediction.semantics!=='physical-film')return {status:'excluded',reason:'not-physical-film'};
  if(!validPlane(reference)||!validPlane(prediction))return {status:'excluded',reason:'invalid-plane'};
  if(reference.width!==prediction.width||reference.height!==prediction.height)return {status:'excluded',reason:'unaligned-dimensions'};
  if(reference.alphaBaked!==prediction.alphaBaked)return {status:'excluded',reason:'different-alpha-semantics'};
  let inter=0,union=0,sumR=0,sumP=0,error=0,foreground=0;
  for(let i=0;i<reference.coverage.length;i++){
    const a=reference.coverage[i],b=prediction.coverage[i];
    inter+=Math.min(a,b);union+=Math.max(a,b);sumR+=a;sumP+=b;error+=Math.abs(a-b);
    if(a||b)foreground++;
  }
  const pixels=reference.coverage.length;
  return {status:'compared',values:{weightedIoU:union?inter/union:null,weightedDice:sumR+sumP?2*inter/(sumR+sumP):null,
    meanAbsoluteDensityError:error/(pixels*255),foregroundMeanAbsoluteDensityError:foreground?error/(foreground*255):null,
    overlapDensity:inter/255,unionDensity:union/255,referenceDensity:sumR/255,predictedDensity:sumP/255,pixels}};
}
export interface PhysicalMaskChannel {id:string;plane:DensityPlane|undefined}
/** Report each pair's overlap and unconstrained summed ink density. Different
 * screens can physically overlap; multiple full-density forms at one pixel
 * deliberately contribute multiple pixel-equivalents of ink. */
export function summarizePhysicalMaskOverlap(channels:readonly PhysicalMaskChannel[]){
  const pairs:{firstId:string;secondId:string;comparison:MaskComparison}[]=[];
  for(let i=0;i<channels.length;i++)for(let j=i+1;j<channels.length;j++)pairs.push({
    firstId:channels[i].id,secondId:channels[j].id,comparison:compareDesignerMasks(channels[i].plane,channels[j].plane)});
  const first=channels[0]?.plane;
  if(!first||!channels.every(c=>c.plane&&compareDesignerMasks(first,c.plane).status==='compared'))
    return {pairs,complete:false,totalDensity:null,pixelsWithMultipleFullEquivalents:null};
  let sum=0,multiple=0;
  for(let i=0;i<first.coverage.length;i++){
    let total=0;for(const c of channels)total+=c.plane!.coverage[i];
    sum+=total;if(total>255)multiple++;
  }
  return {pairs,complete:true,totalDensity:sum/255,pixelsWithMultipleFullEquivalents:multiple};
}

export interface DigitalAssignmentPlane extends Omit<DensityPlane,'semantics'>{
  semantics:'digital-assignment';
}
/** A deliberately different return type, never a production-mask pass.
 * Resampling/alignment must be explicitly performed and recorded by the caller.
 * Only ordinary colored inks have a meaningful assignment diagnostic; white
 * underbase, shared white, top-white, unknown/process/effects are excluded. */
export function compareDigitalAssignmentProxy(reference:DensityPlane|undefined,prediction:DigitalAssignmentPlane|undefined,role:MetricReferenceRole){
  if(role!=='ink')return {status:'excluded' as const,reason:'unsupported-proxy-role' as const,productionComparable:false as const};
  if(prediction&&prediction.semantics!=='digital-assignment')
    return {status:'excluded' as const,reason:'invalid-proxy-semantics' as const,productionComparable:false as const};
  const comparison=compareDesignerMasks(reference,prediction?{...prediction,semantics:'physical-film'}:undefined);
  return {...comparison,productionComparable:false as const,diagnostic:'Digital source assignment vs physical film density, non-equivalent' as const};
}
