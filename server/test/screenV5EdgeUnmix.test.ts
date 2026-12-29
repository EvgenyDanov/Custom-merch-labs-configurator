import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseScreenV5EdgeUnmix,screenV5SquareCoverage} from '../../shared/screenV5EdgeUnmix';
import type {V2Rgb} from '../../shared/screenV2Regions';
const A:V2Rgb=[231,33,66],B:V2Rgb=[17,134,208],C:V2Rgb=[225,197,135];
const w=57,h=61;
function anti(w:number,h:number,nx:number,ny:number,t=.37){
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const q=screenV5SquareCoverage(x-((w-1)/2),y-((h-1)/2),nx,ny,t);
  d.set([...A.map((v,k)=>Math.round(v*(1-q)+B[k]*q)),255],4*(y*w+x));
 }
 return d;
}
function rgbSet(p:readonly V2Rgb[]){return p.map(v=>v.join(',')).sort();}
test('straight non-axis-aligned box-filtered native boundaries recover two endpoints, not edge shades',()=>{
 for(const degree of [18,31,53,71]){
  const rad=degree*Math.PI/180,d=anti(w,h,Math.cos(rad),Math.sin(rad));
  const r=diagnoseScreenV5EdgeUnmix(d,w,h);
  assert.equal(r.diagnosticOnly,true);assert.equal(r.canPrice,false);
  assert.equal(r.complete,true,JSON.stringify({...r,predicted:undefined,assignments:undefined,secondary:undefined,secondaryWeight:undefined}));
  assert.deepEqual(rgbSet(r.palette),rgbSet([A,B]));assert.ok(r.edgePixels>20);
  assert.equal(r.unresolvedPixels,0);assert.ok(r.predicted);
  assert.ok(r.maxReconstructionError!<=2);assert.ok(r.maxGeometryError!<=.055);
  assert.equal(r.coverage,100);
  assert.ok(Math.abs(r.witnesses.reduce((s,v)=>s+v.coverage,0)-100)<1e-8);
  assert.ok(r.predicted.every((v,i)=>Math.abs(v-d[i])<=2));
 }
});
test('tiny independent exact plateau survives edge recovery without area threshold',()=>{
 const rad=31*Math.PI/180,d=anti(w,h,Math.cos(rad),Math.sin(rad));
 for(let y=8;y<10;y++)for(let x=5;x<7;x++)d.set([...C,255],4*(y*w+x));
 const r=diagnoseScreenV5EdgeUnmix(d,w,h);
 assert.equal(r.complete,true,JSON.stringify({...r,predicted:undefined,assignments:undefined,secondary:undefined,secondaryWeight:undefined}));
 assert.deepEqual(rgbSet(r.palette),rgbSet([A,B,C]));assert.equal(r.witnesses.find(v=>v.rgb.join(',')===C.join(','))?.purePixels,4);
});
test('uniform one-pixel chord ribbon, even identical to exact vertical mixed edge, never approved as an antialias',()=>{
 const d=anti(w,h,1,0,.4),r=diagnoseScreenV5EdgeUnmix(d,w,h);
 assert.equal(r.complete,false);assert.equal(r.reason,'unresolved-pixels');assert.ok(r.rejected.uniformRibbon>0);
});
test('broad third authored shade on chord is counted as a separate flat color, not erased',()=>{
 const d=anti(w,h,1,0,.4),c=A.map((v,k)=>Math.round((v+B[k])/2));
 for(let y=0;y<h;y++)for(let x=27;x<=29;x++)d.set([...c,255],4*(y*w+x));
 const r=diagnoseScreenV5EdgeUnmix(d,w,h);
 assert.equal(r.complete,false);assert.equal(r.reason,'no-edge-evidence');assert.deepEqual(rgbSet(r.palette),rgbSet([A,B,c as unknown as V2Rgb]));assert.equal(r.unresolvedPixels,0);
});
test('tiny unobserved one-pixel or thin translucent accent never erased by broad edge proof',()=>{
 for(const alpha of [15,255]){
  const rad=31*Math.PI/180,d=anti(w,h,Math.cos(rad),Math.sin(rad));
  const c=A.map((v,k)=>Math.round((v+B[k])/2));
  d.set([...c,alpha],4*(5*w+5));
  const r=diagnoseScreenV5EdgeUnmix(d,w,h);
  assert.equal(r.complete,false);assert.equal(r.reason,'unresolved-pixels');assert.ok(r.unresolvedPixels>=1);
 }
});
test('native hidden RGB and straight-alpha independent palette survive replay',()=>{
 const rad=31*Math.PI/180,d=anti(w,h,Math.cos(rad),Math.sin(rad));
 for(let y=3;y<7;y++)for(let x=3;x<7;x++)d.set([...C,12],4*(y*w+x));
 d.set([1,2,3,0],4*(4*w+4));
 const r=diagnoseScreenV5EdgeUnmix(d,w,h);
 assert.equal(r.complete,true);assert.ok(r.predicted);assert.deepEqual(r.predicted.slice(4*(4*w+4),4*(4*w+4)+4),d.slice(4*(4*w+4),4*(4*w+4)+4));
 assert.ok(r.predicted.every((v,i)=>i%4!==3||v===d[i]));
 assert.deepEqual(rgbSet(r.palette),rgbSet([A,B,C]));
});
test('generic continuous gradient is not falsely certified as a narrow two-ink edge',()=>{
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const q=x/(w-1);d.set([...A.map((v,k)=>Math.round(v*(1-q)+q*B[k])),255],4*(y*w+x));}
 const r=diagnoseScreenV5EdgeUnmix(d,w,h,{palette:[A,B]});
 assert.equal(r.complete,false);assert.ok(['anchor-limit','unresolved-pixels'].includes(r.reason));
});
test('work/input limits are fail-closed and source palette is independent of press count',()=>{
 const d=anti(w,h,.6,.8),before=d.slice();
 assert.equal(diagnoseScreenV5EdgeUnmix(d,w,h,{maxWork:1}).reason,'work-limit');
 assert.equal(diagnoseScreenV5EdgeUnmix(d,w,h,{directTolerance:9}).reason,'invalid-input');
 assert.deepEqual(d,before);
});
test('actual canvas rasterization is accepted only when every sample fits; curved boundary remains diagnostic',async()=>{
 const {createCanvas}=await import('@napi-rs/canvas');
 const side=512,cv=createCanvas(side,side),ctx=cv.getContext('2d');
 ctx.fillStyle='#e72142';ctx.fillRect(0,0,side,side);
 ctx.fillStyle='#1186d0';ctx.beginPath();ctx.moveTo(-2,side*.1);ctx.lineTo(side+2,side*.82);ctx.lineTo(side+2,side+2);ctx.lineTo(-2,side+2);ctx.closePath();ctx.fill();
 const line=diagnoseScreenV5EdgeUnmix(ctx.getImageData(0,0,side,side).data,side,side);
 assert.equal(line.complete,true);assert.equal(line.edgePixels,817);assert.equal(line.unresolvedPixels,0);assert.deepEqual(rgbSet(line.palette),rgbSet([A,B]));
 ctx.fillStyle='#e72142';ctx.fillRect(0,0,side,side);
 ctx.fillStyle='#1186d0';ctx.beginPath();ctx.arc(side*.5,side*.5,side*.34,0,Math.PI*2);ctx.fill();
 const curve=diagnoseScreenV5EdgeUnmix(ctx.getImageData(0,0,side,side).data,side,side);
 assert.equal(curve.complete,false);assert.equal(curve.reason,'unresolved-pixels');assert.ok(curve.edgePixels>0);assert.ok(curve.unresolvedPixels>0);
});
