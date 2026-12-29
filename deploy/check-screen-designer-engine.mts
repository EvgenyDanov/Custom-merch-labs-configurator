/** Frozen independent benchmark for the EXISTING V2 quote engine.
 * Synthetic source roles are authored, not measured physical film results.
 * Real references are diagnostic counts/roles from local manifest only.
 * Runs real group renderer and worker without touching DB, uploads or price.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Worker} from 'node:worker_threads';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {fixtures as originalFixtures,truthEntry,sha,hex,type Fixture,type RGB} from './check-screen-designer-engine-fixtures.mts';
import {analyzeScreenRgbaV2,diagnoseScreenRgbaV2} from '../shared/screenAnalysisV2';
import {buildScreenTonalRoleDiagnostic} from '../shared/screenTonalRoleCurves';
import {screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysis,type ScreenInkSample,type ScreenAnalysisOptions} from '../shared/screenAnalysis';
import {renderScreenProxy} from '../server/lib/export';
import {createV4RegisteredPrimary} from '../shared/screenV4HighRes';
import {DEFAULT_PRICING} from '../server/lib/defaultPricing';
import {SCREEN_NAME,defaultScreenSettings} from '../shared/screenSettings';
import {planScreenGroups} from '../shared/screenPricing';
import {MAX_PRINT_UPLOAD_BYTES,MAX_PRINT_UPLOAD_PIXELS} from '../shared/printUpload';
import type {Geometry,NativeFixture} from './check-screen-literal-native-holdout.mts';
import {layerExtent} from '../shared/prints';
import type {Layer,Product,Project} from '../shared/types';
import type {ScreenGroupPlan} from '../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../server/lib/screenQuote';
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
const manifestFile=arg.get('--manifest'),out=arg.get('--out'),realFile=arg.get('--real'),subset=arg.get('--cases')?.split(',')??[];
const selectedSamples=new Set(arg.get('--samples')?.split(',')??[]),want=(sample:string)=>!selectedSamples.size||selectedSamples.has(sample);
const tonalQuality=arg.get('--fixture-set')==='tonal-quality',literalNative=arg.get('--fixture-set')==='literal-native';
if(arg.has('--fixture-set')&&!tonalQuality&&!literalNative)throw Error('Unknown fixed fixture set');
const literalModule=literalNative?await import('./check-screen-literal-native-holdout.mts'):undefined;
const fixtures:()=>Generator<Fixture>=literalModule?.fixtures??(tonalQuality?(await import('./check-screen-tonal-quality-holdout.mts')).fixtures:originalFixtures);
const fixtureFile=literalNative?'./check-screen-literal-native-holdout.mts':tonalQuality?'./check-screen-tonal-quality-holdout.mts':'./check-screen-designer-engine-fixtures.mts';
const fixtureSha256=sha(fs.readFileSync(new URL(fixtureFile,import.meta.url))),entries=Array.from(fixtures(),f=>literalModule?literalModule.nativeTruthEntry(f as NativeFixture):truthEntry(f)),frozen={version:1,fixtureSha256,corpusSha256:sha(JSON.stringify(entries)),entries};
if(!manifestFile||!out)throw Error('Use --manifest=frozen.json --out=result.json [--real=private-manifest.json] [--caps] [--real-only] [--cases=id,...]');
if(JSON.stringify(JSON.parse(fs.readFileSync(manifestFile,'utf8')))!==JSON.stringify(frozen))throw Error('Frozen data changed');
const engineFiles=['../shared/screenAnalysis.ts','../shared/screenAnalysisV2.ts','../shared/screenV2Regions.ts','../shared/screenV2Reconstruction.ts','../shared/screenV2Reduction.ts','../shared/screenV2Suitability.ts','../shared/screenTonalContext.ts','../shared/screenPhotoSuitability.ts','../server/lib/screenWorker.ts','../server/lib/screenProxyInference.ts'];
const engineManifest=engineFiles.map(p=>({file:p,sha:sha(fs.readFileSync(new URL(p,import.meta.url)))})),engineManifestSha=sha(JSON.stringify(engineManifest));
const optionalEngineFiles=['../shared/screenEvidence.ts','../shared/screenTonalQuality.ts','../shared/screenTonalRoleCurves.ts','../server/lib/screenV4NativeGroup.ts','../server/lib/screenV5StraightGroup.ts','../shared/screenV4AlphaFamily.ts','../shared/screenV4AlphaComposite.ts'];
const supplementalEngineManifest=optionalEngineFiles.filter(p=>fs.existsSync(new URL(p,import.meta.url))).map(p=>({file:p,sha:sha(fs.readFileSync(new URL(p,import.meta.url)))}));
const book:ScreenInkSample[]=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255])book.push({name:'Diagnostic RGB '+hex([r,g,b]),hex:hex([r,g,b])});
type Pix={rgba:Uint8ClampedArray;width:number;height:number};
type Real={id:string;file:string;sourceMode:string;fabric:string;technology:Fixture['technology'];expectedForms:number;referenceLabels:string[];expectedBase:boolean;expectedWhiteArtwork?:boolean;expectProcess?:boolean};
const rows:any[]=[];
const gray=(c:RGB)=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4;
const parse=(s:string):RGB=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
function sourceMatch(truth:readonly RGB[],palette:readonly string[],threshold=8){const own=palette.map(()=>-1),dist=truth.map(t=>palette.map((p,j)=>({j,e:screenDeltaE2000(screenRgbToLab(t),screenRgbToLab(parse(p)))})).filter(a=>a.e<=threshold).sort((a,b)=>a.e-b.e));function assign(i:number,seen:Set<number>):boolean{for(const {j} of dist[i]){if(seen.has(j))continue;seen.add(j);if(own[j]<0||assign(own[j],seen)){own[j]=i;return true;}}return false;}for(let i=0;i<truth.length;i++)assign(i,new Set());return {matched:own.filter(x=>x>=0).length,total:truth.length,missing:truth.filter((_,i)=>!own.includes(i)).map(hex)};}
function sourceCount(f:Fixture){if(f.expect==='empty')return 0;if(f.expect==='review')return null;return f.truth.length+Number(f.base&&!f.truth.some(t=>gray(t.rgb)));}
function summary(a:ScreenAnalysis|null){
 if(!a)return {status:'worker-null',count:null,confirmed:false,inks:[],colors:[],codes:[],physicalCountConfirmed:false};
 // Pricing, the UI and TZ already treat a photo code as a suitability
 // veto even when a legacy result omits the optional raw boolean flag.
 // Keep raw diagnostics visible, but measure physical certainty by the
 // same effective contract; reference rows are not confirmed forms.
 const rawFormCountsUnconfirmed=a.formCountsUnconfirmed===true,unconfirmed=rawFormCountsUnconfirmed||a.reviewCodes?.includes('photo')===true;
 const confirmed=!unconfirmed&&a.inks.length>0;
 return {status:a.status,count:a.inks.length,confirmed,inks:a.inks.map(x=>({role:x.role,sourceHex:x.sourceHex,tonalRole:x.tonalRole,whiteArtwork:x.whiteArtwork?.sourceHex,coverage:x.coverage})),colors:screenSourceInks(a.inks).map(x=>x.sourceHex).sort(),codes:a.reviewCodes??[],unconfirmed,rawFormCountsUnconfirmed,continuousToneUnconfirmed:!!a.continuousToneUnconfirmed,mode:a.mode,evidence:a.evidence,physicalCountConfirmed:confirmed};
}
function assess(f:Fixture,a:ScreenAnalysis|null,cap:number){
 const s=summary(a),n=sourceCount(f),base=a?.inks.filter(i=>i.role==='underbase')??[],white=f.truth.some(t=>gray(t.rgb)),source=sourceMatch(f.truth.map(t=>t.rgb),s.colors),roles=f.base?base.length===1&&!!base[0].whiteArtwork===white:base.length===0;
 const ordinary=f.expect==='ordinary',countCorrect=ordinary&&s.count===n,modelCorrect=countCorrect&&roles&&source.total===source.matched&&s.colors.length===source.total&&s.confirmed;
 const autoCorrect=modelCorrect&&n!==null&&n<=cap&&s.status==='ok',overCapCorrect=modelCorrect&&n!==null&&n>cap&&s.status==='manual'&&s.codes.includes('form-limit');
 // Manual but numeric incorrect physical forms are unsafe separately.
 const indeterminate=tonalQuality&&(f.category==='ambiguous-mono-light'||f.category==='known-monochrome-render')||literalNative&&!!(f as NativeFixture).indeterminate;
 const unsafeAuto=!indeterminate&&(ordinary?s.status==='ok'&&!autoCorrect:f.expect==='review'?s.status==='ok':s.status==='ok');
 const unsafeConfirmed=!indeterminate&&(ordinary?s.confirmed&&!modelCorrect:f.expect==='review'&&f.id!=='opaque-cloth-match'?s.confirmed:false);
 const reviewSafe=f.expect==='review'&&!indeterminate&&s.status==='manual'&&!unsafeAuto&&!unsafeConfirmed,emptyCorrect=f.expect==='empty'&&s.status==='empty';
 return {...s,expectedForms:n,expected:f.expect,countCorrect,source,roles,modelCorrect,autoCorrect,overCapCorrect,unsafeAuto,unsafeConfirmed,reviewSafe,emptyCorrect,policyIndeterminate:indeterminate};
}
function assessReal(f:Real,a:ScreenAnalysis|null,cap:number){const s=summary(a),bases=a?.inks.filter(i=>i.role==='underbase')??[],baseCorrect=bases.length===Number(f.expectedBase),whiteArtworkCorrect=f.expectedWhiteArtwork==null?null:!!bases[0]?.whiteArtwork===f.expectedWhiteArtwork;
 const topWhite=s.inks.some(x=>x.role==='ink'&&gray(parse(x.sourceHex)));
 const countCorrect=s.confirmed&&s.count===f.expectedForms,roleShapeCorrect=baseCorrect&&(whiteArtworkCorrect!==false);
 return {...s,sourceMode:f.sourceMode,referenceCount:f.expectedForms,referenceLabels:f.referenceLabels,referenceStatus:'approximate-designer-count-role-not-registered',countCorrect,roleShapeCorrect,baseCorrect,whiteArtworkCorrect,topWhite,processReference:!!f.expectProcess,correctAuto:countCorrect&&roleShapeCorrect&&s.status==='ok'&&f.expectedForms<=cap&&!f.expectProcess,wrongConfirmed:s.confirmed&&(!countCorrect||!roleShapeCorrect),wrongAuto:s.status==='ok'&&(!countCorrect||!roleShapeCorrect||!!f.expectProcess)};
}
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-designer-engine-'));
let worker:Worker|undefined;
async function runWorker(input:ScreenJob):Promise<ScreenJobResult|null>{
 worker??=new Worker(new URL('../server/lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});
 const w=worker;
 return new Promise(resolve=>{let done=false;const finish=(r:ScreenJobResult|null,broken=false)=>{if(done)return;done=true;clearTimeout(t);w.off('message',on);w.off('error',err);w.off('exit',err);if(broken){worker=undefined;void w.terminate();}resolve(r);},on=(r:ScreenJobResult|null)=>finish(r,!r),err=()=>finish(null,true),t=setTimeout(err,6000);w.once('message',on);w.once('error',err);w.once('exit',err);w.postMessage(input);});
}
function group(file:string,w:number,h:number,fabric:string,technology:Fixture['technology'],geometry?:Geometry){
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,centerlineX:200,necklineY:0,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Designer engine check',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Cloth',hex:fabric,dark:fabric!=='#ffffff'}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const scale=(geometry?.maxSideMm??300)/Math.max(w,h),l:Layer={id:'img',pieceId:'front',type:'image',file,cx:geometry?.cx??200,cy:geometry?.cy??200,width:scale*w,height:scale*h,rotation:geometry?.rotation??0,visible:true,srcWidthPx:w,srcHeightPx:h};
 const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:geometry?.margin??5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А3',widthMm:l.width,heightMm:l.height,quantity:55,technology,effects:[],members:[]};
 if(geometry){product.screenPrinting={enabled:true,hoodie:false};l.application={technique:'screen',technology,effects:[]};const settings=defaultScreenSettings();settings.enabled=true;const planning=planScreenGroups(product,project,settings);if(planning.groups.length!==1)throw Error('Native fixture did not produce exactly one canonical group '+JSON.stringify(planning.problems));return {product,project,plan:planning.groups[0]};}
 return {product,project,plan};
}
const opts=(fabricHex:string,technology:Fixture['technology'],maxForms:number):ScreenAnalysisOptions=>({fabricHex,technology,maxForms,book});
function log(row:any){rows.push(row);console.log(JSON.stringify(row));}
function tonalQualityProbe(sample:string,p:Pix,o:ScreenAnalysisOptions){
 if(!arg.has('--tonal-quality')||!(sample==='actual512'||arg.has('--tonal-quality-sources')&&['source512','source-native','native-authored','registered512','source-registered512'].includes(sample)))return undefined;
 if(p.width*p.height>262144)return {status:'not-evaluated',reason:'diagnostic-pixel-budget'};
 const digest=sha(p.rgba),t=performance.now(),d=diagnoseScreenRgbaV2(p.rgba,p.width,p.height,o),q=d.tonalQuality;
 const elapsedMs=+(performance.now()-t).toFixed(2),r=summary(d.analysis);
 const recipe=(c:NonNullable<typeof q>['current'])=>c?{forms:c.formCount,reconstructionError:c.reconstructionError,unstableDotBurden:c.unstableDotBurden,unstableImportantToneBurden:c.unstableImportantToneBurden,score:c.score,fabricAreaShare:c.illustrativeFabricShare,scenarioWins:c.scenarioWins,improvingTiles:c.improvingTiles,
  inks:c.anchors.map(a=>({sourceHex:a.sourceHex,role:a.role,existing:a.existing,digitalAreaShare:a.illustrativeAreaShare,useTiles:a.illustrativeUseTiles}))}:undefined;
 // The separately reconstructed public-PSD role curves are only an
 // illustrative diagnostic. Never use their masks or densities for a quote.
 const roleCurves=arg.has('--tonal-role-curves')&&q?.status==='quality-preferred'&&o.technology==='plastisol'?buildScreenTonalRoleDiagnostic(p.rgba,p.width,p.height,{quality:q,fabricHex:o.fabricHex,controls:{recipe:o.fabricHex.toLowerCase()==='#ffffff'?'light-neutral':'dark-neutral'}}):undefined;
 return {status:q?.status??'not-evaluated',phenotype:q?.phenotype,reason:q?undefined:'not-eligible',elapsedMs,mutated:digest!==sha(p.rgba),analysis:{status:r.status,count:r.count,confirmed:r.confirmed,decision:d.decision},evidence:q?.evidence,current:recipe(q?.current),preferred:recipe(q?.preferred),scenarioCount:q?.scenarioCount,robustGain:q?.robustGain,physicalInkCountCertified:q?.physicalInkCountCertified??false,roleCurves};
}
async function groupSamples(file:string,w:number,h:number,fabric:string,technology:Fixture['technology'],geometry?:Geometry){
 const g=group(file,w,h,fabric,technology,geometry),list:[string,Pix][]=[];
 if(want('actual512'))list.push(['actual512',await renderScreenProxy(g.product,g.project,g.plan,tmp,undefined,512,{imageSmoothingEnabled:true})]);
 if(want('nearest512'))list.push(['nearest512',await renderScreenProxy(g.product,g.project,g.plan,tmp,undefined,512,{imageSmoothingEnabled:false})]);
 if(want('actual1024')||want('registered512')){const c=await renderScreenProxy(g.product,g.project,g.plan,tmp,undefined,1024,{imageSmoothingEnabled:true});
  if(want('actual1024'))list.push(['actual1024',c]);if(want('registered512')){const r=createV4RegisteredPrimary({data:c.rgba,width:c.width,height:c.height,name:'actual1024'},512);if(r)list.push(['registered512',{rgba:r.data as Uint8ClampedArray,width:r.width,height:r.height}]);}}
 return {g,list};
}
async function synthetic(f:Fixture,n:number){
 const native=literalNative?f as NativeFixture:undefined,jpeg=native?.encoding==='jpeg';
 const file='bb171717-3210-1234-3210-'+String(n).padStart(12,'0')+(jpeg?'.jpg':'.png'),canvas=createCanvas(f.w,f.h),ctx=canvas.getContext('2d'),im=ctx.createImageData(f.w,f.h);im.data.set(f.rgba);ctx.putImageData(im,0,0);
 const bytes=jpeg?canvas.toBuffer('image/jpeg',90):canvas.toBuffer('image/png'),before=sha(bytes);fs.writeFileSync(path.join(tmp,file),bytes);
 const {g,list}=await groupSamples(file,f.w,f.h,f.fabric,f.technology,native?.geometry);
 // Native raw input is not the final physical clipping or lossy JPEG.
 if(want('native-authored')&&!native)list.push(['native-authored',{rgba:f.rgba,width:f.w,height:f.h}]);
 for(const [sample,p] of list){const caps=sample==='actual512'&&arg.has('--caps')?[2,6,12]:[6],checks=[];for(const cap of caps){const t=performance.now(),digest=sha(p.rgba),r=analyzeScreenRgbaV2(p.rgba,p.width,p.height,opts(f.fabric,f.technology,cap));checks.push({cap,ms:+(performance.now()-t).toFixed(2),mutated:digest!==sha(p.rgba),...assess(f,r,cap)});}
  const signatures=checks.map(c=>JSON.stringify([c.count,c.confirmed,c.colors,c.inks.map(i=>[i.role,i.whiteArtwork??null]),c.unconfirmed]));log({cohort:'synthetic',id:f.id,category:f.category,sample,...(native?{geometry:native.geometry,encoding:native.encoding,sourceIdentity:native.sourceIdentity,sourceSha:before,plannedBounds:{x0:g.plan.x0,y0:g.plan.y0,x1:g.plan.x1,y1:g.plan.y1}}:{}),dimensions:[p.width,p.height],checks,tonalQualityProbe:tonalQualityProbe(sample,p,opts(f.fabric,f.technology,6)),capInvariant:checks.length===3?new Set(signatures).size===1:null,sourceUnchanged:before===sha(fs.readFileSync(path.join(tmp,file)))});
 }
 if(want('worker')){const caps=arg.has('--worker-caps')?[2,6,12]:[6],checks=[];for(const cap of caps){const t=performance.now(),r=await runWorker({dataDir:tmp,uploadsDir:tmp,fontManifest:null,...g,geometryKey:sha(JSON.stringify(g.plan)),options:opts(f.fabric,f.technology,cap)});checks.push({cap,ms:+(performance.now()-t).toFixed(2),visible:r?.visible??null,...assess(f,r?.analysis??null,cap)});}
 const signatures=checks.map(c=>JSON.stringify([c.count,c.confirmed,c.colors,c.inks.map(i=>[i.role,i.whiteArtwork??null]),c.unconfirmed]));log({cohort:'synthetic',id:f.id,category:f.category,sample:'worker',...(native?{geometry:native.geometry,encoding:native.encoding,sourceIdentity:native.sourceIdentity,sourceSha:before,plannedBounds:{x0:g.plan.x0,y0:g.plan.y0,x1:g.plan.x1,y1:g.plan.y1}}:{}),checks,capInvariant:checks.length===3?new Set(signatures).size===1:null,sourceUnchanged:before===sha(fs.readFileSync(path.join(tmp,file)))});}
 fs.unlinkSync(path.join(tmp,file));
}
async function real(f:Real,n:number){
 const ext=path.extname(f.file).toLowerCase();if(!['.png','.jpg','.jpeg','.webp'].includes(ext))throw Error('Unsupported private source type');
 const raw=fs.readFileSync(f.file);if(raw.length>MAX_PRINT_UPLOAD_BYTES)throw Error('Private source exceeds actual upload limit; supply bounded labeled proxy');
 const before=sha(raw),image=await loadImage(raw),w=image.width,h=image.height;if(w*h>MAX_PRINT_UPLOAD_PIXELS)throw Error('Private source exceeds renderer bound');
 const file='cc171717-3210-1234-3210-'+String(n).padStart(12,'0')+(ext==='.jpeg'?'.jpg':ext);fs.writeFileSync(path.join(tmp,file),raw);
 const {g,list}=await groupSamples(file,w,h,f.fabric,f.technology);
 // Source-normalized native sampling is additional diagnostic, not equivalent
 // to the physical group. Keep bbox metadata independent of REF alignment.
 for(const [name,side] of [['source512',512],['source1024',1024]] as const){if(!want(name)&&!(name==='source1024'&&want('source-registered512')))continue;const k=side/Math.max(w,h),pw=Math.max(1,Math.round(w*k)),ph=Math.max(1,Math.round(h*k)),c=createCanvas(pw,ph),ctx=c.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.drawImage(image,0,0,pw,ph);list.push([name,{rgba:ctx.getImageData(0,0,pw,ph).data,width:pw,height:ph}]);}
 const s1024=list.find(x=>x[0]==='source1024')?.[1];if(s1024&&want('source-registered512')){const r=createV4RegisteredPrimary({data:s1024.rgba,width:s1024.width,height:s1024.height,name:'source1024'},512);if(r)list.push(['source-registered512',{rgba:r.data as Uint8ClampedArray,width:r.width,height:r.height}]);}
 if(!want('source1024')){const i=list.findIndex(x=>x[0]==='source1024');if(i>=0)list.splice(i,1);}
 if(w*h<=1_048_576&&want('source-native')){const c=createCanvas(w,h),ctx=c.getContext('2d');ctx.drawImage(image,0,0);list.push(['source-native',{rgba:ctx.getImageData(0,0,w,h).data,width:w,height:h}]);}
 for(const [sample,p] of list){const caps=sample==='actual512'&&arg.has('--caps')?[2,6,12]:[6],checks=[];for(const cap of caps){const t=performance.now(),digest=sha(p.rgba),r=analyzeScreenRgbaV2(p.rgba,p.width,p.height,opts(f.fabric,f.technology,cap));checks.push({cap,ms:+(performance.now()-t).toFixed(2),mutated:digest!==sha(p.rgba),...assessReal(f,r,cap)});}
  const signatures=checks.map(c=>JSON.stringify([c.count,c.confirmed,c.colors,c.inks.map(i=>[i.role,i.whiteArtwork??null]),c.unconfirmed]));log({cohort:'real',id:f.id,sample,dimensions:[p.width,p.height],checks,tonalQualityProbe:tonalQualityProbe(sample,p,opts(f.fabric,f.technology,6)),capInvariant:checks.length===3?new Set(signatures).size===1:null,sourceUnchanged:before===sha(fs.readFileSync(path.join(tmp,file)))});
 }
 if(want('worker')){const caps=arg.has('--worker-caps')?[2,6,12]:[6],checks=[];for(const cap of caps){const t=performance.now(),r=await runWorker({dataDir:tmp,uploadsDir:tmp,fontManifest:null,...g,geometryKey:sha(JSON.stringify(g.plan)),options:opts(f.fabric,f.technology,cap)});checks.push({cap,ms:+(performance.now()-t).toFixed(2),visible:r?.visible??null,...assessReal(f,r?.analysis??null,cap)});}
 log({cohort:'real',id:f.id,sample:'worker',checks,sourceUnchanged:before===sha(fs.readFileSync(path.join(tmp,file)))});}
 fs.unlinkSync(path.join(tmp,file));
}
function metrics(rows:any[]){const result:Record<string,any>={};for(const cohort of ['synthetic','real'])for(const sample of new Set(rows.filter(r=>r.cohort===cohort).map(r=>r.sample))){const rr=rows.filter(r=>r.cohort===cohort&&r.sample===sample),c=rr.flatMap(r=>r.checks.filter((c:any)=>c.cap===6)),times=c.map((c:any)=>c.ms).sort((a:number,b:number)=>a-b),k=cohort+':'+sample,count=(key:string)=>c.filter((q:any)=>q[key]).length;result[k]={n:c.length,ordinary:c.filter((x:any)=>x.expected==='ordinary').length,review:c.filter((x:any)=>x.expected==='review').length,countCorrect:count('countCorrect'),modelCorrect:count('modelCorrect'),autoCorrect:count('autoCorrect')+count('correctAuto'),overCapCorrect:count('overCapCorrect'),unsafeAuto:count('unsafeAuto')+count('wrongAuto'),unsafeConfirmed:count('unsafeConfirmed')+count('wrongConfirmed'),reviewSafe:count('reviewSafe'),emptyCorrect:count('emptyCorrect'),workerNull:c.filter((x:any)=>x.status==='worker-null').length,mutated:count('mutated'),sourceChanged:rr.filter(r=>!r.sourceUnchanged).length,capInvariant:rr.filter(r=>r.capInvariant===true).length,capChecked:rr.filter(r=>r.capInvariant!=null).length,p50:times[Math.floor(times.length*.5)],p95:times[Math.floor(times.length*.95)]};}return result;}
try{
 let i=0;if(!arg.has('--real-only'))for(const f of fixtures())if(!subset.length||subset.includes(f.id))await synthetic(f,i++);
 if(realFile){const jobs=JSON.parse(fs.readFileSync(realFile,'utf8')) as Real[];if(!Array.isArray(jobs)||jobs.length>100)throw Error('invalid private manifest');for(const j of jobs)if(!subset.length||subset.includes(j.id)){try{await real(j,i++);}catch(e){log({cohort:'real',id:j.id,skipped:true,reason:e instanceof Error?e.message:'failed'});}}}
 const m=metrics(rows.filter(r=>r.checks));fs.writeFileSync(out,JSON.stringify({engineManifestSha,engineManifest,supplementalEngineManifest,fixtureSha256,corpusSha256:frozen.corpusSha256,metrics:m,rows},null,2),{flag:'wx'});console.log(JSON.stringify({engineManifestSha,metrics:m}));
}finally{await worker?.terminate();fs.rmSync(tmp,{recursive:true,force:true});}
