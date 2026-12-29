/** Compare two immutable benchmark result files, without reading artwork.
 * Strictly align by cohort, family, sample and cap. Counts that were not
 * confirmed cannot be counted as successful automatic inference.
 */
import fs from 'node:fs';
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1']}));
for(const k of ['--baseline','--candidate','--out'])if(!arg.get(k))throw Error('Use --baseline=result.json --candidate=result.json --out=compare.json [--real-manifest=private.json]');
const base=JSON.parse(fs.readFileSync(arg.get('--baseline')!,'utf8')),cand=JSON.parse(fs.readFileSync(arg.get('--candidate')!,'utf8'));
if(base.corpusSha256!==cand.corpusSha256||base.fixtureSha256!==cand.fixtureSha256)throw Error('Different frozen corpus');
const roles=new Map<string,boolean|undefined|null>();
if(arg.has('--real-manifest'))for(const j of JSON.parse(fs.readFileSync(arg.get('--real-manifest')!,'utf8')))roles.set(j.id,j.expectedWhiteArtwork);
function corrected(cohort:string,id:string,q:any){
 // Historical reports measured the optional raw boolean rather than the
 // production's effective photo veto. Normalize both sides of comparisons
 // so a reporting-only fix is neither a model regression nor an improvement.
 // Do not change the recorded source colors, raw count, timing or status.
 if(q.codes?.includes('photo')){
  const rawFormCountsUnconfirmed=q.rawFormCountsUnconfirmed??q.unconfirmed===true;
  q={...q,rawFormCountsUnconfirmed,unconfirmed:true,confirmed:false,physicalCountConfirmed:false};
  if(cohort==='real')q={...q,countCorrect:false,correctAuto:false,wrongConfirmed:false,wrongAuto:q.status==='ok'};
  else q={...q,modelCorrect:false,autoCorrect:false,overCapCorrect:false,unsafeConfirmed:false,
   reviewSafe:q.expected==='review'&&!q.policyIndeterminate&&q.status==='manual'&&!q.unsafeAuto};
 }
 if(cohort!=='real'||!roles.has(id)||roles.get(id)!=null)return q;
 // Older benchmark output accidentally compared unknown JSON null to
 // boolean. This restores pre-declared base-only role comparison; no source
 // output, count, palette, timing, eligibility or reference truth is changed.
 const roleShapeCorrect=q.baseCorrect;
 return {...q,whiteArtworkCorrect:null,roleShapeCorrect,
  correctAuto:q.countCorrect&&roleShapeCorrect&&q.status==='ok'&&q.referenceCount<=q.cap&&!q.processReference,
  wrongConfirmed:q.confirmed&&(!q.countCorrect||!roleShapeCorrect),
  wrongAuto:q.status==='ok'&&(!q.countCorrect||!roleShapeCorrect||!!q.processReference)};
}
function rows(r:any){const m=new Map<string,{cohort:string;id:string;sample:string;cap:number;q:any;capInvariant:boolean|null;sourceUnchanged:boolean;sourceSha?:string;plannedBounds?:unknown}>();for(const x of r.rows??[])for(const q of x.checks??[]){const k=[x.cohort,x.id,x.sample,q.cap].join(':');if(m.has(k))throw Error('Duplicate row '+k);m.set(k,{cohort:x.cohort,id:x.id,sample:x.sample,cap:q.cap,q:corrected(x.cohort,x.id,q),capInvariant:x.capInvariant??null,sourceUnchanged:x.sourceUnchanged,sourceSha:x.sourceSha,plannedBounds:x.plannedBounds});}return m;}
const b=rows(base),a=rows(cand),diff:any[]=[],aggregates:Record<string,any>={};
const flags=(x:{cohort:string;q:any})=>{const q=x.q;return x.cohort==='real'?{correct:!!q.correctAuto,model:!!q.countCorrect&&!!q.roleShapeCorrect,unsafeAuto:!!q.wrongAuto,unsafeConfirmed:!!q.wrongConfirmed,safeReview:false,empty:false}:{correct:!!q.autoCorrect||!!q.overCapCorrect,model:!!q.modelCorrect,unsafeAuto:!!q.unsafeAuto,unsafeConfirmed:!!q.unsafeConfirmed,safeReview:!!q.reviewSafe,empty:!!q.emptyCorrect};};
for(const [id,x] of b){const y=a.get(id);if(!y)continue;const u=flags(x),v=flags(y),k=[x.cohort,x.sample,x.cap].join(':'),s=aggregates[k]??={matchedRows:0,correctBefore:0,correctAfter:0,correctGained:0,correctLost:0,modelBefore:0,modelAfter:0,unsafeAutoBefore:0,unsafeAutoAfter:0,unsafeAutoIntroduced:0,unsafeAutoRemoved:0,unsafeConfirmedBefore:0,unsafeConfirmedAfter:0,unsafeConfirmedIntroduced:0,unsafeConfirmedRemoved:0,safeReviewBefore:0,safeReviewAfter:0,emptyBefore:0,emptyAfter:0,capInvariantBefore:0,capInvariantAfter:0,capChecked:0,sourceChanged:0,workerNullBefore:0,workerNullAfter:0,msBefore:[] as number[],msAfter:[] as number[]};
 s.matchedRows++;s.correctBefore+=+u.correct;s.correctAfter+=+v.correct;s.correctGained+=+(!u.correct&&v.correct);s.correctLost+=+(u.correct&&!v.correct);s.modelBefore+=+u.model;s.modelAfter+=+v.model;s.unsafeAutoBefore+=+u.unsafeAuto;s.unsafeAutoAfter+=+v.unsafeAuto;s.unsafeAutoIntroduced+=+(!u.unsafeAuto&&v.unsafeAuto);s.unsafeAutoRemoved+=+(u.unsafeAuto&&!v.unsafeAuto);s.unsafeConfirmedBefore+=+u.unsafeConfirmed;s.unsafeConfirmedAfter+=+v.unsafeConfirmed;s.unsafeConfirmedIntroduced+=+(!u.unsafeConfirmed&&v.unsafeConfirmed);s.unsafeConfirmedRemoved+=+(u.unsafeConfirmed&&!v.unsafeConfirmed);s.safeReviewBefore+=+u.safeReview;s.safeReviewAfter+=+v.safeReview;s.emptyBefore+=+u.empty;s.emptyAfter+=+v.empty;
 if(x.cap===6&&x.capInvariant!==null&&y.capInvariant!==null){s.capChecked++;s.capInvariantBefore+=+x.capInvariant;s.capInvariantAfter+=+y.capInvariant;}
 s.sourceChanged+=+(!x.sourceUnchanged||!y.sourceUnchanged||!!x.q.mutated||!!y.q.mutated||x.sourceSha!==y.sourceSha||JSON.stringify(x.plannedBounds)!==JSON.stringify(y.plannedBounds));s.workerNullBefore+=+(x.q.status==='worker-null');s.workerNullAfter+=+(y.q.status==='worker-null');
 if(Number.isFinite(x.q.ms))s.msBefore.push(x.q.ms);if(Number.isFinite(y.q.ms))s.msAfter.push(y.q.ms);
 if(JSON.stringify([u,x.q.count,x.q.confirmed,x.q.colors,x.q.status,x.q.codes])!==JSON.stringify([v,y.q.count,y.q.confirmed,y.q.colors,y.q.status,y.q.codes]))
  diff.push({key:id,before:{...u,status:x.q.status,count:x.q.count,confirmed:x.q.confirmed,colors:x.q.colors,codes:x.q.codes,ms:x.q.ms},after:{...v,status:y.q.status,count:y.q.count,confirmed:y.q.confirmed,colors:y.q.colors,codes:y.q.codes,ms:y.q.ms}});
}
function q(a:number[],p:number){const z=a.slice().sort((x,y)=>x-y);return z.length?z[Math.min(z.length-1,Math.floor(z.length*p))]:null;}
for(const s of Object.values(aggregates)){s.p50Before=q(s.msBefore,.50);s.p50After=q(s.msAfter,.50);s.p95Before=q(s.msBefore,.95);s.p95After=q(s.msAfter,.95);delete s.msBefore;delete s.msAfter;}
const report={corpusSha256:base.corpusSha256,baselineEngine:base.engineManifestSha,candidateEngine:cand.engineManifestSha,rowsMissingInCandidate:[...b.keys()].filter(k=>!a.has(k)),rowsMissingInBaseline:[...a.keys()].filter(k=>!b.has(k)),aggregates,diff};
fs.writeFileSync(arg.get('--out')!,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({aggregates,rowsMissingInCandidate:report.rowsMissingInCandidate.length,rowsMissingInBaseline:report.rowsMissingInBaseline.length}));
if(arg.has('--strict')){
 const failed=report.rowsMissingInCandidate.length>0||report.rowsMissingInBaseline.length>0||
  Object.values(aggregates).some(s=>s.correctLost||s.unsafeAutoIntroduced||s.unsafeConfirmedIntroduced||s.sourceChanged||
   s.workerNullAfter>s.workerNullBefore||s.capInvariantAfter<s.capInvariantBefore)||
  diff.some(d=>d.before.model&&!d.after.model||d.before.safeReview&&!d.after.safeReview||d.before.empty&&!d.after.empty);
 if(failed){console.error('Regression gate failed: see complete paired report');process.exitCode=1;}
}
