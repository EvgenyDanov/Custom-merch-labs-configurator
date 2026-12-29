/** Check an alternating fresh-process A-B-A-B timing repeat; preserve the
 * raw whole-corpus results and require exact output across all four runs. */
import fs from 'node:fs';
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
for(const k of ['--a1','--b1','--a2','--b2','--out'])if(!arg.get(k))throw Error('Use --a1=A1.json --b1=B1.json --a2=A2.json --b2=B2.json --out=abab.json');
const tags=['a1','b1','a2','b2'] as const,results=tags.map(k=>JSON.parse(fs.readFileSync(arg.get('--'+k)!,'utf8')));
if(new Set(results.map(r=>r.manifestSha)).size!==1||results[0].engineManifestSha!==results[2].engineManifestSha||results[1].engineManifestSha!==results[3].engineManifestSha)throw Error('Different corpus or nonmatching A/B snapshots');
const key=(r:any)=>[r.cohort,r.id,r.sample].join(':');
const maps=results.map(x=>new Map<string,any>(x.rows.map((r:any)=>[key(r),r]))),errors:string[]=[],rows:any[]=[];
const med=(x:number[])=>{const s=x.slice().sort((x,y)=>x-y),i=Math.floor(s.length/2);return s.length?(s.length%2?s[i]:(s[i-1]+s[i])/2):null;};
const time=(r:any)=>({wall:med(r.runs.map((x:any)=>x.wallMs)),cpu:med(r.runs.map((x:any)=>x.cpuMs))});
for(const [k,a1] of maps[0]){
 const rs=maps.map(m=>m.get(k));if(rs.some(x=>!x)){errors.push('missing '+k);continue;}
 const sourceSame=rs.every(r=>r.sourceSha===a1.sourceSha&&r.rgbaSha===a1.rgbaSha&&r.geometryKey===a1.geometryKey&&r.sourceUnchanged&&r.rgbaUnchanged!==false&&JSON.stringify(r.dimensions)===JSON.stringify(a1.dimensions));
 const exact=rs.every(r=>r.runs.length===a1.runs.length&&r.runs.every((x:any)=>x.full===a1.runs[0].full&&x.analysisSha===a1.runs[0].analysisSha&&x.status!=='worker-null')&&r.warmup?.full===a1.warmup?.full);
 if(!sourceSame||!exact)errors.push('source/analysis '+k);
 const A=[...rs[0].runs,...rs[2].runs],B=[...rs[1].runs,...rs[3].runs],before=time({runs:A}),after=time({runs:B}),pairs=rs.map(time);
 rows.push({key:k,sourceSame,exact,pairs:Object.fromEntries(tags.map((t,i)=>[t,pairs[i]])),before,after,wallRatio:before.wall&&after.wall?after.wall/before.wall:null,cpuRatio:before.cpu&&after.cpu?after.cpu/before.cpu:null});
}
for(const m of maps)for(const k of m.keys())if(!maps[0].has(k))errors.push('unexpected '+k);
const report={manifestSha:results[0].manifestSha,baselineEngine:results[0].engineManifestSha,candidateEngine:results[1].engineManifestSha,environment:Object.fromEntries(tags.map((t,i)=>[t,[results[i].startEnvironment,results[i].endEnvironment]])),rows,errors};
fs.writeFileSync(arg.get('--out')!,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({rows:rows.map(r=>({key:r.key,wall:r.wallRatio,cpu:r.cpuRatio,pairs:r.pairs})),errors}));if(errors.length)process.exitCode=1;
