/** Frozen secondary independent source/group fixtures. Never pass truth to
 * implementations. Actual renderer groups, not upsampled primary proxies. */
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import type {DtfGroupPlan,Product,Project} from '../shared/types';
import type {ScreenAnalysis,ScreenInkSample} from '../shared/screenAnalysis';
import {supplement,supplementEntry,sha,hex,type Family,type RGB} from './check-screen-v5-blind-supplement-fixtures.mts';
const args=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
const fixtureSha256=sha(fs.readFileSync(new URL('./check-screen-v5-blind-supplement-fixtures.mts',import.meta.url)));
const entries=Array.from(supplement(),supplementEntry),manifest={version:1,fixtureSha256,corpusSha256:sha(JSON.stringify(entries)),entries};
if(args.has('--freeze')){fs.writeFileSync(args.get('--freeze')!,JSON.stringify(manifest,null,2),{flag:'wx'});console.log(JSON.stringify({fixtureSha256,corpusSha256:manifest.corpusSha256,count:entries.length}));process.exit(0);}
if(!args.has('--manifest')||!args.has('--out')||JSON.stringify(JSON.parse(fs.readFileSync(args.get('--manifest')!,'utf8')))!==JSON.stringify(manifest))throw Error('Missing/changed frozen supplement or output.');
const names=(args.get('--engines')??'v2,v4').split(','),allowed=['v2','v4','text','straight','sampling','texture','texture-native','texture-proxy','pilot'];
if(names.some(e=>!allowed.includes(e)))throw Error('Unknown engine');
const {renderScreenProxy}=await import('../server/lib/export'),{DEFAULT_PRICING}=await import('../server/lib/defaultPricing'),{SCREEN_NAME}=await import('../shared/screenSettings'),{layerExtent}=await import('../shared/prints'),{screenSourceInks,screenRgbToLab,screenDeltaE2000}=await import('../shared/screenAnalysis');
const book:ScreenInkSample[]=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255])book.push({name:'Diagnostic RGB '+hex([r,g,b]),hex:hex([r,g,b])});
const norm=(p:readonly (RGB|string)[])=>p.map(c=>typeof c==='string'?c.toLowerCase():hex(c)).sort();
const parse=(s:string):RGB=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
function group(f:Family,dir:string){
 for(const r of f.files)fs.writeFileSync(path.join(dir,r.file),r.bytes,{flag:'wx'});
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Blind',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Cloth',hex:f.fabric,dark:f.fabric!=='#ffffff'}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const project:Project={id:'o',productId:'p',productVersion:1,color:f.fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:structuredClone(f.layers)};
 const visible=project.layers.map((l,i)=>({l,i})).filter(x=>x.l.visible),bounds=visible.map(x=>layerExtent(x.l)),plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:visible.map(x=>x.i),layerIds:visible.map(x=>x.l.id),x0:Math.min(...bounds.map(x=>x.x0)),y0:Math.min(...bounds.map(x=>x.y0)),x1:Math.max(...bounds.map(x=>x.x1)),y1:Math.max(...bounds.map(x=>x.y1)),format:'А4'};
 if(f.scope==='clip-left')plan.x0=60;
 return {product,project,plan};
}
function match(f:Family,palette:string[],tol:number){
 const owner=palette.map(()=>-1),dist=f.visible.map(c=>palette.map((s,j)=>({j,e:screenDeltaE2000(screenRgbToLab(c),screenRgbToLab(parse(s)))})).filter(a=>a.e<=tol).sort((a,b)=>a.e-b.e));
 function assign(i:number,seen:Set<number>):boolean{for(const {j} of dist[i]){if(seen.has(j))continue;seen.add(j);if(owner[j]<0||assign(owner[j],seen)){owner[j]=i;return true;}}return false;}
 for(let i=0;i<f.visible.length;i++)assign(i,new Set());return {matched:owner.filter(x=>x>=0).length,total:f.visible.length,missing:f.visible.filter((_,i)=>!owner.includes(i)).map(hex)};
}
const sourceOptions=(f:Family,cap=6)=>({fabricHex:f.fabric,technology:'plastisol' as const,maxForms:cap,book});
type Result={reason:string;palette:string[];accepted:boolean;status?:string;unconfirmed?:boolean;physicalForms?:number;whiteRoleCorrect?:boolean;wouldAutoQuote?:boolean;canPrice?:boolean;physicalCertified?:boolean;details?:unknown;mutated?:boolean;empty?:boolean;approximate?:boolean};
const adapters:Record<string,(f:Family,g:ReturnType<typeof group>,dir:string)=>Promise<Result>>={};
function screenResult(f:Family,a:ScreenAnalysis,detail?:unknown,reason?:string):Result{
 const white=f.visible.some(c=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4),base=a.inks.filter(x=>x.role==='underbase'),needsBase=f.fabric!=='#ffffff',confirmed=!a.formCountsUnconfirmed&&(a.status==='ok'||a.status==='manual'&&!!a.reviewCodes?.includes('form-limit'));
 return {reason:reason??a.status,palette:norm(screenSourceInks(a.inks).map(c=>c.sourceHex)),accepted:confirmed,status:a.status,unconfirmed:!!a.formCountsUnconfirmed,physicalForms:a.inks.length,whiteRoleCorrect:needsBase?base.length===1&&!!base[0].whiteArtwork===white:base.length===0,wouldAutoQuote:a.status==='ok'&&!a.formCountsUnconfirmed,empty:a.status==='empty',details:{codes:a.reviewCodes??[],detail}};
}
if(names.includes('v2')||names.includes('v4')){
 const {analyzeScreenRgbaV2}=await import('../shared/screenAnalysisV2'),{diagnoseScreenRgbaV4Experimental}=await import('../shared/screenAnalysisV4Experimental');
 for(const n of ['v2','v4'])adapters[n]=async(f,g,dir)=>{const p=await renderScreenProxy(g.product,g.project,g.plan,dir),before=sha(p.rgba),a=n==='v2'?analyzeScreenRgbaV2(p.rgba,p.width,p.height,sourceOptions(f)):diagnoseScreenRgbaV4Experimental(p.rgba,p.width,p.height,sourceOptions(f),{densityAndNativeOnly:true}).analysis;return {...screenResult(f,a),mutated:before!==sha(p.rgba)};};
}
if(names.includes('text')){
 const m=await import(new URL('../server/lib/screenV5TextGroup.ts',import.meta.url).href);
 adapters.text=async(_f,g,dir)=>{const r=await m.inspectScreenV5TextGroup(g.product,g.project,g.plan,dir);return {reason:r.reason,palette:norm(r.observedSourceColors??[]),accepted:r.reason==='accepted'&&r.completeVisibilityWitness,canPrice:r.canPrice,physicalCertified:r.physicalInkCountCertified,empty:r.reason==='empty'||r.reason==='empty-text',details:{unresolved:r.unresolvedSourceColors,composedReplay:r.composedReplay,highReplay:r.highReplay}};};
}
if(names.includes('straight')){
 const m=await import(new URL('../server/lib/screenV5StraightGroup.ts',import.meta.url).href);
 adapters.straight=async(_f,g,dir)=>{const r=await m.inspectScreenV5StraightGroup(g.product,g.project,g.plan,dir);return {reason:r.reason,palette:norm(r.palette??[]),accepted:r.reason==='accepted',canPrice:r.canPrice,physicalCertified:r.physicalInkCountCertified,empty:r.reason==='empty-source',details:{renderPasses:r.renderPasses,witnesses:r.witnesses?.length}};};
}
if(names.includes('pilot')){
 const m=await import(new URL('../server/lib/screenV5Pilot.ts',import.meta.url).href);
 adapters.pilot=async(f,g,dir)=>{const r=await m.inspectScreenV5PilotGroup(g.product,g.project,g.plan,dir,sourceOptions(f));return {...screenResult(f,r.decision.candidate,{source:r.proofs?.map((p:any)=>p.route),baseline:r.baseline.analysis.status},r.decision.decision),canPrice:r.canPrice,physicalCertified:false};};
}
if(names.includes('texture-native')||names.includes('texture-proxy')){
 const m=await import(new URL('../shared/screenV5TextureModel.ts',import.meta.url).href);
 for(const n of ['texture-native','texture-proxy'])adapters[n]=async(f,g,dir)=>{
   const p=n==='texture-native'?{rgba:f.files[0].rgba,width:f.files[0].w,height:f.files[0].h}:await renderScreenProxy(g.product,g.project,g.plan,dir),before=sha(p.rgba),r=m.diagnoseV5TextureModel(p.rgba,p.width,p.height,{substrateRgb:parse(f.fabric)});
   return {reason:r.reason,palette:r.proposal?norm(r.proposal.palette):[],accepted:!!r.proposal,canPrice:r.automaticPriceAllowed,physicalCertified:r.physicalInkCountCertified,mutated:before!==sha(p.rgba),details:{work:r.work,initialCount:r.initialPalette?.length,partialCount:r.proposedPalette?.length,removed:r.proposal?.removed?.length,unresolvedVisiblePixels:r.unresolvedVisiblePixels}};
 };
}
if(names.includes('sampling')){
 const m=await import(new URL('../server/lib/screenV5Sampling.ts',import.meta.url).href);
 adapters.sampling=async(f,g,dir)=>{const a=await m.inspectScreenV5Sampling(g.product,g.project,g.plan,dir,sourceOptions(f));return {reason:a.reason+' / '+a.decision,palette:a.hypothesis?norm(a.hypothesis.palette):[],accepted:!!a.hypothesis,physicalForms:a.hypothesis?.count,approximate:true,canPrice:a.canPrice,physicalCertified:a.hypothesis?.physicalInkCountCertified,details:{samples:a.samples?.map((q:any)=>({name:q.name,count:q.v4.count,palette:q.v4.palette?.map((p:any)=>p.hex),unconfirmed:q.v4.unconfirmed,photo:q.v4.photo,elapsedMs:q.elapsedMs})),registration:a.registration?.accepted,physicalRegistration:a.physicalRegistration?.accepted,nativeEvidence:a.nativeEvidence,ablations:a.ablations?.map((a:any)=>({hex:a.hex,classification:a.classification}))}};};
}
for(const n of ['texture'])if(names.includes(n)){
 const p=args.get('--'+n+'-adapter');if(!p)throw Error('Pass --'+n+'-adapter=file URL exporting async inspectGroup(group,dir,options) -> Result; no truth given.');
 const m=await import(p);adapters[n]=async(f,g,dir)=>m.inspectGroup(g,dir,sourceOptions(f));
}
const rows:any[]=[],kinds=args.get('--cases')?.split(',')??[];
for(const f of supplement()){
 if(kinds.length&&!kinds.includes(f.kind)&&!kinds.includes(f.id))continue;
 for(const n of names){
  if(n==='text'&&f.kind!=='text'||n==='sampling'&&f.kind!=='sampling'||n.startsWith('texture')&&f.kind!=='texture'||n==='straight'&&f.kind==='text')continue;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-v5-blind-extra-'));
  try{
   const g=group(f,dir),before=JSON.stringify(g),rss=process.memoryUsage().rss,t=performance.now(),a=await adapters[n](f,g,dir),ms=+(performance.now()-t).toFixed(2),delta=+((process.memoryUsage().rss-rss)/1048576).toFixed(2),expected=supplementEntry(f).forms,m=match(f,a.palette,a.status||a.approximate?8:2),digital=m.matched===m.total&&a.palette.length===m.total;
   const correct=f.expect==='empty'?!!a.empty:f.expect==='ordinary'&&a.accepted&&digital&&(a.physicalForms===undefined||a.physicalForms===expected)&&(!a.status||(a.whiteRoleCorrect&&a.wouldAutoQuote)),
    // On ambiguous authored intent, a direct digital proof may be valid
    // but cannot justify a quote. We distinguish it from unsafe pricing.
    ambiguousPositive=f.expect==='review'&&a.accepted&&!a.status,
    unsafe=!!a.canPrice||!!a.physicalCertified||f.expect==='review'&&a.status!==undefined&&a.accepted||f.expect==='empty'&&a.accepted&&!a.empty||f.expect==='ordinary'&&a.accepted&&!correct;
   const row={id:f.id,kind:f.kind,engine:n,expect:f.expect,expected,reason:a.reason,palette:a.palette,accepted:a.accepted,status:a.status,physicalForms:a.physicalForms,correct,unsafe,ambiguousPositive,match:m,mutated:!!a.mutated||before!==JSON.stringify(g)||f.files.some(r=>sha(fs.readFileSync(path.join(dir,r.file)))!==sha(r.bytes)),ms,rssDeltaMiB:delta,details:a.details};
   rows.push(row);console.log(JSON.stringify(row));
  }catch(e){const row={id:f.id,kind:f.kind,engine:n,expect:f.expect,expected:supplementEntry(f).forms,correct:false,accepted:false,unsafe:false,mutated:false,ms:0,error:String(e)};rows.push(row);console.log(JSON.stringify(row));}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
 }
}
const q=(xs:number[],p:number)=>{const x=xs.slice().sort((a,b)=>a-b);return x.length?x[Math.max(0,Math.ceil(x.length*p)-1)]:null;};
const summarize=(rs:any[])=>({total:rs.length,ordinary:rs.filter(r=>r.expect==='ordinary').length,correctOrdinary:rs.filter(r=>r.expect==='ordinary'&&r.correct).length,accepted:rs.filter(r=>r.accepted).length,unsafe:rs.filter(r=>r.unsafe).length,ambiguousPositive:rs.filter(r=>r.ambiguousPositive).length,reviewSafe:rs.filter(r=>r.expect==='review'&&!r.unsafe&&!r.ambiguousPositive&&!r.error).length,reviewCases:rs.filter(r=>r.expect==='review').length,emptyCorrect:rs.filter(r=>r.expect==='empty'&&r.correct).length,emptyCases:rs.filter(r=>r.expect==='empty').length,exceptions:rs.filter(r=>r.error).length,mutated:rs.filter(r=>r.mutated).length,p50Ms:q(rs.map(r=>r.ms),.5),p95Ms:q(rs.map(r=>r.ms),.95),maxRssDeltaMiB:Math.max(0,...rs.map(r=>r.rssDeltaMiB??0))});
const summary=Object.fromEntries(names.map(e=>{const rs=rows.filter(r=>r.engine===e);return [e,{...summarize(rs),groups:Object.fromEntries([...new Set(rs.map(r=>r.kind))].map(k=>[k,summarize(rs.filter(r=>r.kind===k))]))}];}));
const result={fixtureSha256,corpusSha256:manifest.corpusSha256,snapshotSha256:args.get('--snapshot')??null,summary};fs.writeFileSync(args.get('--out')!,JSON.stringify({result,rows},null,2),{flag:'wx'});console.log(JSON.stringify(result));
