import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitScreenV4ObservedStates,screenV4ObservedCoverage} from '../../shared/screenV4ObservedStates';
import type {ScreenV4Rgb} from '../../shared/screenV4Overprint';
const A:ScreenV4Rgb=[20,170,235],B:ScreenV4Rgb=[250,230,20],C:ScreenV4Rgb=[22,126,14],D:ScreenV4Rgb=[181,28,133];
const P=[{rgb:A},{rgb:B}];
const W=104,H=70;
function make(points:readonly (readonly [number,number])[]=[[15,15],[40,15],[65,15],[15,45],[40,45]]){
  const data=new Uint8ClampedArray(W*H*4),labels=new Int16Array(W*H).fill(-1);
  const paint=(x:number,y:number,rgb:ScreenV4Rgb,alpha=255,label=-1)=>{const p=y*W+x;data.set([...rgb,alpha],p*4);labels[p]=label;};
  for(const [cx,cy] of points)for(let y=cy-8;y<=cy+8;y++)for(let x=cx-8;x<=cx+8;x++){
    const a=Math.abs(y-cy)<=1,b=Math.abs(x-cx)<=1;
    if(a&&b)paint(x,y,C,y===cy&&x===cx?190:255);else if(a)paint(x,y,A,255,0);else if(b)paint(x,y,B,255,1);
  }
  return {data,labels,paint};
}
const opts={radius:6,minPatches:3,includeMasks:true,includeResidual:true,maxDeltaE:2} as const;

test('literal locally observed AB states in independent repeated crossings add both ink densities, not a third ink',()=>{
 const {data,labels}=make(),before=data.slice(),r=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels});
 assert.ok(r.complete);assert.equal(r.states.length,1);const s=r.states[0];assert.deepEqual(s.rgb,C);assert.equal(s.inkA,0);assert.equal(s.inkB,1);assert.ok(s.trainingPatches>=3&&s.trainingComponents>=3);assert.equal(s.ambiguous,true);assert.equal(s.canRemoveInk,false);
 assert.ok(r.fittedCoverage>99);assert.ok(r.baselineLinear.coverage<95);assert.ok(r.paletteSupport[0].densityPercent+r.paletteSupport[1].densityPercent>105);assert.ok(r.overprintDensityPercent>8);assert.ok(r.encoded.coverage>99);
 const mask=r.masks!,p=15*W+15;assert.equal(mask.overprintStateWeight[p],255);assert.equal(mask.firstDensity[p],255);assert.equal(mask.secondDensity[p],255);assert.equal(screenV4ObservedCoverage(mask,0)[p],190);assert.equal(screenV4ObservedCoverage(mask,1)[p],190);assert.deepEqual(Array.from(mask.predictedRgba.subarray(p*4,p*4+4)),[...C,190]);assert.deepEqual(data,before);assert.equal(r.canConfirmPrintability,false);
});
test('held-out colors never invent a state, but independently located known intersections are re-witnessed',()=>{
 const {data,labels}=make(),train=Uint8Array.from({length:W*H},(_,p)=>Math.floor(p/W)<30?1:0),evalMask=Uint8Array.from({length:W*H},(_,p)=>Math.floor(p/W)>=30?1:0);
 const r=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels,trainingMask:train,evaluationMask:evalMask});assert.ok(r.complete);assert.equal(r.states.length,1);assert.equal(r.states[0].trainingComponents,3);assert.ok(r.states[0].localWitnesses>r.states[0].trainingWitnesses);assert.ok(r.fittedCoverage>99);assert.equal(r.masks!.observedState[45*W+40],0);assert.equal(r.masks!.observedState[15*W+15],-1);
 const wrong=make();for(const cx of [15,40])for(let y=44;y<=46;y++)for(let x=cx-1;x<=cx+1;x++)wrong.paint(x,y,D,255,-1);
 const q=fitScreenV4ObservedStates(wrong.data,W,H,P,{...opts,labels:wrong.labels,trainingMask:train,evaluationMask:evalMask});assert.equal(q.states.length,1);assert.deepEqual(q.states[0].rgb,C);assert.ok(q.fittedCoverage<95);assert.equal(q.masks!.observedState[45*W+40],-1);
});
test('unrelated same RGB area is not erased, even when a genuine crossing state exists elsewhere',()=>{
 const {data,labels,paint}=make();for(let y=30;y<=34;y++)for(let x=85;x<=95;x++)paint(x,y,C,255,-1);
 const r=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels});assert.ok(r.complete);assert.equal(r.states.length,1);assert.ok(r.states[0].unwitnessedObservedPixels>=55);assert.equal(r.masks!.observedState[32*W+90],-1);assert.ok(r.residual![32*W+90]>5);assert.equal(r.canRemoveInk,false);
});
test('exact supplied authored third spot and line remain their own ink, even if crossing is geometrically equivalent',()=>{
 const {data,labels,paint}=make();for(let p=0;p<W*H;p++)if(data[p*4]===C[0]&&data[p*4+1]===C[1]&&data[p*4+2]===C[2]&&data[p*4+3])labels[p]=2;
 for(let x=80;x<99;x++)paint(x,33,C,255,2);
 const r=fitScreenV4ObservedStates(data,W,H,[...P,{rgb:C}],{...opts,labels,inspectLabeledStates:true});assert.ok(r.complete);assert.equal(r.states.length,1);assert.equal(r.states[0].matchedPaletteIndex,2);assert.ok(r.states[0].unwitnessedObservedPixels>=19);assert.equal(r.overprintDensityPercent,0);assert.equal(r.masks!.primary[15*W+15],2);assert.equal(r.masks!.primary[33*W+90],2);assert.ok(r.paletteSupport[2].densityMass>50);assert.equal(r.states[0].canRemoveInk,false);
});
test('one isolated crossing or nearby swatches do not establish an observed state',()=>{
 const one=make([[15,15]]),a=fitScreenV4ObservedStates(one.data,W,H,P,{...opts,labels:one.labels});assert.ok(a.complete);assert.equal(a.states.length,0);assert.equal(a.reason,'no-witness');
 const near=make([]);for(const cx of [10,35,60,85])for(let y=10;y<=20;y++)for(let x=cx;x<cx+9;x++)near.paint(x,y,x<cx+3?A:x<cx+6?B:C,255,x<cx+3?0:x<cx+6?1:-1);
 const b=fitScreenV4ObservedStates(near.data,W,H,P,{...opts,labels:near.labels});assert.equal(b.states.length,0);assert.ok(b.complete);assert.equal(b.overprintDensityPercent,0);
});
test('local encoded/linear state mixture sensitivity is compared; transparent RGB and forbidden fabric endpoint do not create state support',()=>{
 const {data,labels,paint}=make(),p=17*W+17;const blend=A.map((a,i)=>Math.round(.5*a+.5*C[i])) as unknown as ScreenV4Rgb;paint(17,17,blend,128,-1);paint(95,65,C,0,-1);
 const encoded=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels,space:'encoded'}),linear=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels,space:'linear'});
 assert.ok(encoded.complete&&linear.complete);assert.equal(encoded.states.length,1);assert.ok(encoded.residual![p]<1);assert.ok(encoded.residual![p]<linear.residual![p]);assert.ok(encoded.masks!.overprintStateWeight[p]>100&&encoded.masks!.overprintStateWeight[p]<155);assert.equal(encoded.masks!.sourceAlpha[p],128);assert.equal(encoded.masks!.observedState[65*W+95],-1);assert.equal(encoded.masks!.sourceAlpha[65*W+95],0);
});
test('budget failure cannot confirm or infer a partial palette; a full-color field with no actual crossing labels remains diagnostic',()=>{
 const {data,labels}=make(),a=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels,maxWork:10});assert.equal(a.complete,false);assert.equal(a.reason,'budget');assert.equal(a.states.length,0);assert.equal(a.canRemoveInk,false);
 const w=30,h=30,p=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)p.set([x*8,y*8,(x*13+y*11)%256,255],(y*w+x)*4);
 const r=fitScreenV4ObservedStates(p,w,h,P,{...opts,labels:new Int16Array(w*h).fill(-1)});assert.equal(r.states.length,0);assert.equal(r.canConfirmPrintability,false);assert.equal(r.diagnosticOnly,true);assert.ok(r.fittedCoverage<50);
});

