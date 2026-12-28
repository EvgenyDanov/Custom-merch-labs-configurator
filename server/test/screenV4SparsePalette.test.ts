import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV4SparsePalette} from '../../shared/screenV4SparsePalette';
import {screenV4PredictOverprint} from '../../shared/screenV4Overprint';
import {v4SpatialPartition} from '../../shared/screenV4SpatialValidation';
import type {V4CandidateEvidence} from '../../shared/screenV4Candidates';
import type {V2Rgb} from '../../shared/screenV2Regions';
const paper:V2Rgb=[255,255,255],red:V2Rgb=[228,41,53],blue:V2Rgb=[39,88,209],green:V2Rgb=[24,215,61];
const mixed=screenV4PredictOverprint(paper,red,blue,.58,.52,0,'opaque-over','encoded');
const same=(a:V2Rgb,b:V2Rgb)=>a.every((v,i)=>v===b[i]);
// Synthetic, externally supplied evidence prior: known authored inks and
// independently generated secondary overlap. This tests backward selection
// under a valid hypothesis AND under intentionally adversarial prior errors;
// it does not pretend the candidate extractor knew how source art was made.
function prior(rgb:V2Rgb,independent:boolean,endpoints:V2Rgb[]=[]):V4CandidateEvidence{
 return {rgb,source:'supplied',scales:[],exactIndependent:independent,independent,stableScales:independent?1:0,nearestColorDistance:60,
   artifactEvidence:{edgeBandFraction:0,largestNonEdgeComponent:0,coherentPartial:false,highestScale:64,lowerScaleOnlyPartial:false,scales:[]},
   ...(!independent&&endpoints.length?{dependency:{rgb,completeDependency:false,reason:'partially-witnessed-edge' as const,supportPixels:30,checkedPixels:30,witnessedPixels:20,endpoints}}:{})};
}
function overlap(side=64){
 const d=new Uint8ClampedArray(side*side*4);
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){
   const xx=x%16,yy=y%16;
   const c=xx===0?red:xx===1?blue:screenV4PredictOverprint(paper,red,blue,(xx+1)/16,(yy+1)/16,0,'opaque-over','encoded');
   d.set([...c,255],4*(y*side+x));
 }
 return d;
}
const opts={substrateRgb:paper,models:['opaque-over'] as const,opaqueSpace:'encoded' as const,exhaustive:true,maxSide:128,maxTrials:5,maxFitWork:500_000,maxTotalWork:3_000_000};

