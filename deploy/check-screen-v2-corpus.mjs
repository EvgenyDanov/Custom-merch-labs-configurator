/** Independent frozen synthetic spot/continuous-tone comparison.
 * node --import tsx deploy/check-screen-v2-corpus.mjs --baseline
 * node --import tsx deploy/check-screen-v2-corpus.mjs --candidate
 * Default: both, JSON lines. Optional --mask-check replays certified masks,
 * --budget-check compares caps 2/6/12, --strict rejects misclassified/unsafe estimates.
 * No private source files, no uploads/network. */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {makeBlindCorpus,blindOptions} from '../server/test/screenV2BlindCorpus.ts';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000} from '../shared/screenAnalysis.ts';
const flags=new Set(process.argv.slice(2));
if(flags.has('--baseline')&&flags.has('--candidate'))throw new Error('Choose baseline or candidate, or neither to run both');
const cases=await makeBlindCorpus();
const digest=createHash('sha256');
for(const c of cases){digest.update(JSON.stringify({...c,source:{w:c.source.w,h:c.source.h}}));digest.update(c.source.d);}
console.log(JSON.stringify({corpus:'screen-v2-blind-1',cases:cases.length,manifestSha256:digest.digest('hex'),generatorSha256:createHash('sha256').update(readFileSync(new URL('../server/test/screenV2BlindCorpus.ts',import.meta.url))).digest('hex')}));
const algo={};
let diagnoseCandidate;
if(!flags.has('--candidate'))algo.baseline=analyzeScreenRgba;
if(!flags.has('--baseline')){
 const mod=await import('../shared/screenAnalysisV2.ts');
 if(typeof mod.analyzeScreenRgbaV2!=='function')throw new Error('Expected exported analyzeScreenRgbaV2');
 algo.candidate=mod.analyzeScreenRgbaV2;
 if(flags.has('--mask-check')){
  if(typeof mod.diagnoseScreenRgbaV2!=='function')throw new Error('Expected exported diagnoseScreenRgbaV2');
  diagnoseCandidate=mod.diagnoseScreenRgbaV2;
 }
}
const toRgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
function matchDistinct(expected,source,tolerance){
 // Bipartite matching: two true independent colors cannot claim the same
 // inferred ink, even if each qualifies within the distance threshold.
 const labs=source.map(i=>screenRgbToLab(toRgb(i.sourceHex))),dist=expected.map(c=>labs.map(l=>screenDeltaE2000(screenRgbToLab(c),l)));
 const owner=new Array(source.length).fill(-1);
 function assign(i,seen){
  const choices=dist[i].map((e,j)=>({e,j})).filter(o=>o.e<=tolerance).sort((a,b)=>a.e-b.e||a.j-b.j);
  for(const {j} of choices){if(seen.has(j))continue;seen.add(j);if(owner[j]===-1||assign(owner[j],seen)){owner[j]=i;return true;}}
  return false;
 }
 for(let i=0;i<expected.length;i++)assign(i,new Set());
 let found=new Set(owner.filter(i=>i>=0));
 return {matched:found.size,expected:expected.length,missing:expected.filter((_,i)=>!found.has(i)).map(p=>'#'+p.map(v=>v.toString(16).padStart(2,'0')).join('')),nearest:dist.map(d=>+Math.min(...d).toFixed(2))};
}
/** Independently replay the analysis-only sparse masks. A low model score alone
 * is not evidence that these returned assignments really reconstruct the artwork.
 * Check all indices/transparency, and sample straight-RGB CIEDE2000 error.
 * This is a display-space check, NOT calibrated ink reflectance validation. */
