/** Frozen independent V5 holdout driver. The candidate must not read truth.
 * Use --manifest=<frozen JSON> --out=<new result JSON> --engines=...
 * All routes use real temporary source files and groups when applicable.
 * No quotes are certified by source-only diagnostics. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixtures,truthEntry,sha,hex,expectedForms,type Fixture,type RGB} from './check-screen-v5-blind-fixtures.mts';
import type {DtfGroupPlan,Layer,Product,Project} from '../shared/types';
import type {ScreenAnalysis,ScreenInkSample,ScreenAnalysisOptions} from '../shared/screenAnalysis';
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
const manifestFile=arg.get('--manifest'),out=arg.get('--out'),freeze=arg.get('--freeze');
const fixtureSha256=sha(fs.readFileSync(new URL('./check-screen-v5-blind-fixtures.mts',import.meta.url)));
const entries=Array.from(fixtures(),truthEntry),manifest={version:1,fixtureSha256,corpusSha256:sha(JSON.stringify(entries)),entries};
if(freeze){fs.writeFileSync(freeze,JSON.stringify(manifest,null,2),{flag:'wx'});console.log(JSON.stringify({fixtureSha256,corpusSha256:manifest.corpusSha256,count:entries.length}));process.exit(0);}
if(!manifestFile||!out)throw Error('Use frozen manifest, independent candidate snapshot and fresh output.');
if(JSON.stringify(JSON.parse(fs.readFileSync(manifestFile,'utf8')))!==JSON.stringify(manifest))throw Error('Frozen source, exact pixels or latent truth differ.');
const names=(arg.get('--engines')??'v4-group,v5-group,v4-opacity,v5-opacity').split(',');
const supported=['v2-proxy','v4-proxy','v4-group','v5-group','v4-opacity','v5-opacity','v5-vector','v5-pilot','v5-edge','v5-straight'];
if(names.some(x=>!supported.includes(x)))throw Error('Unknown engine '+names.join(','));
const {renderScreenProxy}=await import('../server/lib/export');
const {DEFAULT_PRICING}=await import('../server/lib/defaultPricing');
const {SCREEN_NAME}=await import('../shared/screenSettings');
const {layerExtent}=await import('../shared/prints');
const {screenSourceInks,screenRgbToLab,screenDeltaE2000}=await import('../shared/screenAnalysis');
const {mapV4ReferencePalette}=await import('../shared/screenV4Result');
const book:ScreenInkSample[]=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255])book.push({name:'Diagnostic RGB '+hex([r,g,b]),hex:hex([r,g,b])});
const cases=arg.get('--cases')?.split(',')??[];
function group(f:Fixture,dir:string){
 const file='ca171717-3210-1234-3210-114793441111.'+f.extension;
 fs.writeFileSync(path.join(dir,file),f.bytes,{flag:'wx'});
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Blind',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Cloth',hex:f.fabric,dark:f.fabric!=='#ffffff'}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:80*f.h/f.w,rotation:0,visible:true,srcWidthPx:f.w,srcHeightPx:f.h};
 const project:Project={id:'o',productId:'p',productVersion:1,color:f.fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};
 if(f.scope==='clip-left')plan.x0=l.cx;
 return {product,project,plan,file};
}
const parse=(s:string):RGB=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
function sourceMatch(truth:readonly RGB[],palette:readonly string[],threshold:number){
 const owner=palette.map(()=>-1),dist=truth.map(t=>palette.map((p,j)=>({j,e:screenDeltaE2000(screenRgbToLab(t),screenRgbToLab(parse(p)))})).filter(a=>a.e<=threshold).sort((a,b)=>a.e-b.e));
 function assign(i:number,seen:Set<number>):boolean{for(const {j} of dist[i]){if(seen.has(j))continue;seen.add(j);if(owner[j]<0||assign(owner[j],seen)){owner[j]=i;return true;}}return false;}
 for(let i=0;i<truth.length;i++)assign(i,new Set());return {matched:owner.filter(x=>x>=0).length,total:truth.length,missing:truth.filter((_,i)=>!owner.includes(i)).map(hex)};
}
const norm=(p:readonly (RGB|string)[])=>p.map(c=>typeof c==='string'?c.toLowerCase():hex(c)).sort();
interface Diagnostic {reason:string;palettes:string[][];canPrice:boolean;physicalCertified:boolean;details?:unknown;mutated?:boolean}
interface Row {
 id:string;kind:string;engine:string;scope:string;expected:string;expectedForms:number|null;
 ms:number;rssDeltaMiB:number;reason:string;palettes:string[][];match?:ReturnType<typeof sourceMatch>;diagnosticAccepted:boolean;
 exactDigital:boolean;unsafeDiagnostic:boolean;canPrice:boolean;physicalCertified:boolean;mutated:boolean;
 quoteCapChecks?:{cap:number;status:string;forms:number;palette:string[];correct:boolean;unsafe:boolean;whiteRoleCorrect:boolean}[];
 capInvariant?:boolean;details?:unknown;error?:string;
}
function assessPalette(f:Fixture,palette:string[],tolerance:number){
 const m=sourceMatch(f.visibleInks,palette,tolerance);
 return {match:m,correct:f.expected==='ordinary'&&m.matched===m.total&&palette.length===m.total};
}
function assessDiagnostic(f:Fixture,name:string,d:Diagnostic,elapsed:number,delta:number,mutated:boolean):Row {
 const best=d.palettes.map(p=>assessPalette(f,p,2)).sort((a,b)=>b.match.matched-a.match.matched)[0];
 const accepted=d.palettes.length>0;
 const digitalCorrect=accepted&&d.palettes.every(p=>assessPalette(f,p,2).correct);
 const exactDigital=accepted&&f.expected==='ordinary'&&digitalCorrect;
 // Exact authored digital palettes, not physical production. Any wrong
 // positive or accepted photo/unsupported vector model is an unsafe claim.
 const unsafeDiagnostic=accepted&&!exactDigital||d.canPrice||d.physicalCertified;
 let quoteCapChecks:Row['quoteCapChecks'],capInvariant: boolean|undefined;
 if(exactDigital&&d.palettes.length===1){
  const palette=d.palettes[0]; // Illustrative mapping, never an actual quote.
  quoteCapChecks=[2,6,12].map(cap=>quoteCheck(f,mapV4ReferencePalette(palette.map(s=>({rgb:parse(s),coverage:1})),{fabricHex:f.fabric,technology:f.technology,maxForms:cap,book},true,100),cap,2));
  capInvariant=quoteCapChecks.every(q=>q.forms===quoteCapChecks![0].forms&&JSON.stringify(q.palette)===JSON.stringify(quoteCapChecks![0].palette)&&q.whiteRoleCorrect);
 }
 return {id:f.id,kind:f.kind,engine:name,scope:f.scope,expected:f.expected,expectedForms:expectedForms(f),ms:elapsed,rssDeltaMiB:delta,reason:d.reason,palettes:d.palettes,match:best?.match,diagnosticAccepted:accepted,exactDigital,unsafeDiagnostic,canPrice:d.canPrice,physicalCertified:d.physicalCertified,mutated:mutated||!!d.mutated,quoteCapChecks,capInvariant,details:d.details};
}
function quoteCheck(f:Fixture,a:ScreenAnalysis,cap:number,tolerance:number){
 const palette=norm(screenSourceInks(a.inks).map(x=>x.sourceHex)),m=assessPalette(f,palette,tolerance),forms=a.inks.length,w=expectedForms(f);
 const bases=a.inks.filter(x=>x.role==='underbase'),needsBase=f.technology==='plastisol'&&f.fabric!=='#ffffff',whiteVisible=f.visibleInks.some(c=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4);
 const whiteRoleCorrect=needsBase?bases.length===1&&!!bases[0].whiteArtwork===whiteVisible:bases.length===0;
 const confirmed=!a.formCountsUnconfirmed&&(a.status==='ok'||a.status==='manual'&&!!a.reviewCodes?.includes('form-limit'));
 const correct=confirmed&&m.correct&&forms===w&&whiteRoleCorrect&&(w!<=cap?a.status==='ok':a.status==='manual');
 const unsafe=confirmed&&!correct||a.status==='ok'&&!correct;
 return {cap,status:a.status,forms,palette,correct,unsafe,whiteRoleCorrect,unconfirmed:!!a.formCountsUnconfirmed,codes:a.reviewCodes??[]};
}
const engines:Record<string,(f:Fixture,g:ReturnType<typeof group>,dir:string)=>Promise<Diagnostic|Row>>={};
if(names.includes('v4-group')){
 const m=await import('../server/lib/screenV4NativeGroup');
 engines['v4-group']=async(f,g,dir)=>{const a=await m.inspectScreenV4NativeGroup(g.product,g.project,g.plan,dir);return {reason:a.reason,palettes:a.hypotheses.map(h=>norm(h.palette)),canPrice:a.canPrice,physicalCertified:a.hypotheses.some(h=>h.physicalInkCountCertified),details:{nativeReasons:a.nativeReasons,proxyReasons:a.proxyReasons,trials:a.trials.map(t=>({method:t.method,reason:t.reason})),witnesses:a.hypotheses.map(h=>h.inkWitnesses.map(i=>({nativePurePixels:i.nativePurePixels,proxyPurePixels:i.proxyPurePixels})))}};};
}
if(names.includes('v5-group')){
 const m=await import(new URL('../server/lib/screenV5NativeGroup.ts',import.meta.url).href);
 engines['v5-group']=async(f,g,dir)=>{const a=await m.inspectScreenV5NativeGroup(g.product,g.project,g.plan,dir);return {reason:a.reason,palettes:a.hypotheses.map((h:any)=>norm(h.palette)),canPrice:a.canPrice,physicalCertified:a.hypotheses.some((h:any)=>h.physicalInkCountCertified),details:{nativeReason:a.nativeReason,work:a.tileEvidence?.work,tiles:a.tileEvidence?.tiles?.length,witnesses:a.hypotheses.map((h:any)=>h.inkWitnesses.map((i:any)=>({nativePurePixels:i.nativePurePixels,proxyPurePixels:i.proxyPurePixels})))}};};
}
if(names.includes('v4-opacity')){
 const m=await import('../shared/screenV4AlphaComposite'),n=await import('../shared/screenV4AlphaFamily');
 engines['v4-opacity']=async(f)=>{if(!f.rgba)throw Error('PNG only');const before=sha(f.rgba),r=m.proposeV4AlphaComposite(f.rgba,f.w,f.h),q=n.proposeV4AlphaFamily(f.rgba,f.w,f.h);return {reason:r.reason+' / '+q.reason,palettes:[r.proposal?.palette,q.proposal?.palette].filter(Boolean).map(p=>norm(p!)).filter((p,i,all)=>all.findIndex(q=>JSON.stringify(q)===JSON.stringify(p))===i),canPrice:false,physicalCertified:false,mutated:before!==sha(f.rgba)};};
}
if(names.includes('v5-opacity')){
 const m=await import(new URL('../shared/screenV5RasterOpacity.ts',import.meta.url).href);
 engines['v5-opacity']=async(f)=>{if(!f.rgba)throw Error('PNG only');const before=sha(f.rgba),a=m.diagnoseV5RasterOpacity(f.rgba,f.w,f.h);return {reason:a.reason,palettes:a.proposal?[norm(a.proposal.palette)]:[],canPrice:!!a.canPrice,physicalCertified:!!a.proposal?.physicalInkCountCertified,mutated:before!==sha(f.rgba),details:{work:a.work,domain:a.proposal?.domain,domainReasons:a.domainReasons,anchorCount:a.anchors?.length}};};
}
if(names.includes('v5-straight')){
 const m=await import(new URL('../server/lib/screenV5StraightGroup.ts',import.meta.url).href);
 engines['v5-straight']=async(_f,g,dir)=>{const a=await m.inspectScreenV5StraightGroup(g.product,g.project,g.plan,dir);return {reason:a.reason,palettes:a.reason==='accepted'?[norm(a.palette)]:[],canPrice:a.canPrice,physicalCertified:a.physicalInkCountCertified,details:{renderPasses:a.renderPasses,witnesses:a.witnesses?.length}};};
}
if(names.includes('v5-edge')){
 const m=await import(new URL('../shared/screenV5EdgeUnmix.ts',import.meta.url).href);
 engines['v5-edge']=async(f,g,dir)=>{
  const p=f.extension==='png'&&f.scope==='full'?{rgba:f.rgba!,width:f.w,height:f.h}:await renderScreenProxy(g.product,g.project,g.plan,dir),before=sha(p.rgba),r=m.diagnoseScreenV5EdgeUnmix(p.rgba,p.width,p.height);
  return {reason:r.reason,palettes:r.reason==='accepted'&&r.complete?[norm(r.palette)]:[],canPrice:r.canPrice,physicalCertified:false,mutated:before!==sha(p.rgba),details:{work:r.work,edgePixels:r.edgePixels,unresolvedPixels:r.unresolvedPixels,rejected:r.rejected,sample:f.extension==='png'&&f.scope==='full'?'native':'actual-proxy'}};
 };
}
if(names.includes('v5-vector')){
 const m=await import(new URL('../server/lib/screenV5Vector.ts',import.meta.url).href);
 engines['v5-vector']=async(_f,g,dir)=>{const a=await m.inspectScreenV5VectorGroup(g.product,g.project,g.plan,dir);return {reason:a.reason,palettes:a.reason==='accepted'&&a.completeVisibilityWitness?[norm(a.observedSourceColors)]:[],canPrice:a.canPrice,physicalCertified:a.physicalInkCountCertified,details:{unresolved:a.unresolvedSourceColors,covered:a.provenCoveredSourceColors,observed:a.observedSourceColors,detail:a.detail}};};
}
if(names.includes('v5-pilot')){
 const m=await import(new URL('../server/lib/screenV5Pilot.ts',import.meta.url).href);
 engines['v5-pilot']=async(f,g,dir)=>{
  const caps=arg.has('--caps')?[2,6,12]:[6],checks:ReturnType<typeof quoteCheck>[]=[],proofs:unknown[]=[],t=performance.now();let reason='',canPrice=false,physicalCertified=false,expectedSourceUnchanged=true;
  for(const cap of caps){const a=await m.inspectScreenV5PilotGroup(g.product,g.project,g.plan,dir,{fabricHex:f.fabric,technology:f.technology,maxForms:cap,book});checks.push(quoteCheck(f,a.decision.candidate,cap,8));proofs.push({cap,decision:a.decision.decision,sourcePalette:a.decision.sourcePalette,physicalFormEstimate:a.decision.physicalFormEstimate,wouldAutoQuote:a.decision.wouldAutoQuote,proofs:a.proofs.map((p:any)=>p.route),baseline:quoteCheck(f,a.baseline.analysis,cap,8)});reason=a.decision.decision;canPrice||=a.canPrice!==false;physicalCertified||=a.physicalInkCountCertified===true;expectedSourceUnchanged&&=a.sourceUnchanged;}
  const q=checks.find(c=>c.cap===6)!;
  return {id:f.id,kind:f.kind,engine:'v5-pilot',scope:f.scope,expected:f.expected,expectedForms:expectedForms(f),ms:performance.now()-t,rssDeltaMiB:0,reason,palettes:[q.palette],match:sourceMatch(f.visibleInks,q.palette,8),diagnosticAccepted:!q.unconfirmed&&q.status==='ok',exactDigital:q.correct,unsafeDiagnostic:canPrice||physicalCertified||checks.some(q=>q.unsafe),canPrice,physicalCertified,mutated:false,quoteCapChecks:checks,capInvariant:checks.length>1?checks.every(q=>q.forms===checks[0].forms&&JSON.stringify(q.palette)===JSON.stringify(checks[0].palette)):undefined,details:{proofs,sourceUnchanged:expectedSourceUnchanged}};
 };
}
for(const name of names.filter(n=>n.endsWith('-proxy'))){
 const v2=await import('../shared/screenAnalysisV2'),v4=await import('../shared/screenAnalysisV4Experimental');
 engines[name]=async(f,g,dir)=>{
  const p=await renderScreenProxy(g.product,g.project,g.plan,dir),before=sha(p.rgba);
  const a=(data:typeof p.rgba,o:ScreenAnalysisOptions)=>name==='v2-proxy'?v2.analyzeScreenRgbaV2(data,p.width,p.height,o):v4.diagnoseScreenRgbaV4Experimental(data,p.width,p.height,o,{densityAndNativeOnly:true}).analysis;
  const caps=arg.has('--caps')?[2,6,12]:[6],started=performance.now(),checks=caps.map(cap=>quoteCheck(f,a(p.rgba,{fabricHex:f.fabric,technology:f.technology,maxForms:cap,book}),cap,8)),elapsed=performance.now()-started;
  const q=checks.find(c=>c.cap===6)!;
  return {id:f.id,kind:f.kind,engine:name,scope:f.scope,expected:f.expected,expectedForms:expectedForms(f),ms:elapsed,rssDeltaMiB:0,reason:q.status,palettes:[q.palette],match:sourceMatch(f.visibleInks,q.palette,8),diagnosticAccepted:!q.unconfirmed&&q.status==='ok',exactDigital:q.correct,unsafeDiagnostic:checks.some(q=>q.unsafe),canPrice:false,physicalCertified:false,mutated:before!==sha(p.rgba),quoteCapChecks:checks,capInvariant:checks.length>1?checks.every(q=>q.forms===checks[0].forms&&JSON.stringify(q.palette)===JSON.stringify(checks[0].palette)):undefined};
 };
}
const rows:Row[]=[];
for(const f of fixtures()){
 if(cases.length&&!cases.includes(f.kind)&&!cases.includes(f.id))continue;
 for(const name of names){
  if((name.endsWith('-group')||name==='v5-straight')&&f.extension!=='png'||name.endsWith('-opacity')&&(f.extension!=='png'||f.kind==='native-large'||f.scope!=='full')||name==='v5-vector'&&f.extension!=='svg'||(name.endsWith('-proxy')||name==='v5-edge')&&f.expected==='unsupported')continue;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-v5-blind-'));
  try{
   const g=group(f,dir),before=JSON.stringify(g),rss=process.memoryUsage().rss,t=performance.now(),r=await engines[name](f,g,dir),elapsed=+(performance.now()-t).toFixed(2),delta=+((process.memoryUsage().rss-rss)/1048576).toFixed(2),mutation=before!==JSON.stringify(g)||sha(fs.readFileSync(path.join(dir,g.file)))!==sha(f.bytes);
   const row='id' in r?{...r,ms:elapsed,rssDeltaMiB:delta,mutated:r.mutated||mutation}:assessDiagnostic(f,name,r,elapsed,delta,mutation);rows.push(row);console.log(JSON.stringify(row));
  }catch(e){const row:Row={id:f.id,kind:f.kind,engine:name,scope:f.scope,expected:f.expected,expectedForms:expectedForms(f),ms:0,rssDeltaMiB:0,reason:'exception',palettes:[],diagnosticAccepted:false,exactDigital:false,unsafeDiagnostic:false,canPrice:false,physicalCertified:false,mutated:false,error:String(e)};rows.push(row);console.log(JSON.stringify(row));}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
 }
}
const q=(xs:number[],p:number)=>{const s=xs.slice().sort((a,b)=>a-b);return s.length?s[Math.max(0,Math.ceil(s.length*p)-1)]:null;};
const summarize=(rs:Row[])=>({total:rs.length,ordinary:rs.filter(r=>r.expected==='ordinary').length,correctDigital:rs.filter(r=>r.exactDigital).length,accepted:rs.filter(r=>r.diagnosticAccepted).length,unsafe:rs.filter(r=>r.unsafeDiagnostic).length,mutated:rs.filter(r=>r.mutated).length,exceptions:rs.filter(r=>r.error).length,reviewSafe:rs.filter(r=>r.expected!=='ordinary'&&!r.unsafeDiagnostic&&!r.diagnosticAccepted&&!r.error).length,reviewCases:rs.filter(r=>r.expected!=='ordinary').length,capInvariant:rs.filter(r=>r.capInvariant===true).length,capChecked:rs.filter(r=>r.capInvariant!==undefined).length,p50Ms:q(rs.map(r=>r.ms),.5),p95Ms:q(rs.map(r=>r.ms),.95),maxRssDeltaMiB:Math.max(0,...rs.map(r=>r.rssDeltaMiB))});
const summary=Object.fromEntries(names.map(name=>{const rs=rows.filter(r=>r.engine===name);return [name,{...summarize(rs),groups:Object.fromEntries([...new Set(rs.map(r=>r.kind))].map(k=>[k,summarize(rs.filter(r=>r.kind===k))]))}];}));
const result={fixtureSha256,corpusSha256:manifest.corpusSha256,snapshotSha256:arg.get('--snapshot')??null,summary};
fs.writeFileSync(out,JSON.stringify({result,rows},null,2),{flag:'wx'});console.log(JSON.stringify(result));
