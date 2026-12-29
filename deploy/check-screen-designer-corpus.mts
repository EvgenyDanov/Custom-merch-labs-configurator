/** Offline evaluation on explicitly registered designer forms. No network,
 * no uploads, no DB/orders or production writes. Usage in docs. */
import {readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {readDesignerCorpusManifest,loadDesignerJob,type LoadedDesignerJob} from './lib/designerCorpus';
import {evaluateDesignerPalette,compareDigitalAssignmentProxy,summarizePhysicalMaskOverlap,type DesignerPaletteMetrics,type DensityPlane} from './lib/designerMetrics';
import {createDesignerProxy,proxyDesignerMask,digitalAssignmentMasks,type DesignerProxy} from './lib/designerProxy';
import {defaultScreenSettings,parseScreenSettings} from '../shared/screenSettings';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2';
import {diagnoseScreenRgbaV3,experimentalV3References} from '../shared/screenAnalysisV3Experimental';
import type {V2Reconstruction} from '../shared/screenV2Reconstruction';
import type {ScreenAnalysis,ScreenAnalysisOptions,ScreenInkSample} from '../shared/screenAnalysis';

const args=process.argv.slice(2),pos=args.filter(x=>!x.startsWith('--')),flags=new Map(args.filter(x=>x.startsWith('--')).map(x=>{const [key,...v]=x.slice(2).split('=');return [key,v.join('=')||'1']}));
if(pos.length!==2)throw Error('Usage: node --import tsx deploy/check-screen-designer-corpus.mts CORPUS_DIR manifest.json [--all-samples] [--book=/path/book.json] [--max-forms=6] [--out=report.json] [--strict]');
for(const k of flags.keys())if(!['all-samples','book','max-forms','out','strict','max-delta-e'].includes(k))throw Error('Unknown option: '+k);
const root=path.resolve(pos[0]),manifest=await readDesignerCorpusManifest(root,pos[1]);
const maxForms=Number(flags.get('max-forms')??6),maxDeltaE=Number(flags.get('max-delta-e')??10);
if(!Number.isInteger(maxForms)||maxForms<1||maxForms>32||!Number.isFinite(maxDeltaE)||maxDeltaE<0||maxDeltaE>100)throw Error('Invalid form/ΔE limit');
function syntheticBook():ScreenInkSample[]{const book:ScreenInkSample[]=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255]){const hex='#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join('');book.push({name:'Diagnostic RGB '+hex,hex});}return book;}
let book=syntheticBook(),compareInkHex=false;
if(flags.has('book')){const p=path.resolve(flags.get('book')!);if((await stat(p)).size>8*1024*1024)throw Error('Book exceeds limit');const raw=JSON.parse(await readFile(p,'utf8'));const result=parseScreenSettings({...defaultScreenSettings(),book:Array.isArray(raw)?raw:raw?.book});if(!result.ok)throw Error('Invalid reference ink book: '+result.errors.join('; '));book=result.settings.book;if(!book.length)throw Error('Empty reference ink book');compareInkHex=true;}
const samples=[{name:'canonical512',side:512,sample:'smooth' as const},...(flags.has('all-samples')?[{name:'nearest512',side:512,sample:'nearest' as const},{name:'smooth1024',side:1024,sample:'smooth' as const}]:[])];
const metricsOptions={maxForms,maxDeltaE,compareInkHex};
console.log(JSON.stringify({type:'configuration',schemaVersion:manifest.schemaVersion,registeredJobs:manifest.jobs.length,samples,maxForms,maxDeltaE,book:compareInkHex?'explicit-reference-book':'synthetic-diagnostic-book (picked ink comparison disabled)',note:'Designer-approved reference only counts toward primary accuracy. V3 is a manual shadow reference, not production output.'}));
function film(coverage:Uint8Array|undefined,width:number,height:number):DensityPlane|undefined{return coverage?{width,height,coverage,semantics:'physical-film',alphaBaked:true}:undefined;}
function matchedMasks(loaded:LoadedDesignerJob,analysis:ScreenAnalysis,metrics:DesignerPaletteMetrics,proof:V2Reconstruction|undefined,proxy:DesignerProxy){
  const masks=digitalAssignmentMasks(analysis,proof,proxy);return (metrics.sourcePalette.matches.length?metrics.sourcePalette.matches:metrics.palette.matches).map(m=>{
    const f=loaded.forms.find(v=>v.form.id===m.referenceId),original=f?.coverage;
    const reference=original?film(proxyDesignerMask(original,proxy.registration,proxy.width,proxy.height),proxy.width,proxy.height):undefined;
    const predicted=masks.get(m.candidateIndex);
    return {referenceId:m.referenceId,candidateIndex:m.candidateIndex,comparison:compareDigitalAssignmentProxy(reference,predicted?{width:proxy.width,height:proxy.height,coverage:predicted,semantics:'digital-assignment',alphaBaked:true}:undefined,m.role)};
  });
}
function summaryRow(loaded:LoadedDesignerJob,name:string,proxy:DesignerProxy,engine:'v1'|'v2'|'v3-shadow',a:ScreenAnalysis,ms:number,proof:V2Reconstruction|undefined,v3Decision?:string){
  const m=evaluateDesignerPalette(loaded.job,a,engine==='v3-shadow'&&v3Decision==='validated-alternative'?{...metricsOptions,compareInkHex:false}:metricsOptions);
  return {type:'result',jobId:loaded.job.id,family:loaded.job.family,provenance:loaded.job.provenance,technology:loaded.job.technology,style:loaded.job.style,fabricHex:loaded.job.fabricHex,
    sourceSha256:loaded.sourceSha256,sample:name,dimensions:[proxy.width,proxy.height],registration:proxy.registration,engine,elapsedMs:Math.round(ms*10)/10,status:a.status,codes:a.reviewCodes??[],unconfirmed:!!a.formCountsUnconfirmed,
    refs:a.inks.map(c=>({role:c.role,sourceHex:c.sourceHex,hex:c.hex,whiteArtwork:c.whiteArtwork?.sourceHex,sourceCoverage:c.coverage})),v3Decision,metrics:m,maskDiagnostics:matchedMasks(loaded,a,m,proof,proxy)};
}
type ResultRow=ReturnType<typeof summaryRow>;
const rows:ResultRow[]=[],unavailable:{jobId:string;reason:string}[]=[];
for(const job of manifest.jobs){
  let loaded:LoadedDesignerJob;
  try{loaded=await loadDesignerJob(root,job);}catch(e){const error={jobId:job.id,reason:e instanceof Error?e.message:'Unknown load error'};unavailable.push(error);console.log(JSON.stringify({type:'excluded',...error}));continue;}
  const {width,height,rgba}=loaded.source;
  const physicalOverlap=summarizePhysicalMaskOverlap(loaded.forms.map(f=>({id:f.form.id,plane:film(f.coverage,width,height)})));
  console.log(JSON.stringify({type:'reference',jobId:job.id,provenance:job.provenance,style:job.style,technology:job.technology,canvas:[width,height],sourceSha256:loaded.sourceSha256,forms:loaded.forms.map(f=>({id:f.form.id,role:f.form.role,sourceHex:f.form.sourceHex,referenceHex:f.form.referenceHex,maskSha256:f.maskSha256})),physicalOverlap}));
  for(const sample of samples){
    const proxy=createDesignerProxy(rgba,width,height,sample.side,sample.sample),o:ScreenAnalysisOptions={fabricHex:job.fabricHex,technology:job.technology,maxForms,book};
    const start1=performance.now();
    // V3 internally runs the genuine V1 baseline and V2 diagnostic. Actual V2
    // is evaluated separately to preserve its small-exact-palette fast path.
    const {analyzeScreenRgba}=await import('../shared/screenAnalysis');const v1=analyzeScreenRgba(proxy.rgba,proxy.width,proxy.height,o),time1=performance.now()-start1;
    const start2=performance.now(),v2=analyzeScreenRgbaV2(proxy.rgba,proxy.width,proxy.height,o),time2=performance.now()-start2;
    const start3=performance.now(),v3=diagnoseScreenRgbaV3(proxy.rgba,proxy.width,proxy.height,o),time3=performance.now()-start3;
    const v3ref=v3.decision==='validated-alternative'?experimentalV3References(v3,o):v2;
    const v2proof=v3.baseline.decision==='region-certified'?v3.baseline.reconstruction:undefined;
    const v3proof=v3.selected?.validation.reconstruction??v2proof;
    for(const row of [summaryRow(loaded,sample.name,proxy,'v1',v1,time1,undefined),summaryRow(loaded,sample.name,proxy,'v2',v2,time2,v2proof),summaryRow(loaded,sample.name,proxy,'v3-shadow',v3ref,time3,v3proof,v3.decision)]){rows.push(row);console.log(JSON.stringify(row));}
  }
}
const median=(a:number[])=>a.length?[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)/2)]:null;
const calc=(r:ResultRow[])=>({cases:r.length,confirmed:r.filter(x=>x.metrics.confirmed).length,unconfirmed:r.filter(x=>!x.metrics.confirmed).length,
  exactCount:r.filter(x=>x.metrics.countExact===true).length,confirmedWrongCount:r.filter(x=>x.metrics.confidentlyWrongCount).length,unsafeAuto:r.filter(x=>x.metrics.unsafeAuto).length,unsafeSourceAuto:r.filter(x=>x.metrics.unsafeSourceAuto).length,invalidResults:r.filter(x=>x.metrics.invalidResult).length,safeManual:r.filter(x=>x.metrics.safeManual).length,
  exactAutoCount:r.filter(x=>x.status==='ok'&&x.metrics.countExact===true).length,wrongPhoto:r.filter(x=>x.metrics.photo&&x.metrics.suitabilityExpected==='spot').length,
  knownReferenceColors:r.reduce((s,x)=>s+x.metrics.palette.scorableReferenceCount,0),matchedReferenceColors:r.reduce((s,x)=>s+x.metrics.palette.matches.length,0),knownSourceColors:r.reduce((s,x)=>s+x.metrics.sourcePalette.scorableReferenceCount,0),matchedSourceColors:r.reduce((s,x)=>s+x.metrics.sourcePalette.matches.length,0),medianMs:median(r.map(x=>x.elapsedMs)),
  diagnosticMasks:r.reduce((s,x)=>s+x.maskDiagnostics.filter(m=>m.comparison.status==='compared').length,0)});
