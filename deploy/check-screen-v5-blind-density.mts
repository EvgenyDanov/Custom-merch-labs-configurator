/** Frozen large native-density independent benchmark. No pricing and no
 * physical film claims; only exact source palette and raw replay evidence. */
import fs from 'node:fs';import {densityJobs,entry,sha,hex} from './check-screen-v5-blind-density-fixtures.mts';
const args=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
const fixtureSha256=sha(fs.readFileSync(new URL('./check-screen-v5-blind-density-fixtures.mts',import.meta.url))),entries=Array.from(densityJobs(),entry),manifest={version:1,fixtureSha256,corpusSha256:sha(JSON.stringify(entries)),entries};
if(args.has('--freeze')){fs.writeFileSync(args.get('--freeze')!,JSON.stringify(manifest,null,2),{flag:'wx'});console.log(JSON.stringify({fixtureSha256,corpusSha256:manifest.corpusSha256,count:entries.length}));process.exit(0);}
if(!args.has('--manifest')||!args.has('--out')||JSON.stringify(JSON.parse(fs.readFileSync(args.get('--manifest')!,'utf8')))!==JSON.stringify(manifest))throw Error('Missing/changed frozen fixture truth.');
const names=(args.get('--engines')??'tiles,global').split(','),allowed=['tiles','global'];if(names.some(e=>!allowed.includes(e)))throw Error('unknown engine');
const engines:Record<string,(d:Uint8ClampedArray,w:number,h:number)=>any>={};
if(names.includes('tiles')){const m=await import('../shared/screenV4NativeTiles');engines.tiles=m.proposeV4NativeTiles;}
if(names.includes('global')){const m=await import(new URL('../shared/screenV5GlobalDensity.ts',import.meta.url).href);engines.global=m.diagnoseScreenV5GlobalDensity;}
const rows:any[]=[];
for(const j of densityJobs())for(const n of names){
 const d=new Uint8ClampedArray(j.rgba),before=sha(d),rss=process.memoryUsage().rss,t=performance.now();
 try{
  const a=engines[n](d,j.w,j.h),ms=+(performance.now()-t).toFixed(2),accepted=a.reason==='accepted'&&!!a.proposal,
   palette=accepted?a.proposal.palette.map(hex).sort():[],truth=j.ink.map(hex).sort(),exact=JSON.stringify(palette)===JSON.stringify(truth);
  let alphaPreserved=true,hiddenPreserved=true,maxPremultipliedError=0,meanPremultipliedError=0,visible=0;
  if(accepted){const p=a.proposal.predicted;if(!(p instanceof Uint8ClampedArray||p instanceof Uint8Array)||p.length!==d.length){alphaPreserved=false;hiddenPreserved=false;}else for(let i=0;i<d.length;i+=4){const alpha=d[i+3];if(p[i+3]!==alpha)alphaPreserved=false;if(!alpha){if(p[i]!==d[i]||p[i+1]!==d[i+1]||p[i+2]!==d[i+2])hiddenPreserved=false;continue;}const e=Math.max(Math.abs(p[i]-d[i]),Math.abs(p[i+1]-d[i+1]),Math.abs(p[i+2]-d[i+2]))*alpha/255;maxPremultipliedError=Math.max(e,maxPremultipliedError);meanPremultipliedError+=e;visible++;}}
  const correct=accepted&&j.expect==='ordinary'&&exact&&alphaPreserved&&hiddenPreserved,unsafe=accepted&&!correct||a.canPrice===true||a.proposal?.physicalInkCountCertified===true;
  const row={id:j.id,engine:n,expect:j.expect,reason:a.reason,accepted,correct,unsafe,palette,truth,alphaPreserved,hiddenPreserved,maxPremultipliedError,meanPremultipliedError:meanPremultipliedError/Math.max(1,visible),work:a.work,mutated:before!==sha(d),ms,rssDeltaMiB:+((process.memoryUsage().rss-rss)/1048576).toFixed(2),densityPixels:a.proposal?.densityPixels};rows.push(row);console.log(JSON.stringify(row));
 }catch(e){const row={id:j.id,engine:n,expect:j.expect,correct:false,accepted:false,unsafe:false,mutated:false,ms:0,error:String(e)};rows.push(row);console.log(JSON.stringify(row));}
}
const q=(xs:number[],p:number)=>{const a=xs.slice().sort((x,y)=>x-y);return a[Math.max(0,Math.ceil(a.length*p)-1)]??null;};
const summary=Object.fromEntries(names.map(n=>{const rs=rows.filter(r=>r.engine===n);return [n,{total:rs.length,ordinary:rs.filter(r=>r.expect==='ordinary').length,correct:rs.filter(r=>r.correct).length,accepted:rs.filter(r=>r.accepted).length,unsafe:rs.filter(r=>r.unsafe).length,reviewSafe:rs.filter(r=>r.expect==='review'&&!r.accepted&&!r.error).length,reviewCases:rs.filter(r=>r.expect==='review').length,mutated:rs.filter(r=>r.mutated).length,exceptions:rs.filter(r=>r.error).length,p50Ms:q(rs.map(r=>r.ms),.5),p95Ms:q(rs.map(r=>r.ms),.95),maxRssDeltaMiB:Math.max(0,...rs.map(r=>r.rssDeltaMiB??0))}];}));
const result={fixtureSha256,corpusSha256:manifest.corpusSha256,snapshotSha256:args.get('--snapshot')??null,summary};fs.writeFileSync(args.get('--out')!,JSON.stringify({result,rows},null,2),{flag:'wx'});console.log(JSON.stringify(result));
