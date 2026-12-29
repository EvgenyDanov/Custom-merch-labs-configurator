/** Shadow check through the actual print-group renderer, on an explicitly
 * supplied private local manifest. Reports aggregates only, not source art.
 * No database, worker, remote upload, production price, or film files. */
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {loadImage} from '@napi-rs/canvas';
import type {DtfGroupPlan,Layer,Product,Project} from '../shared/types';
import type {ScreenAnalysis} from '../shared/screenAnalysis';
import {screenSourceInks} from '../shared/screenAnalysis';
import {layerExtent} from '../shared/prints';
import {SCREEN_NAME} from '../shared/screenSettings';
import {DEFAULT_PRICING} from '../server/lib/defaultPricing';
import {inspectScreenV5PilotGroup} from '../server/lib/screenV5Pilot';
import {inspectScreenV5StraightGroup} from '../server/lib/screenV5StraightGroup';
import {inspectScreenV51Diagnostics} from '../server/lib/screenV5Diagnostics';
import {ScreenV5ProofCache} from '../server/lib/screenV5ProofCache';
import {blindOptions} from '../server/test/screenV2BlindCorpus';
import {inspectV5VectorDocument} from '../server/lib/screenV5VectorDocument';
type Job={id:string;file:string;fabricHex:string;technology?:'plastisol'|'water'|'discharge';expected?:number;expectedReview?:boolean};
const manifest=process.argv[2];if(!manifest)throw Error('Usage: node --import tsx deploy/check-screen-v5-actual.mts private-manifest.json [--out=report.json]');
const jobs=JSON.parse(await fs.readFile(manifest,'utf8')) as Job[];
if(!Array.isArray(jobs)||jobs.length>100)throw Error('Invalid manifest');
const out=process.argv.find(s=>s.startsWith('--out='))?.slice(6),compact=process.argv.includes('--compact'),v51=process.argv.includes('--v51'),deep=process.argv.includes('--deep'),rows:unknown[]=[];
const proofCache=new ScreenV5ProofCache();
const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const simpler=(a:ScreenAnalysis)=>({count:a.formCountsUnconfirmed?null:a.inks.length,candidateCount:a.inks.length,status:a.status,codes:a.reviewCodes??[],colors:screenSourceInks(a.inks).map(c=>c.sourceHex)});
for(const j of jobs){
 const start=performance.now(),dir=await fs.mkdtemp(path.join(os.tmpdir(),'cml-screen-v5-actual-'));
 try{
  if(!j||typeof j.id!=='string'||!j.id.match(/^[a-zA-Z0-9_-]{1,60}$/)||!/^#[0-9a-f]{6}$/i.test(j.fabricHex))throw Error('Invalid job');
  const ext=path.extname(j.file).toLowerCase();if(!['.png','.jpg','.jpeg','.svg'].includes(ext))throw Error('Unsupported file');
  const stat=await fs.lstat(j.file);if(!stat.isFile()||stat.size>20*1024*1024||stat.size<1)throw Error('Source exceeds normal upload limit or invalid file');
  const raw=await fs.readFile(j.file);if(raw.length!==stat.size)throw Error('Source changed');
  if(ext==='.svg')inspectV5VectorDocument(raw); // Refuse unbounded/unsupported external SVG here.
  if(ext==='.png'){
   if(raw.length<33||!raw.subarray(0,8).equals(Buffer.of(137,80,78,71,13,10,26,10))||raw.toString('ascii',12,16)!=='IHDR'||raw.readUInt32BE(16)*raw.readUInt32BE(20)>40_000_000)throw Error('Source exceeds composition renderer limit or invalid PNG');
  }
  const source=await loadImage(raw),w=source.width,h=source.height;
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>40_000_000)throw Error('Source exceeds composition renderer limit');
  const file=randomUUID()+(ext==='.jpeg'?'.jpg':ext);await fs.writeFile(path.join(dir,file),raw,{flag:'wx'});
  const product:Product={id:'p',name:'Shadow',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:400,height:400,centerlineX:200,necklineY:0,contour:[[0,0],[400,0],[400,400],[0,400]]}],colors:[{name:'Cloth',hex:j.fabricHex,dark:j.fabricHex!=='#ffffff'}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  const s=300/Math.max(w,h),l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:w*s,height:h*s,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h};
  const project:Project={id:'o',productId:product.id,productVersion:1,color:j.fabricHex,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
  const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А3'};
  const o={...blindOptions,fabricHex:j.fabricHex,technology:j.technology??'plastisol'};
  if(v51){
   const r=await inspectScreenV51Diagnostics(product,project,plan,dir,o,{deep,cache:proofCache});
   const row={id:j.id,expected:j.expected,native:[w,h],diagnosticOnly:r.diagnosticOnly,canPrice:r.canPrice,authoredPreliminaryForms:r.authoredPreliminaryForms,proposals:r.proposals.map(p=>({route:p.route,meaning:p.meaning,count:p.sourceColors.length})),routes:Object.fromEntries(Object.entries(r.routeResults).map(([k,v])=>[k,v&&'reason'in v?v.reason:'evaluated'])),photoVeto:r.photoVeto,conflict:r.conflict,ms:Math.round(r.elapsedMs),cacheHit:r.cacheHit,unchanged:hash(await fs.readFile(path.join(dir,file)))===hash(raw)};
   rows.push(row);console.log(JSON.stringify(row));continue;
  }
  const r=await inspectScreenV5PilotGroup(product,project,plan,dir,o);
  const fast=compact&&ext==='.png'?await inspectScreenV5StraightGroup(product,project,plan,dir):undefined;
  const row={...(fast?{compact:{reason:fast.reason,colors:fast.palette.length,ms:Math.round(fast.elapsedMs),passes:fast.renderPasses}}:{}),id:j.id,expected:j.expected,expectedReview:j.expectedReview,native:[w,h],decision:r.decision.decision,proofs:r.proofs.map(x=>({route:x.route,colors:x.palette.length})),baseline:simpler(r.baseline.analysis),experimental:simpler(r.decision.candidate),wouldAutoQuote:r.decision.wouldAutoQuote,source:r.source.vector?.reason??r.source.native?.reason??'ordinary-raster',sourceDetail:r.source.native?.nativeReason,ms:Math.round(performance.now()-start),unchanged:hash(await fs.readFile(path.join(dir,file)))===hash(raw)&&r.sourceUnchanged};
  rows.push(row);console.log(JSON.stringify(row));
 }catch(e){const row={id:j.id,skipped:true,reason:e instanceof Error&&/^(Invalid|Unsupported|Source)/.test(e.message)?e.message:'Unsupported/unreadable source or render failure'};rows.push(row);console.log(JSON.stringify(row));}
 finally{await fs.rm(dir,{recursive:true,force:true});}
}
if(out)await fs.writeFile(out,JSON.stringify({rows},null,2),{flag:'wx'});