const summary=Object.fromEntries((['v1','v2','v3-shadow'] as const).map(engine=>{
  const canonical=rows.filter(x=>x.engine===engine&&x.sample==='canonical512');const approved=canonical.filter(x=>x.metrics.approved&&x.metrics.ordinarySpot);
  const families=[...new Set(approved.map(x=>x.family))];
  return [engine,{approvedOrdinarySpot:calc(approved),otherReferences:calc(canonical.filter(x=>!approved.includes(x))),approvedFamilies:families.length,
    familiesWithWrongConfirmation:families.filter(f=>approved.some(x=>x.family===f&&x.metrics.confidentlyWrongCount)).length,
    alternateSamples:calc(rows.filter(x=>x.engine===engine&&x.sample!=='canonical512'&&x.metrics.approved&&x.metrics.ordinarySpot))}];}));
const final={type:'summary',loadedJobs:manifest.jobs.length-unavailable.length,excludedJobs:unavailable,summary};console.log(JSON.stringify(final));
if(flags.has('out'))await writeFile(path.resolve(flags.get('out')!),JSON.stringify({results:rows,...final},null,2),{flag:'wx'});
if(flags.has('strict')&&(unavailable.length||!rows.some(x=>x.metrics.approved&&x.metrics.ordinarySpot)||rows.some(x=>x.engine==='v2'&&x.metrics.approved&&x.metrics.ordinarySpot&&(x.metrics.unsafeAuto||x.metrics.confidentlyWrongCount||x.metrics.invalidResult))))process.exitCode=1;
