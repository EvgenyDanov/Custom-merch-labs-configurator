/** Same-process warmed exact A/B timing check on frozen inputs. Run from
 * the isolated baseline checkout; candidate modules must be in a separate
 * checkout and match the earlier full performance result. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {fixtures as oldFixtures,sha,truthEntry,type Fixture} from './check-screen-designer-engine-fixtures.mts';
import {fixtures as nativeFixtures,nativeTruthEntry,type Geometry,type NativeFixture} from './check-screen-literal-native-holdout.mts';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2';
import {type ScreenAnalysis,type ScreenInkSample,type ScreenAnalysisOptions} from '../shared/screenAnalysis';
import {renderScreenProxy} from '../server/lib/export';
import {DEFAULT_PRICING} from '../server/lib/defaultPricing';
import {SCREEN_NAME,defaultScreenSettings} from '../shared/screenSettings';
import {planScreenGroups,type ScreenGroupPlan} from '../shared/screenPricing';
import {layerExtent} from '../shared/prints';
import type {Layer,Product,Project} from '../shared/types';
type Controls={version:number;baselineCommit:string;cap:number;directWarmup:number;directRepeats:number;workerWarmup:number;workerRepeats:number;cases:Case[]};
type Case={cohort:'real'|'synthetic';id:string;sha256?:string;fixtureSet?:'designer'|'literal-native';fixtureSha?:string;corpusSha?:string;rgbaSha?:string;latentSha?:string;fabric:string;technology:Fixture['technology'];samples:string[];geometry?:Geometry;width?:number;height?:number};
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
for(const k of ['--manifest','--private','--out','--candidate-root','--baseline-result','--candidate-result'])if(!arg.get(k))throw Error('Use --manifest=frozen.json --private=paths.json --baseline-result=A.json --candidate-result=B.json --candidate-root=/isolated/checkout --out=result.json');
const candidateRoot=fs.realpathSync(arg.get('--candidate-root')!);
const originalFull=JSON.parse(fs.readFileSync(arg.get('--baseline-result')!,'utf8')),candidateFull=JSON.parse(fs.readFileSync(arg.get('--candidate-result')!,'utf8'));
if(originalFull.manifestSha!==candidateFull.manifestSha)throw Error('Full results use different protocols');
for(const f of originalFull.engineManifest)if(sha(fs.readFileSync(new URL(f.file,import.meta.url)))!==f.sha)throw Error('Baseline module changed '+f.file);
const expectedCandidate=Object.fromEntries(candidateFull.engineManifest.map((f:any)=>[f.file,f.sha]));
for(const f of candidateFull.engineManifest){const local=path.resolve(candidateRoot,'deploy',f.file);if(!local.startsWith(candidateRoot+path.sep)||sha(fs.readFileSync(local))!==f.sha)throw Error('Candidate module changed '+f.file);}
const {analyzeScreenRgbaV2:analyzeB}=await import(pathToFileURL(path.join(candidateRoot,'shared','screenAnalysisV2.ts')).href);
const analyzeA=analyzeScreenRgbaV2;
if(analyzeA===analyzeB)throw Error('Not independent module instances');
const manifestBytes=fs.readFileSync(arg.get('--manifest')!),manifest=JSON.parse(manifestBytes.toString()) as Controls;
if(sha(manifestBytes)!==originalFull.manifestSha)throw Error('Frozen manifest mismatch');
if(manifest.version!==1||manifest.cap!==6||manifest.directWarmup!==1||manifest.directRepeats!==3||manifest.workerWarmup!==0||manifest.workerRepeats!==2||manifest.cases.length!==5)throw Error('Control protocol mismatch');
const caseFilter=new Set(arg.get('--cases')?.split(',')??[]),sampleFilter=new Set(arg.get('--samples')?.split(',')??[]);
if([...caseFilter].some(id=>!manifest.cases.some(c=>c.id===id))||[...sampleFilter].some(x=>x!=='actual512'))throw Error('Unknown fixed case/sample');
const privateRows=JSON.parse(fs.readFileSync(arg.get('--private')!,'utf8')) as {id:string;file:string;fabric:string;technology:Case['technology']}[];
const real=new Map(privateRows.map(r=>[r.id,r]));
const book:ScreenInkSample[]=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255])book.push({name:'Diagnostic RGB #'+[r,g,b].map(x=>x.toString(16).padStart(2,'0')).join(''),hex:'#'+[r,g,b].map(x=>x.toString(16).padStart(2,'0')).join('')});
const opts=(fabricHex:string,technology:Fixture['technology']):ScreenAnalysisOptions=>({fabricHex,technology,maxForms:manifest.cap,book});
function canonical(v:any):any{if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,canonical(v[k])]));return v;}
function identity(a:ScreenAnalysis|null){const full=JSON.stringify(canonical(a));return {full,analysisSha:sha(full),status:a?.status??'worker-null',count:a?.inks.length??null};}
function readSafe(p:string){try{return fs.readFileSync(p,'utf8').trim();}catch{return null;}}
function environment(){return {at:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,model:os.cpus()[0]?.model,osCpuCount:os.cpus().length,availableParallelism:os.availableParallelism(),loadavg:os.loadavg(),affinity:readSafe('/proc/self/status')?.split('\n').find(x=>x.startsWith('Cpus_allowed_list:'))??null,cpuMax:readSafe('/sys/fs/cgroup/cpu.max'),procLoadavg:readSafe('/proc/loadavg'),rssMb:Math.round(process.memoryUsage().rss/1048576)}}
const startEnvironment=environment();
const runtimeFiles=['../shared/screenAnalysis.ts','../shared/screenAnalysisV2.ts','../shared/screenV2Suitability.ts','../shared/screenV2Regions.ts','../shared/screenEvidence.ts','../server/lib/screenWorker.ts','../server/lib/screenV4NativeGroup.ts','../server/lib/screenV5StraightGroup.ts'];
const engineManifest=runtimeFiles.map(file=>({file,sha:sha(fs.readFileSync(new URL(file,import.meta.url)))})),engineManifestSha=sha(JSON.stringify(engineManifest));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-perf-'));
function group(file:string,w:number,h:number,fabric:string,technology:Fixture['technology'],geometry?:Geometry){
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,centerlineX:200,necklineY:0,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Designer engine check',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Cloth',hex:fabric,dark:fabric!=='#ffffff'}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const scale=(geometry?.maxSideMm??300)/Math.max(w,h),l:Layer={id:'img',pieceId:'front',type:'image',file,cx:geometry?.cx??200,cy:geometry?.cy??200,width:scale*w,height:scale*h,rotation:geometry?.rotation??0,visible:true,srcWidthPx:w,srcHeightPx:h};
 const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:geometry?.margin??5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А3',widthMm:l.width,heightMm:l.height,quantity:55,technology,effects:[],members:[]};
 if(geometry){product.screenPrinting={enabled:true,hoodie:false};l.application={technique:'screen',technology,effects:[]};const settings=defaultScreenSettings();settings.enabled=true;const planning=planScreenGroups(product,project,settings);if(planning.groups.length!==1)throw Error('Canonical group mismatch');return {product,project,plan:planning.groups[0]};}
 return {product,project,plan};
}
const rows:any[]=[];
function timer(){const cpu=process.cpuUsage(),t=performance.now();return ()=>{const c=process.cpuUsage(cpu);return {wallMs:+(performance.now()-t).toFixed(3),cpuMs:+((c.user+c.system)/1000).toFixed(3),cpuUserMs:+(c.user/1000).toFixed(3),cpuSystemMs:+(c.system/1000).toFixed(3)};};}
function fixtureFor(c:Case){
 const set=c.fixtureSet==='literal-native',file=set?'./check-screen-literal-native-holdout.mts':'./check-screen-designer-engine-fixtures.mts',frozenName=set?'./check-screen-literal-native-frozen.json':'./check-screen-designer-engine-frozen.json';
 const frozen=JSON.parse(fs.readFileSync(new URL(frozenName,import.meta.url),'utf8'));
 if(frozen.corpusSha256!==c.corpusSha||sha(fs.readFileSync(new URL(file,import.meta.url)))!==c.fixtureSha)throw Error('Fixture generator/corpus changed');
 const f=(set?Array.from(nativeFixtures()):Array.from(oldFixtures())).find(f=>f.id===c.id);
 if(!f||sha(f.rgba)!==c.rgbaSha||sha(f.latent)!==c.latentSha||f.w!==c.width||f.h!==c.height||f.fabric!==c.fabric||f.technology!==c.technology)throw Error('Frozen source mismatch '+c.id);
 if(set&&JSON.stringify(nativeTruthEntry(f as NativeFixture).geometry)!==JSON.stringify(c.geometry))throw Error('Geometry changed');
 return f;
}
async function runCase(c:Case,n:number){
 let bytes:Buffer,w:number,h:number,ext:string;
 if(c.cohort==='real'){
  const r=real.get(c.id);if(!r||r.fabric!==c.fabric||r.technology!==c.technology)throw Error('Private manifest mismatch');
  bytes=fs.readFileSync(r.file);if(sha(bytes)!==c.sha256)throw Error('Real source changed');
  const im=await loadImage(bytes);w=im.width;h=im.height;ext=path.extname(r.file).toLowerCase();if(ext==='.jpeg')ext='.jpg';
 }else{const f=fixtureFor(c);w=f.w;h=f.h;ext='.png';const canvas=createCanvas(w,h),ctx=canvas.getContext('2d'),im=ctx.createImageData(w,h);im.data.set(f.rgba);ctx.putImageData(im,0,0);bytes=canvas.toBuffer('image/png');}
 const sourceSha=sha(bytes),file='de171717-3210-1234-3210-'+String(n).padStart(12,'0')+ext,full=path.join(tmp,file);fs.writeFileSync(full,bytes);const g=group(file,w,h,c.fabric,c.technology,c.geometry),geometryKey=sha(JSON.stringify(g.plan));
 const sample='actual512',load={before:os.loadavg(),start:readSafe('/proc/loadavg')};
 const p=await renderScreenProxy(g.product,g.project,g.plan,tmp,undefined,512,{imageSmoothingEnabled:true});
 const rgbaSha=sha(p.rgba),o=opts(c.fabric,c.technology),optsSha=sha(JSON.stringify(canonical(o)));
 const expected=originalFull.rows.find((r:any)=>r.id===c.id&&r.sample===sample);
 if(!expected||expected.rgbaSha!==rgbaSha||expected.sourceSha!==sourceSha||expected.geometryKey!==geometryKey)throw Error('Shared input differs from frozen earlier run '+c.id);
 const warmups:any[]=[],runs:any[]=[];
 const call=(engine:'A'|'B',pair:number,order:number,warmup:boolean)=>{
   const clock=timer(),a=engine==='A'?analyzeA(p.rgba,p.width,p.height,o):analyzeB(p.rgba,p.width,p.height,o),time=clock();
   const r={engine,pair,order,...time,...identity(a),rssMb:Math.round(process.memoryUsage().rss/1048576),heapMb:Math.round(process.memoryUsage().heapUsed/1048576)};
   if(sha(p.rgba)!==rgbaSha||sha(JSON.stringify(canonical(o)))!==optsSha)throw Error('Shared input/options mutated');
   if(r.full!==expected.runs[0].full||r.analysisSha!==expected.runs[0].analysisSha)throw Error('Full analysis changed '+c.id+' '+engine);
   (warmup?warmups:runs).push(r);
 };
 // Four warmups per module, then six alternating paired AB/BA measurements.
 for(let i=0;i<4;i++){const order=i%2?['B','A'] as const:['A','B'] as const;for(let j=0;j<2;j++)call(order[j],i,j,true);}
 for(let i=0;i<6;i++){const order=i%2?['B','A'] as const:['A','B'] as const;for(let j=0;j<2;j++)call(order[j],i,j,false);}
 const result={id:c.id,cohort:c.cohort,sample,dimensions:[p.width,p.height],sourceDimensions:[w,h],sourceSha,geometryKey,rgbaSha,optionsSha:optsSha,
   sourceUnchanged:sha(fs.readFileSync(full))===sourceSha,rgbaUnchanged:sha(p.rgba)===rgbaSha,load:{...load,after:os.loadavg(),end:readSafe('/proc/loadavg')},warmups,runs};
 rows.push(result);console.log(JSON.stringify({id:c.id,dimensions:result.dimensions,hashes:[...new Set(runs.map(r=>r.analysisSha))],warmups:warmups.length,runs:runs.map(r=>({engine:r.engine,pair:r.pair,order:r.order,wallMs:r.wallMs,cpuMs:r.cpuMs,cpuUserMs:r.cpuUserMs,cpuSystemMs:r.cpuSystemMs})),load:result.load}));

 fs.unlinkSync(full);
}
try{
 let i=0;for(const c of manifest.cases){const n=i++;if(!caseFilter.size||caseFilter.has(c.id))await runCase(c,n);}
 fs.writeFileSync(arg.get('--out')!,JSON.stringify({manifestSha:sha(manifestBytes),selectedCases:[...caseFilter],selectedSamples:[...sampleFilter],engineManifestSha,engineManifest,expectedCandidate,startEnvironment,endEnvironment:environment(),rows},null,2),{flag:'wx'});
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