test('an attached authored appendage cannot borrow a nearby crossing witness; training mask cannot create repeated components',()=>{
 const {data,labels,paint}=make();paint(17,17,C);paint(16,17,C); // connects to intersection, but not four-sided
 const r=fitScreenV4ObservedStates(data,W,H,P,{...opts,labels});assert.ok(r.complete&&r.states.length===1);assert.equal(r.masks!.observedState[17*W+17],-1);assert.ok(r.residual![17*W+17]>5);
 const linked=make([[15,15],[40,15],[65,15]]);for(let x=15;x<=65;x++)linked.paint(x,15,C); // overlay one connected authored color
 // Mask deliberately excludes inter-component corridors from learning.
 const train=Uint8Array.from({length:W*H},(_,p)=>[15,40,65].some(cx=>Math.abs(p%W-cx)<=9)?1:0);
 const q=fitScreenV4ObservedStates(linked.data,W,H,P,{...opts,labels:linked.labels,trainingMask:train});assert.equal(q.states.length,0);assert.ok(q.complete);
});
test('opaque white art is never silently treated as a substrate endpoint unless explicitly authorized',()=>{
 const data=Uint8Array.of(255,255,255,255),labels=new Int16Array(1).fill(-1);
 const q=fitScreenV4ObservedStates(data,1,1,P,{...opts,labels});assert.equal(q.fittedCoverage,0);assert.equal(q.masks!.backgroundWeight[0],0);
 const r=fitScreenV4ObservedStates(data,1,1,[...P,{rgb:[255,255,255]}],{...opts,labels,allowFabricEndpoint:true});assert.equal(r.masks!.primary[0],2);assert.equal(r.masks!.firstDensity[0],255);assert.equal(r.masks!.backgroundWeight[0],0);
});
