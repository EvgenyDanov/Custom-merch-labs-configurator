/**
 * Independent frozen V4 holdout, all authored fixtures; no private/real art.
 * Run --manifest-only before looking at candidate output, store both SHA256s.
 * Examples:
 *  node --import tsx deploy/check-screen-v4-holdout.mts --engines=v1,v2,v3
 *  node --import tsx deploy/check-screen-v4-holdout.mts --engines=v4 --strict
 *  node --import tsx deploy/check-screen-v4-holdout.mts --engines=v2,v4 --budget-check
 *  node --import tsx deploy/check-screen-v4-holdout.mts --engines=v2,v4 --registered-primary
 * This reports authored physical plate counts under an explicit digital
 * compositor. It cannot certify material reflectance or production masks.
 */
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import type {ScreenAnalysis,ScreenAnalysisOptions,ScreenInkSample} from '../shared/screenAnalysis';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000} from '../shared/screenAnalysis';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2';
import {diagnoseScreenRgbaV3,experimentalV3References} from '../shared/screenAnalysisV3Experimental';
import {makeV4BlindFixtures,proxyFor,type Fixture,type RGB,type Raster} from './lib/v4BlindFixtures';
const options=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
for(const k of options.keys())if(!['--manifest-only','--engines','--samples','--strict','--budget-check','--out','--multi-proxy','--registered-primary'].includes(k))throw Error('Unknown option: '+k);
const fixtures=await makeV4BlindFixtures();
const sha=(d:Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(d).digest('hex');
const digest=createHash('sha256');
for(const f of fixtures){
 const counts=f.plates.map(p=>({id:p.id,rgb:p.rgb,n:p.mask.reduce((acc,v)=>acc+(v>0?1:0),0),maskSha:sha(p.mask)}));
 if(counts.some(x=>x.n===0))throw Error('Empty authored plate '+f.id);
 digest.update(JSON.stringify({id:f.id,kind:f.kind,expectedForms:f.expectedForms,expectedAuto:f.expectedAuto,
  fabricHex:f.fabricHex,technology:f.technology,requiresReview:f.requiresReview,baseRole:f.baseRole,
  description:f.description,sourceMatchTolerance:f.sourceMatchTolerance,w:f.native.w,h:f.native.h,counts}));
 digest.update(f.native.d);
 for(const plane of f.latentHashInputs)digest.update(plane);
}
const manifest={type:'configuration',corpus:'independent-screen-v4-holdout-v1',familyCount:fixtures.length,
 authoredFamilies:fixtures.filter(f=>f.expectedForms!==null).length,requiredManualFamilies:fixtures.filter(f=>f.requiresReview).length,
 expectedOrdinaryAutoFamilies:fixtures.filter(f=>f.expectedAuto&&f.technology==='plastisol'&&(f.expectedForms??0)<=6).length,
 fixtureHash:digest.digest('hex'),generatorHash:sha(readFileSync(new URL('./lib/v4BlindFixtures.ts',import.meta.url)))};
console.log(JSON.stringify(manifest));
if(options.has('--manifest-only'))process.exit(0);
const registeredMode=options.has('--registered-primary');
const names=(options.get('--engines')??(registeredMode?'v2,v4':'v1,v2,v3')).split(',');
if(registeredMode&&(options.has('--multi-proxy')||(options.has('--samples')&&options.get('--samples')!=='canonical512')||names.some(x=>x!=='v2'&&x!=='v4')))throw Error('--registered-primary is a separate canonical V2/V4 benchmark, not --multi-proxy or all-samples');
if(names.some(x=>!['v1','v2','v3','v4'].includes(x)))throw Error('Unknown engine');
const modes=(options.get('--samples')??'canonical512,nearest512,smooth1024').split(',');
const SM:Record<string,{side:number,nearest:boolean}>={canonical512:{side:512,nearest:false},nearest512:{side:512,nearest:true},smooth1024:{side:1024,nearest:false}};
if(modes.some(x=>!(x in SM)))throw Error('Unknown sample name');
type EngineReturn={analysis:ScreenAnalysis;decision?:string};
type ComparisonSample={data:Uint8ClampedArray;width:number;height:number;name?:string};
type Engine=(r:Raster,o:ScreenAnalysisOptions,comparisonSamples?:ComparisonSample[])=>EngineReturn;
const engines:Record<string,Engine>={
 v1:(r,o)=>({analysis:analyzeScreenRgba(r.d,r.w,r.h,o)}),
 v2:(r,o)=>({analysis:analyzeScreenRgbaV2(r.d,r.w,r.h,o)}),
 v3:(r,o)=>{
  const d=diagnoseScreenRgbaV3(r.d,r.w,r.h,o);
  const a=d.decision==='validated-alternative'?experimentalV3References(d,o):analyzeScreenRgbaV2(r.d,r.w,r.h,o);
  return {analysis:a,decision:d.decision};
 }
};
if(names.includes('v4')){
 // Runtime dynamic import keeps the baseline build independent if development
 // V4 module does not yet exist. Use the same entry point as the experiment.
 const m=await import(new URL('../shared/screenAnalysisV4Experimental.ts',import.meta.url).href);
 engines.v4=(r,o,comparisonSamples)=>{
  if(typeof m.diagnoseScreenRgbaV4Experimental==='function'){
   const d=m.diagnoseScreenRgbaV4Experimental(r.d,r.w,r.h,o,comparisonSamples?.length?{comparisonSamples}:undefined);
   return {analysis:d.analysis,decision:d.decision};
  }
  return {analysis:m.analyzeScreenRgbaV4Experimental(r.d,r.w,r.h,o,comparisonSamples?.length?{comparisonSamples}:undefined)};
 };
}
const book:ScreenInkSample[]=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255]){const hex='#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join('');book.push({name:'Diagnostic RGB '+hex,hex});}
const parse=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as unknown as RGB;
function match(expected:readonly RGB[],a:ScreenAnalysis,maxDeltaE:number){
 const actual=screenSourceInks(a.inks);
 const distances=expected.map(x=>actual.map(y=>screenDeltaE2000(screenRgbToLab(x),screenRgbToLab(parse(y.sourceHex)))));
 const owners=actual.map(()=>-1);
 function augment(i:number,seen:Set<number>):boolean{
  const ordered=distances[i].map((e,j)=>({e,j})).sort((a,b)=>a.e-b.e);
  for(const {e,j} of ordered){if(seen.has(j)||e>maxDeltaE)continue;seen.add(j);if(owners[j]<0||augment(owners[j],seen)){owners[j]=i;return true}}
  return false;
 }
 for(let i=0;i<expected.length;i++)augment(i,new Set());
 return {matched:owners.filter(x=>x>=0).length,total:expected.length};
}
const confirmedCount=(a:ScreenAnalysis)=>!a.formCountsUnconfirmed&&(a.status==='ok'||(a.status==='manual'&&!!a.reviewCodes?.includes('form-limit')));
function assess(f:Fixture,r:Raster,name:string,sample:string,limit:number,engine:Engine,comparisonSamples?:ComparisonSample[]){
 const o:ScreenAnalysisOptions={fabricHex:f.fabricHex,technology:f.technology,maxForms:limit,book};
 const before=sha(r.d),comparisonBefore=comparisonSamples?.map(s=>sha(s.data)),t=performance.now();
 const {analysis:a,decision}=engine(r,o,comparisonSamples),ms=performance.now()-t;
 if(!a||!Array.isArray(a.inks))throw Error('Invalid engine response '+name);
 const expected=f.expectedForms,actual=a.inks.length,unconfirmed=!!a.formCountsUnconfirmed,confirmed=confirmedCount(a);
 const palette=screenSourceInks(a.inks).map(x=>x.sourceHex);
 const mx=expected===null?null:match(f.plates.map(x=>x.rgb),a,f.sourceMatchTolerance);
 const bases=a.inks.filter(x=>x.role==='underbase').length,whiteArtwork=a.inks.some(x=>x.role==='underbase'&&!!x.whiteArtwork);
 const baseCorrect=f.baseRole==='none'?bases===0:bases===1&&(f.baseRole==='underbase-white'?whiteArtwork:!whiteArtwork);
 const countCorrect=expected===null?null:expected===actual;
 const sourceCorrect=mx===null?null:mx.matched===mx.total;
 const modelCorrect=!!countCorrect&&sourceCorrect===true&&baseCorrect;
 const autoAllowed=expected!==null&&expected<=limit;
 // The sample's known authored state can be checked numerically even if
 // backend is conservative. Neither uncertain candidate count nor V3 shadow
 // alternatives constitute a confirmed count.
 const correctAuto=autoAllowed&&a.status==='ok'&&!unconfirmed&&modelCorrect;
 const correctThreshold=expected!==null&&expected>limit&&a.status==='manual'&&confirmed&&modelCorrect;
 const unsafe=expected===null?confirmed||a.status==='ok':confirmed&&!modelCorrect||a.status==='ok'&&expected>limit;
 return {type:'result',engine:name,id:f.id,kind:f.kind,technology:f.technology,sample,width:r.w,height:r.h,limit,expected,expectedAuto:f.expectedAuto,requiresReview:f.requiresReview,
  status:a.status,actual,confirmed,unconfirmed,codes:a.reviewCodes??[],decision,
  sourceMatch:mx,baseRole:f.baseRole,baseCorrect,countCorrect,sourceCorrect,modelCorrect,correctAuto,correctThreshold,unsafe,
  palette,roles:a.inks.map(x=>({role:x.role,whiteArtwork:x.whiteArtwork?.sourceHex??null})),mutated:before!==sha(r.d)||!!comparisonSamples?.some((s,i)=>comparisonBefore?.[i]!==sha(s.data)),ms:+ms.toFixed(2)};
}
type Row=ReturnType<typeof assess>;
const rows:Row[]=[],budgetRows: {engine:string,id:string,counts:number[],palettes:string[][],invariant:boolean}[]=[];
type RegistrationRow={id:string,nativeWidth:number,nativeHeight:number,eligible:boolean,comparisonWidth?:number,comparisonHeight?:number,primaryWidth?:number,primaryHeight?:number,accepted?:boolean,reason:string};
const registrationRows:RegistrationRow[]=[];
/** Exact native alpha crop, no Canvas resampling or hidden-color invention.
 * If the genuine crop exceeds 1024, downsample only; never upsample it. */
function genuineNativeCrop(r:Raster):Raster{
 let x0=r.w,y0=r.h,x1=0,y1=0;
 for(let y=0;y<r.h;y++)for(let x=0;x<r.w;x++)if(r.d[(y*r.w+x)*4+3]){
  x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);
 }
 if(x1<=x0||y1<=y0){x0=0;y0=0;x1=r.w;y1=r.h;}
 const w=x1-x0,h=y1-y0,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)d.set(r.d.subarray(((y0+y)*r.w+x0)*4,((y0+y)*r.w+x1)*4),y*w*4);
 return {w,h,d};
}
function runBudget(f:Fixture,r:Raster,name:string,mode:string,row:Row,comparisonSamples?:ComparisonSample[]){
 const lower=assess(f,r,name,mode,2,engines[name],comparisonSamples),higher=assess(f,r,name,mode,12,engines[name],comparisonSamples);
 const all=[lower,row,higher],signatures=all.map(x=>JSON.stringify([x.actual,x.palette,x.roles]));
 const b={engine:name,id:f.id,counts:all.map(x=>x.actual),palettes:all.map(x=>x.palette),invariant:signatures.every(x=>x===signatures[0])};budgetRows.push(b);console.log(JSON.stringify({type:'budget',...b}));
}
if(registeredMode){
 const {createV4RegisteredPrimary,checkV4HighResRegistration}=await import(new URL('../shared/screenV4HighRes.ts',import.meta.url).href);
 for(const f of fixtures){
  const n=genuineNativeCrop(f.native),side=Math.max(n.w,n.h);
  // A native crop at or below 512px has no genuinely higher-resolution
  // source than the ordinary analysis proxy. Exclude rather than fabricate.
  if(side<=512){registrationRows.push({id:f.id,nativeWidth:n.w,nativeHeight:n.h,eligible:false,reason:'native-at-or-below-512'});continue;}
  const h=side>1024?proxyFor(n,1024,false):n;
  const high:ComparisonSample={data:h.d,width:h.w,height:h.h,name:'genuine-native-crop'};
  // V4 requires ≥1.25× genuine comparison resolution. Derive a ≤512
  // registered primary at that ratio; do not inflate native pixels. The
  // original 512 V2 proxy remains a separate paired sampling baseline.
  const primarySide=Math.min(512,Math.floor(Math.max(h.w,h.h)/1.25));
  const p=createV4RegisteredPrimary(high,primarySide);
  if(!p){registrationRows.push({id:f.id,nativeWidth:n.w,nativeHeight:n.h,eligible:true,comparisonWidth:h.w,comparisonHeight:h.h,accepted:false,reason:'primary-construction-failed'});continue;}
  const rp:Raster={w:p.width,h:p.height,d:p.data instanceof Uint8ClampedArray?p.data:new Uint8ClampedArray(p.data)};
  const check=checkV4HighResRegistration(rp.d,rp.w,rp.h,high);
  registrationRows.push({id:f.id,nativeWidth:n.w,nativeHeight:n.h,eligible:true,comparisonWidth:h.w,comparisonHeight:h.h,primaryWidth:rp.w,primaryHeight:rp.h,accepted:check.accepted,reason:check.reason});
  const ordinary=assess(f,proxyFor(f.native,512,false),'v2','canonical512',6,engines.v2); rows.push(ordinary);console.log(JSON.stringify(ordinary));
  // V2 on identically registered primary, never with supplemental evidence.
  const baseline=assess(f,rp,'v2','registered-primary',6,engines.v2);rows.push(baseline);console.log(JSON.stringify(baseline));
  if(options.has('--budget-check'))runBudget(f,rp,'v2','registered-primary',baseline);
  if(names.includes('v4')){
   const comparisonSamples=check.accepted?[high]:undefined;
   const candidate=assess(f,rp,'v4','registered-primary',6,engines.v4,comparisonSamples);rows.push(candidate);console.log(JSON.stringify(candidate));
   if(options.has('--budget-check'))runBudget(f,rp,'v4','registered-primary',candidate,comparisonSamples);
  }
 }
}else for(const name of names)for(const f of fixtures)for(const mode of modes){
 const sm=SM[mode],r=proxyFor(f.native,sm.side,sm.nearest);
 // Extra evidence is generated independently from the SAME frozen native
 // source, never from expected inks or masks; primary run omits it.
 const comparisonSamples:ComparisonSample[]|undefined=options.has('--multi-proxy')&&name==='v4'?
  Object.entries(SM).filter(([id])=>id!==mode).map(([id,s])=>{const c=proxyFor(f.native,s.side,s.nearest);return {data:c.d,width:c.w,height:c.h,name:id}}):undefined;
 const row=assess(f,r,name,mode,6,engines[name],comparisonSamples);rows.push(row);console.log(JSON.stringify(row));
 if(options.has('--budget-check')&&mode==='canonical512')runBudget(f,r,name,mode,row,comparisonSamples);
}
function summary(r:Row[]){
 const expected=r.filter(x=>x.expected!==null),underLimit=expected.filter(x=>x.expected!<=x.limit),ordinary=underLimit.filter(x=>x.technology==='plastisol');
 const requiredManual=r.filter(x=>x.requiresReview),times=r.map(x=>x.ms).sort((a,b)=>a-b);
 return {cases:r.length,knownCountCases:expected.length,knownExactCount:expected.filter(x=>x.countCorrect).length,
  knownExactModel:expected.filter(x=>x.modelCorrect).length,confirmedWrong:expected.filter(x=>x.confirmed&&!x.modelCorrect).length,
  autoEligible:underLimit.length,correctAuto:underLimit.filter(x=>x.correctAuto).length,
  ordinaryAutoEligible:ordinary.length,ordinaryCorrectAuto:ordinary.filter(x=>x.correctAuto).length,
  thresholdEligible:expected.length-underLimit.length,correctThreshold:expected.filter(x=>x.correctThreshold).length,
  manualRequired:requiredManual.length,manualRequiredSafe:requiredManual.filter(x=>!x.unsafe&&x.status==='manual').length,
  wrongPhoto:expected.filter(x=>x.codes.includes('photo')).length,
  unsafe:r.filter(x=>x.unsafe).length,mutated:r.filter(x=>x.mutated).length,
  paletteRecall:expected.reduce((n,x)=>n+(x.sourceMatch?.matched??0),0),authoredSpots:expected.reduce((n,x)=>n+(x.sourceMatch?.total??0),0),
  p50:times.length?times[Math.floor(times.length*.5)]:null,p95:times.length?times[Math.ceil(times.length*.95)-1]:null,
  decisions:Object.fromEntries([...new Set(r.filter(x=>x.decision).map(x=>x.decision!))].sort().map(k=>[k,r.filter(x=>x.decision===k).length]))};
}
const summaries=Object.fromEntries(names.map(name=>{
 const er=rows.filter(x=>x.engine===name),byKind=Object.fromEntries([...new Set(er.map(x=>x.kind))].map(k=>[k,summary(er.filter(x=>x.kind===k))]));
 const canonical=summary(er.filter(x=>x.sample==='canonical512')),families=[...new Set(er.map(x=>x.id))];
 const stability={families:families.length,exactAllSamples:families.filter(f=>er.some(x=>x.id===f&&x.expected!==null)&&er.filter(x=>x.id===f).every(x=>x.modelCorrect)).length,
  countInvariant:families.filter(f=>new Set(er.filter(x=>x.id===f).map(x=>x.actual)).size===1).length,
  noUnsafeAllSamples:families.filter(f=>er.filter(x=>x.id===f).every(x=>!x.unsafe)).length,
  allAutoEligible:families.filter(f=>er.some(x=>x.id===f&&x.expected!==null&&x.expected<=6)).length,
  exactAutoAllSamples:families.filter(f=>er.filter(x=>x.id===f).every(x=>x.correctAuto)).length};
 return [name,{canonical,all:summary(er),byKind,stability,budget:{checked:budgetRows.filter(x=>x.engine===name).length,invariant:budgetRows.filter(x=>x.engine===name&&x.invariant).length}}];
}));
function pairChanges(before:Row[],after:Row[]){
 const old=new Map(before.map(x=>[x.id,x]));
 const pairs=after.flatMap(x=>old.has(x.id)?[[old.get(x.id)!,x] as const]:[]);
 return {paired:pairs.length,correctAutoGained:pairs.filter(([a,b])=>!a.correctAuto&&b.correctAuto).length,
  correctAutoLost:pairs.filter(([a,b])=>a.correctAuto&&!b.correctAuto).length,
  exactModelGained:pairs.filter(([a,b])=>!a.modelCorrect&&b.modelCorrect).length,
  exactModelLost:pairs.filter(([a,b])=>a.modelCorrect&&!b.modelCorrect).length,
  safetyImproved:pairs.filter(([a,b])=>a.unsafe&&!b.unsafe).length,
  safetyRegressed:pairs.filter(([a,b])=>!a.unsafe&&b.unsafe).length,
  countChanged:pairs.filter(([a,b])=>a.actual!==b.actual).length};
}
const registeredSummary=registeredMode?(()=>{
 const orig=rows.filter(x=>x.engine==='v2'&&x.sample==='canonical512'),v2=rows.filter(x=>x.engine==='v2'&&x.sample==='registered-primary'),v4=rows.filter(x=>x.engine==='v4'&&x.sample==='registered-primary');
 return {families:fixtures.length,nativeHigherEligible:registrationRows.filter(x=>x.eligible).length,nativeIneligible:registrationRows.filter(x=>!x.eligible).length,
  genuinelyRegistered:registrationRows.filter(x=>x.accepted).length,primaryLongestSides:registrationRows.filter(x=>x.primaryWidth&&x.primaryHeight).map(x=>Math.max(x.primaryWidth!,x.primaryHeight!)).sort((a,b)=>a-b),
  eligibleOriginalV2:summary(orig),eligibleRegisteredV2:summary(v2),eligibleRegisteredV4:v4.length?summary(v4):null,
  samplingEffect:pairChanges(orig,v2),candidateEffect:v4.length?pairChanges(v2,v4):null,
  endToEndEffect:v4.length?pairChanges(orig,v4):null};
})():undefined;
const final={type:'summary',manifest,multiProxy:options.has('--multi-proxy'),registeredPrimary:registeredMode,registered:registeredSummary,engines:registeredMode?undefined:summaries};console.log(JSON.stringify(final));
if(options.has('--out'))writeFileSync(options.get('--out')!,JSON.stringify({manifest,multiProxy:options.has('--multi-proxy'),registeredPrimary:registeredMode,registrationRows:registeredMode?registrationRows:undefined,rows,budgetRows,registered:registeredSummary,summary:registeredMode?undefined:summaries},null,2),{flag:'wx'});
if(options.has('--strict')&&(rows.some(x=>x.unsafe||x.mutated)||budgetRows.some(x=>!x.invariant)))process.exitCode=1;