function replayMasks(c,model){
 const m=model?.masks,palette=model?.palette??[],n=c.source.w*c.source.h;
 if(!m||m.primary.length!==n||m.secondary.length!==n||m.mix.length!==n)return {invalid:true,reason:'mask dimensions mismatch'};
 const labs=palette.map(p=>screenRgbToLab(p.rgb)),d=c.source.d;
 const errors=[];let total=0,assigned=0,invalid=0,transparentLeak=0,densityInvalid=0,densityPixels=0,sampled=0;
 const cache=new Map();
 const stride=Math.max(1,Math.floor(n/14000));
 for(let p=0;p<n;p++){
  const i=p*4,alpha=d[i+3]/255,a=m.primary[p],b=m.secondary[p],mix=m.mix[p]/255;
  if(!alpha){if(a>=0)transparentLeak++;continue;}
  total+=alpha;
  if(a< -1||a>=palette.length||b< -3||b>=palette.length){invalid++;continue;}
  if(a>=0){assigned+=alpha;if(b===-3){densityPixels++;if(alpha<=0||alpha>=1)densityInvalid++;}}
  if(p%stride!==0)continue;sampled+=alpha;
  if(a<0){errors.push({d:100,w:alpha});continue;}
  const src=[d[i],d[i+1],d[i+2]],rgb=palette[a].rgb;
  const key=(src[0]<<16)|(src[1]<<8)|src[2];
  let lab=cache.get(key);if(!lab){lab=screenRgbToLab(src);cache.set(key,lab);}
  let candidate=labs[a];
  if(b!==-1){const other=b===-3?[0,0,0]:b===-2?m.background:palette[b].rgb;candidate=screenRgbToLab(rgb.map((v,k)=>Math.round(v+(other[k]-v)*mix)));}
  errors.push({d:screenDeltaE2000(lab,candidate),w:alpha});
 }
 errors.sort((a,b)=>a.d-b.d);let mass=0,p95=100;
 for(const e of errors){mass+=e.w;if(mass>=sampled*.95){p95=e.d;break;}}
 return {invalid:!!(invalid||transparentLeak||densityInvalid),badIndices:invalid,transparentLeak,densityInvalid,densityPixels,assigned:Math.round(assigned/total*10000)/100,expectedAssigned:model.modeledCoverage,independentP95:+p95.toFixed(2),modelP95:model.p95Error};
}
const rows=[];
const budgetRows=[],maskRows=[],sourceMutations=[],diagnosticDifferences=[];
const signature=est=>est.inks.map(x=>[x.role,x.sourceHex,x.whiteArtwork?.sourceHex??''].join(':')).sort().join('|');
for(const [version,fn] of Object.entries(algo)){
 const byKind={};let falseAuto=0,unsafeAuto=0,autoExact=0,autoExpected=0,autoWanted=0,reviewWanted=0,reviewSafe=0,missing=0,autoLost=0,photoFalsePositive=0,emptyResults=0,unconfirmed=0;
 let knownCount=0,countExact=0,countOver=0,countUnder=0,ghostForms=0,underForms=0,confirmedKnownCount=0,confirmedExact=0,confirmedOver=0,confirmedUnder=0;
 const times=[];
 for(const c of cases){
  const sourceBefore=flags.has('--mask-check')?createHash('sha256').update(c.source.d).digest('hex'):undefined;
  const t=performance.now(),opts={...blindOptions,fabricHex:c.fabricHex};
  // Measure the exported production entry point (including exact-source fast path).
  const a=await fn(c.source.d,c.source.w,c.source.h,opts),ms=performance.now()-t;
  const diagnostic=version==='candidate'&&diagnoseCandidate?await diagnoseCandidate(c.source.d,c.source.w,c.source.h,opts):undefined;
  const sameDiagnostic=!diagnostic||a.status===diagnostic.analysis.status&&signature(a)===signature(diagnostic.analysis);
  if(!sameDiagnostic)diagnosticDifferences.push({id:c.id,entry:[a.status,a.inks.length],diagnostic:[diagnostic.analysis.status,diagnostic.analysis.inks.length]});
  if(sameDiagnostic&&diagnostic?.decision==='region-certified')maskRows.push({id:c.id,kind:c.kind,decision:diagnostic.decision,...replayMasks(c,diagnostic.reconstruction)});
  const ss=screenSourceInks(a.inks),n=a.inks.length;
  const check=c.pigments?matchDistinct(c.pigments,ss,c.matchTolerance??6):undefined;
  const paletteOk=!check||check.matched===check.expected;
  const countOk=!c.forms||(n>=c.forms.min&&n<=c.forms.max);
  const expectedAuto=c.expected==='auto',actualAuto=a.status==='ok',countUnconfirmed=a.formCountsUnconfirmed===true;
  if(countUnconfirmed)unconfirmed++;
  const correct=expectedAuto?actualAuto&&countOk&&paletteOk&&!countUnconfirmed:a.status==='manual';
  if(a.status==='empty')emptyResults++;
  const row={version,id:c.id,kind:c.kind,width:c.source.w,height:c.source.h,fabricHex:c.fabricHex,expected:c.expected,expectedForms:c.forms,status:a.status,count:n,formCountsUnconfirmed:countUnconfirmed,mode:a.mode,codes:a.reviewCodes??[],palette:ss.map(x=>[x.sourceHex,x.coverage]),match:check,correct,ms:+ms.toFixed(2)};
  rows.push(row);console.log(JSON.stringify(row));times.push(ms);
  if(flags.has('--budget-check')&&c.forms){
   // Physical palette must not shrink just because this press accepts fewer screens.
   const high=await fn(c.source.d,c.source.w,c.source.h,{...blindOptions,fabricHex:c.fabricHex,maxForms:12});
   const low=await fn(c.source.d,c.source.w,c.source.h,{...blindOptions,fabricHex:c.fabricHex,maxForms:2});
   budgetRows.push({version,id:c.id,stable:signature(a)===signature(high)&&signature(a)===signature(low),count:n,highCount:high.inks.length,lowCount:low.inks.length});
  }
  if(sourceBefore&&sourceBefore!==createHash('sha256').update(c.source.d).digest('hex'))sourceMutations.push({version,id:c.id});
  const k=byKind[c.kind]??={cases:0,wantedAuto:0,correctAuto:0,auto:0,falseAuto:0,unsafeAuto:0,exactCount:0,overCount:0,underCount:0,lost:0,photoFalsePositive:0};k.cases++;
  if(expectedAuto){k.wantedAuto++;autoWanted++;if(actualAuto)autoExpected++;if(actualAuto&&countOk&&paletteOk&&!countUnconfirmed){autoExact++;k.correctAuto++;}}
  if(c.kind!=='photographic'&&a.reviewCodes?.includes('photo')){photoFalsePositive++;k.photoFalsePositive++;}
  if(!expectedAuto){reviewWanted++;if(a.status==='manual')reviewSafe++;if(actualAuto){falseAuto++;k.falseAuto++;}}
  if(actualAuto)k.auto++;
  if(actualAuto&&(!expectedAuto||!countOk||!paletteOk||countUnconfirmed)){unsafeAuto++;k.unsafeAuto++;}
  if(check){const lost=check.expected-check.matched;missing+=lost;k.lost+=lost;if(actualAuto)autoLost+=lost;}
  if(c.forms){knownCount++;if(!countUnconfirmed){confirmedKnownCount++;if(countOk)confirmedExact++;else if(n>c.forms.max)confirmedOver++;else confirmedUnder++;}if(countOk){countExact++;k.exactCount++;}else if(n>c.forms.max){countOver++;k.overCount++;ghostForms+=n-c.forms.max;}else{countUnder++;k.underCount++;underForms+=c.forms.min-n;}}
 }
 times.sort((a,b)=>a-b);
 console.log(JSON.stringify({summary:version,cases:cases.length,autoWanted,autoExpected,autoExact,reviewWanted,reviewSafe,falseAuto,unsafeAuto,knownCount,countExact,countOver,countUnder,ghostForms,underForms,missing,autoLost,photoFalsePositive,emptyResults,unconfirmed,confirmedKnownCount,confirmedExact,confirmedOver,confirmedUnder,medianMs:+times[Math.floor(times.length*.5)].toFixed(2),p95Ms:+times[Math.floor(times.length*.95)].toFixed(2),maxMs:+times.at(-1).toFixed(2),byKind}));
}
if(flags.has('--mask-check'))console.log(JSON.stringify({maskCheck:'candidate',certified:maskRows.length,sourceMutations,diagnosticDifferences,invalid:maskRows.filter(r=>r.invalid).length,coverageDisagreements:maskRows.filter(r=>Math.abs(r.assigned-r.expectedAssigned)>.02),worstP95:Math.max(0,...maskRows.map(r=>r.independentP95??0)),rows:maskRows}));
if(algo.baseline&&algo.candidate){
 const base=new Map(rows.filter(r=>r.version==='baseline').map(r=>[r.id,r]));
 const compare=rows.filter(r=>r.version==='candidate').map(r=>({before:base.get(r.id),after:r}));
 const concise=({before,after})=>({id:before.id,kind:before.kind,before:[before.status,before.count],after:[after.status,after.count],afterUnconfirmed:after.formCountsUnconfirmed});
 console.log(JSON.stringify({comparison:'baseline->candidate',improvements:compare.filter(r=>!r.before.correct&&r.after.correct).map(concise),regressions:compare.filter(r=>r.before.correct&&!r.after.correct).map(concise)}));
}
if(flags.has('--budget-check')){
 for(const version of Object.keys(algo)){const v=budgetRows.filter(r=>r.version===version);console.log(JSON.stringify({budgetCheck:version,cases:v.length,stable:v.filter(r=>r.stable).length,changes:v.filter(r=>!r.stable)}));}
}
if(flags.has('--strict')){
 const v=rows.filter(r=>r.version==='candidate');if(!v.length)throw new Error('--strict needs candidate');
 const wrong=v.filter(r=>r.status==='empty'||r.expected==='review'&&r.status!=='manual'||r.expected==='auto'&&r.status==='ok'&&!r.correct||r.kind!=='photographic'&&r.codes.includes('photo'));
 if(wrong.length)throw new Error('Candidate emitted unsafe or misclassified estimates: '+wrong.map(r=>r.id).join(', '));
 const correctAuto=v.filter(r=>r.expected==='auto'&&r.correct).length;
 // A system that merely routes all drawings for manual review is not an improvement.
 // Frozen v1 baseline: 37/44 genuinely limited-ink cases automatic and exact.
 if(correctAuto<37)throw new Error('Auto-pricing recall regressed below frozen v1 baseline: '+correctAuto+'/44.');
 if(algo.baseline){
  const prior=new Map(rows.filter(r=>r.version==='baseline').map(r=>[r.id,r]));
  const regression=v.filter(r=>r.expected==='auto'&&!r.correct&&prior.get(r.id)?.correct);
  if(regression.length)throw new Error('Previously correct automatic cases regressed: '+regression.map(r=>r.id).join(', '));
 }
 if(sourceMutations.length||diagnosticDifferences.length||maskRows.some(r=>r.invalid||Math.abs(r.assigned-r.expectedAssigned)>.02))throw new Error('Sparse mask replay disagreement.');
 if(budgetRows.some(r=>r.version==='candidate'&&!r.stable))throw new Error('Candidate palette depends on equipment cap.');
}
