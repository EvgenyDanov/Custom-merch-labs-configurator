import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV4EdgeLine} from '../../shared/screenV4EdgeLine';
import {createV4RegisteredPrimary} from '../../shared/screenV4HighRes';
import type {V2Rgb} from '../../shared/screenV2Regions';
import type {V4ComparisonSample} from '../../shared/screenV4Candidates';

const A:V2Rgb=[30,50,80],B:V2Rgb=[210,190,160],C:V2Rgb=[120,120,120],X:V2Rgb=[230,25,40];
const sample=(side:number,draw:(x:number,y:number)=>[V2Rgb,number]):V4ComparisonSample=>{
 const data=new Uint8ClampedArray(side*side*4);
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){const [c,a]=draw(x,y);data.set([...c,a],4*(y*side+x));}
 return {data,width:side,height:side,name:'native'};
};
const report=(high:V4ComparisonSample,palette:V2Rgb[]=[A,B,C],low=createV4RegisteredPrimary(high,32)!)=>diagnoseV4EdgeLine(low,palette,{higher:high,retainedColors:[A,B]});

test('half-covered vector step: all exact intermediate strip pixels reconstructed directly by two native fills',()=>{
 const hi=sample(128,(x)=>[x<62?A:B,255]),lo=createV4RegisteredPrimary(hi,32)!,before=lo.data.slice();
 const r=report(hi,[A,B,C],lo),e=r.evidence[2];
 assert.equal(r.registration?.accepted,true);assert.equal(e.supportPixels,32);
 assert.equal(e.coarseCores,0);assert.equal(e.nativeSupportPixels,0);assert.equal(e.nativeLocalPixels,32);
 assert.equal(e.maxCoarseKernelWidth,1);assert.equal(e.maxNativeRibbonWidth,0);
 assert.equal(e.completeDigitalEdgeEvidence,true);assert.deepEqual(r.hypotheses[0].removed,C);
 assert.equal(r.automaticPriceAllowed,false);assert.deepEqual(lo.data,before);
});
test('authored narrow on-chord stripe, even 1 native texel wide, is never eliminated',()=>{
 for(const width of [1,2,4,8]){
  const hi=sample(128,x=>[x<62?A:x<62+width?C:B,255]),r=report(hi);
  assert.equal(r.hypotheses.length,0);assert.equal(r.evidence[2].nativeSupportPixels,128*width);
 }
});
test('detached genuine accent and transparent line never become edge hypotheses',()=>{
 for(const alpha of [255,32,1]){
  const hi=sample(128,(x,y)=>x===20&&y>=20&&y<40?[C,alpha]:[x<62?A:B,255]);
  const r=report(hi);assert.ok(r.evidence[2].nativeSupportPixels>0);
  assert.equal(r.hypotheses.length,0);
 }
});
test('registration mismatch, equal scale and mere upsample refuse hypothesis',()=>{
 const hi=sample(128,x=>[x<62?A:B,255]),lo=createV4RegisteredPrimary(hi,32)!;
 for(const other of [sample(128,x=>[x<62?B:A,255]),lo,sample(128,x=>[x<60?A:x<64?C:B,255])]){
  assert.equal(report(other,[A,B,C],lo).hypotheses.length,0);
 }
});
test('local mismatch veto even when mostly registered image and global error very low',()=>{
 const hi=sample(128,x=>[x<62?A:B,255]),lo=createV4RegisteredPrimary(hi,32)!;
 // Change one candidate pixel to an off-chord color which is still
 // near enough to the candidate to require a positive local witness.
 lo.data.set([C[0]+7,C[1],C[2]],4*(15*32+15));
 const r=report(hi,[A,B,C],lo);assert.equal(r.registration?.accepted,true);
 assert.equal(r.evidence[2].supportPixels,32);assert.equal(r.hypotheses.length,0);
});
test('unobserved, unrelated and retained independent palette modes not eliminated',()=>{
 const hi=sample(128,x=>[x<62?A:B,255]),lo=createV4RegisteredPrimary(hi,32)!;
 const r=report(hi,[A,B,C,X],lo);
 assert.equal(r.evidence[3].reason,'unobserved');
 assert.equal(diagnoseV4EdgeLine(lo,[A,B,C],{higher:hi,retainedColors:[A,B,C]}).hypotheses.length,0);
});
test('strict budget never returns partially audited evidence as a hypothesis',()=>{
 const hi=sample(128,x=>[x<62?A:B,255]),lo=createV4RegisteredPrimary(hi,32)!;
 const r=diagnoseV4EdgeLine(lo,[A,B,C],{higher:hi,retainedColors:[A,B],maxWitnesses:4});
 assert.equal(r.budgetExceeded,true);assert.equal(r.hypotheses.length,0);
});

test('independent vector coverage renders at 32 and 128 samples: exact edge accepted, actual half-coarse-pixel fill protected',()=>{
 // Two adjacent vector rectangle fills; a third optional rectangle is
 // geometrically authored, not introduced by a sampling filter. Render
 // coverage analytically at each scale, independently.
 function vectorRender(side:number,stripeWidth:number){
  const edge=62/128, end=edge+stripeWidth;
  return sample(side,(x)=>{
   const x0=x/side,x1=(x+1)/side;
   const a=Math.max(0,Math.min(x1,edge)-x0)*side;
   const c=Math.max(0,Math.min(x1,end)-Math.max(x0,edge))*side;
   const b=1-a-c;
   return [A.map((v,k)=>Math.round(v*a+C[k]*c+B[k]*b)) as unknown as V2Rgb,255];
  });
 }
 const pure=report(vectorRender(128,0),[A,B,C],vectorRender(32,0));
 assert.equal(pure.hypotheses.length,1);
 const withStripe=report(vectorRender(128,2/128),[A,B,C],vectorRender(32,2/128));
 assert.equal(withStripe.hypotheses.length,0);
 assert.ok(withStripe.evidence[2].nativeSupportPixels>0);
});