test('synthetic two-ink variable overlap admits a backward digital hypothesis with disjoint heldout validation',()=>{
 const d=overlap(),palette=[red,blue,mixed],evidence=[prior(red,true),prior(blue,true),prior(mixed,false,[red,blue])],before=d.slice();
 const r=diagnoseV4SparsePalette(d,64,64,palette,evidence,opts);
 assert.equal(r.decision,'digital-alternative',JSON.stringify(r));assert.deepEqual(r.selected?.retained,[red,blue]);assert.deepEqual(r.selected?.removed,[mixed]);
 assert.ok(r.selected?.digitalOnly&&!r.physicalInkCountCertified&&!r.automaticPriceAllowed);assert.equal(r.heldout?.relativeAccepted,true);assert.equal(r.wholeProxy?.accepted,true);
 assert.equal(r.proxy.trainPixels+r.proxy.heldoutPixels,4096);assert.deepEqual(r.selectionFolds,[0,3]);assert.deepEqual(r.heldoutFolds,[1,2]);
 assert.equal(r.trials.filter(t=>t.chosen).length,1);assert.equal(r.nativeAudit?.status,'same-resolution');assert.deepEqual(d,before);
});
test('independent source shade inside the overlap gamut is never eligible for elimination',()=>{
 const d=overlap(),palette=[red,blue,mixed];
 const r=diagnoseV4SparsePalette(d,64,64,palette,[prior(red,true),prior(blue,true),prior(mixed,true)],opts);
 assert.equal(r.decision,'no-eligible');assert.equal(r.trials.length,0);assert.ok(r.priors.every(p=>p.protected));
 const unknown=diagnoseV4SparsePalette(d,64,64,palette,[prior(red,true),prior(blue,true)],opts);
 assert.equal(unknown.priors[2].reason,'unknown-source');assert.equal(unknown.trials.length,0);
 const explicit=diagnoseV4SparsePalette(d,64,64,palette,[prior(red,true),prior(blue,true),prior(mixed,false,[red,blue])],{...opts,protectedColors:[mixed]});
 assert.equal(explicit.priors[2].reason,'explicit-protection');assert.equal(explicit.trials.length,0);
});
test('an intentionally wrong weak prior present only in heldout cannot steer selection after the frozen candidate path',()=>{
 const w=64,h=64,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const fold=v4SpatialPartition(x,y,w,h),c=fold===1||fold===2?green:x%2?red:blue;
   d.set([...c,255],4*(y*w+x));
 }
 const r=diagnoseV4SparsePalette(d,w,h,[red,blue,green],[prior(red,true),prior(blue,true),prior(green,false,[red,blue])],opts);
 assert.ok(r.frozen,JSON.stringify(r));assert.deepEqual(r.frozen.removed,[green]);assert.equal(r.trials.filter(t=>t.chosen).length,1);
 assert.equal(r.decision,'heldout-rejected',JSON.stringify(r));assert.equal(r.selected,undefined);
 assert.equal(r.heldout?.relativeAccepted,false);assert.ok(r.heldout!.alternative.coverage<r.heldout!.baseline.coverage);
 assert.equal(r.trials.length,1,'heldout failure must not trigger a retry or choose another greedy path');
});
test('native audit of the chosen removal uses original source support after bounded area-proxy selection',()=>{
 // Enlarge a digital source by integer factor. Area reduction to 64 is exact.
 const original=overlap(64),side=192,d=new Uint8ClampedArray(side*side*4);
 for(let y=0;y<side;y++)for(let x=0;x<side;x++)d.set(original.subarray(4*(Math.floor(y/3)*64+Math.floor(x/3)),4*(Math.floor(y/3)*64+Math.floor(x/3))+4),4*(y*side+x));
 const palette=[red,blue,mixed],ev=[prior(red,true),prior(blue,true),prior(mixed,false,[red,blue])];
 const r=diagnoseV4SparsePalette(d,side,side,palette,ev,{...opts,maxSide:64});
 assert.equal(r.decision,'digital-alternative',JSON.stringify(r));assert.equal(r.nativeAudit?.status,'completed');assert.ok(r.nativeAudit!.supportPixels>0);assert.ok(r.nativeAudit!.auditPixels>=r.nativeAudit!.supportPixels);
 const bounded=diagnoseV4SparsePalette(d,side,side,palette,ev,{...opts,maxSide:64,maxNativeAuditPixels:1});
 assert.equal(bounded.decision,'native-audit-rejected');assert.equal(bounded.nativeAudit?.status,'budget');assert.equal(bounded.selected,undefined);
});
test('positive tonal family evidence cannot trump independent source geometry',()=>{
 const d=overlap(),palette=[red,blue,mixed],family={anchorIndices:[0,1] as [number,number],endpointRgbs:[red,blue] as [V2Rgb,V2Rgb],candidateIndices:[2],witnessedIndices:[2],incompleteIndices:[],hue:'chromatic' as const,substrateLikeEndpoint:false,whiteLikeEndpoint:false,sourcePixels:100,witnessedPixels:100,physicalRoleAmbiguous:true as const,localOnlyIndices:[]};
 const r=diagnoseV4SparsePalette(d,64,64,palette,[prior(red,true),prior(blue,true),prior(mixed,true)],{...opts,tonalPalette:palette,tonalFamilies:[family]});
 assert.equal(r.priors[2].protected,true);assert.equal(r.trials.length,0);
 const trial=diagnoseV4SparsePalette(d,64,64,palette,[prior(red,true),prior(blue,true),prior(mixed,false)],{...opts,tonalPalette:palette,tonalFamilies:[family]});
 assert.equal(trial.priors[2].reason,'tonal-witness');assert.ok(trial.selected?.digitalOnly,JSON.stringify(trial));
});
test('budget exhaustion and malformed input fail closed without a selected alternative',()=>{
 const d=overlap(),palette=[red,blue,mixed],evidence=[prior(red,true),prior(blue,true),prior(mixed,false,[red,blue])];
 const r=diagnoseV4SparsePalette(d,64,64,palette,evidence,{...opts,maxTotalWork:1});assert.equal(r.decision,'budget');assert.equal(r.selected,undefined);assert.equal(r.work,1);
 const bad=diagnoseV4SparsePalette(d,0,64,palette,evidence,opts);assert.equal(bad.decision,'invalid');assert.equal(bad.selected,undefined);
});

test('greedy dependence chain cannot remove a retained endpoint of a previously removed candidate',()=>{
 const d=overlap(),other=screenV4PredictOverprint(paper,red,blue,.72,.24,0,'opaque-over','encoded'),palette=[red,blue,mixed,other];
 const ev=[prior(red,true),prior(blue,true),prior(mixed,false,[red,blue]),prior(other,false,[mixed,red])];
 const r=diagnoseV4SparsePalette(d,64,64,palette,ev,{...opts,maxTrials:8});
 assert.ok(r.frozen,JSON.stringify(r));assert.equal(r.frozen.removed.length,1);
 assert.ok(!r.frozen.removed.some(c=>same(c,mixed))||!r.frozen.removed.some(c=>same(c,other)));
 assert.ok(r.trials.filter(t=>t.chosen).length===1);
});
test('more than six independently supplied source swatches stay protected, no equipment cap in diagnostic',()=>{
 const palette:V2Rgb[]=[[10,20,30],[171,34,41],[230,164,45],[100,220,63],[38,164,193],[105,56,169],[225,225,220],[140,87,42]];
 const side=64,d=new Uint8ClampedArray(side*side*4);for(let y=0;y<side;y++)for(let x=0;x<side;x++)d.set([...palette[Math.floor(x/8)],255],4*(y*side+x));
 const r=diagnoseV4SparsePalette(d,side,side,palette,palette.map(c=>prior(c,true)),opts);assert.equal(r.priors.length,8);assert.ok(r.priors.every(p=>p.protected));assert.equal(r.decision,'no-eligible');assert.equal(r.trials.length,0);
});
