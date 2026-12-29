import fs from 'node:fs';
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
for(const k of ['--baseline','--candidate','--out'])if(!arg.get(k))throw Error('Use --baseline=result.json --candidate=result.json --out=compare.json');
const base=JSON.parse(fs.readFileSync(arg.get('--baseline')!,'utf8')),cand=JSON.parse(fs.readFileSync(arg.get('--candidate')!,'utf8'));
if(base.manifestSha!==cand.manifestSha)throw Error('Frozen performance corpus mismatch');
function rows(x:any){const m=new Map<string,any>();for(const r of x.rows){const key=[r.cohort,r.id,r.sample].join(':');if(m.has(key))throw Error('Duplicate '+key);m.set(key,r);}return m;}
const b=rows(base),a=rows(cand),out:any[]=[],errors:string[]=[];
const med=(x:number[])=>{const s=x.slice().sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:null;};
for(const [key,x] of b){
 const y=a.get(key);if(!y){errors.push('missing '+key);continue;}
 const sourceSame=x.sourceSha===y.sourceSha&&x.geometryKey===y.geometryKey&&x.rgbaSha===y.rgbaSha&&x.sourceUnchanged&&y.sourceUnchanged&&x.rgbaUnchanged!==false&&y.rgbaUnchanged!==false&&JSON.stringify(x.dimensions)===JSON.stringify(y.dimensions);
 const nulls=(r:any)=>r.runs.filter((v:any)=>v.status==='worker-null').length;
 const exact=x.runs.length===y.runs.length&&x.runs.every((v:any,i:number)=>v.full===y.runs[i].full&&v.analysisSha===y.runs[i].analysisSha)&&(!x.warmup||x.warmup.full===y.warmup?.full);
 const deterministic=(r:any)=>r.runs.every((v:any)=>v.full===r.runs[0].full)&&(!r.warmup||r.warmup.full===r.runs[0].full);
 if(!sourceSame)errors.push('source '+key);if(!exact)errors.push('analysis '+key);if(!deterministic(x)||!deterministic(y))errors.push('repeat '+key);if(nulls(x)||nulls(y))errors.push('worker-null '+key);
 const times=(r:any)=>({wall:r.runs.map((v:any)=>v.wallMs),cpu:r.runs.map((v:any)=>v.cpuMs),wallMedian:med(r.runs.map((v:any)=>v.wallMs)),cpuMedian:med(r.runs.map((v:any)=>v.cpuMs))});
 const before=times(x),after=times(y);
 out.push({key,sourceSame,exact,baselineNull:nulls(x),candidateNull:nulls(y),baselineDeterministic:deterministic(x),candidateDeterministic:deterministic(y),before,after,wallRatio:before.wallMedian&&after.wallMedian?after.wallMedian/before.wallMedian:null,cpuRatio:before.cpuMedian&&after.cpuMedian?after.cpuMedian/before.cpuMedian:null,baselineLoad:x.load,candidateLoad:y.load});
}
for(const k of a.keys())if(!b.has(k))errors.push('unexpected '+k);
const report={manifestSha:base.manifestSha,baselineEngine:base.engineManifestSha,candidateEngine:cand.engineManifestSha,baselineEnvironment:[base.startEnvironment,base.endEnvironment],candidateEnvironment:[cand.startEnvironment,cand.endEnvironment],rows:out,errors};
fs.writeFileSync(arg.get('--out')!,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({rows:out.length,errors,ratios:out.map(x=>({key:x.key,wall:x.wallRatio,cpu:x.cpuRatio}))}));if(errors.length)process.exitCode=1;
