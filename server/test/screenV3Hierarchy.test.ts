import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildV3Hierarchy} from '../../shared/screenV3Hierarchy';
import type {V2Rgb,V2Candidate,V2Regions} from '../../shared/screenV2Regions';
const C=(rgb:V2Rgb,kind:V2Candidate['kind']='region'):V2Candidate=>({rgb,corePixels:1,largestComponent:1,weight:1,protected:true,kind});
function fixture(w:number,h:number,fn:(x:number,y:number)=>{rgb:V2Rgb;alpha?:number;label?:number},candidates:V2Candidate[]){
  const data=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h).fill(-1);let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x,{rgb,alpha=255,label=-1}=fn(x,y);data.set([...rgb,alpha],p*4);labels[p]=label;visibleWeight+=alpha/255;if(label>=0)stableWeight+=alpha/255;}
  return {data,w,h,regions:{candidates,labels,visibleWeight,stableWeight,overflow:false} as V2Regions};
}
const run=(f:ReturnType<typeof fixture>)=>buildV3Hierarchy(f.data,f.w,f.h,f.regions);
const a:V2Rgb=[116,134,91],b:V2Rgb=[128,145,101],mid:V2Rgb=[122,140,96];
const noisy=(rgb:V2Rgb,y:number):V2Rgb=>rgb.map(v=>v+(y%3)-1) as unknown as V2Rgb;
test('local multiscale support proposes a nearby noisy mode while leaving source pixels and originals untouched',()=>{
  const f=fixture(96,72,(x,y)=>x%6===0?{rgb:noisy(a,y),label:0}:x%6===1||x%6===5?{rgb:mid}:{rgb:b,label:1},[C(a),C(b)]);
  const original=f.data.slice(),labels=f.regions.labels.slice(),q=run(f);
  assert.ok(q.hypotheses.length>=1,JSON.stringify(q));
  const p=q.hypotheses[0];assert.deepEqual(p.removed,[a]);assert.equal(p.regions.candidates[0].protected,false);assert.equal(p.regions.candidates[1].protected,true);assert.equal(p.regions.labels[0],-1);assert.deepEqual([...p.sourceToCandidate],[-1,1]);assert.ok(p.evidence[0].bridgePairs>0);assert.ok(p.evidence[0].mixedPatches>2);assert.deepEqual(f.data,original);assert.deepEqual(f.regions.labels,labels);assert.deepEqual(q.exactAnchors,[b]);
});
test('exact opaque plateaus, line accents and isolated authored same-hue regions are not deleted',()=>{
  for(const stripe of [1,3,20,48]){
    const f=fixture(100,72,(x)=>x<stripe?{rgb:a,label:0}:{rgb:b,label:1},[C(a),C(b)]);
    assert.equal(run(f).hypotheses.length,0);
  }
  const f=fixture(96,64,(x)=>x%4===0?{rgb:a,label:0}:x%4===1?{rgb:mid}:{rgb:b,label:1},[C(a,'line'),C(b)]);
  assert.equal(run(f).hypotheses.length,0);
  const g=fixture(96,72,(x,y)=>x>=8&&x<12&&y>=10&&y<14?{rgb:a,label:0}:x%6===0?{rgb:a,label:0}:x%6===1||x%6===5?{rgb:mid}:{rgb:b,label:1},[C(a),C(b)]);
  assert.equal(run(g).hypotheses.length,0,'same source RGB used independently still protected');
});
test('spatially distinct authored noisy fills and abrupt narrow stripes have no local transition proof',()=>{
  const f=fixture(112,72,(x,y)=>{const label=x<48?0:1,c=label?b:a,n=(x+y)%3-1;return {rgb:[c[0]+n,c[1]+n,c[2]+n],label};},[C(a),C(b)]);
  assert.equal(run(f).hypotheses.length,0);
  const g=fixture(112,72,(x,y)=>{const label=x>=45&&x<50?0:1,c=label?b:a,n=(x+y)%3-1;return {rgb:[c[0]+n,c[1]+n,c[2]+n],label};},[C(a),C(b)]);
  assert.equal(run(g).hypotheses.length,0);
});
test('alpha-linked brightness variants can be proposed, but not an opaque authored dark ink',()=>{
  const ink:V2Rgb=[181,73,28],shade=(alpha:number):V2Rgb=>ink.map(v=>Math.round(v*alpha/255)) as unknown as V2Rgb;
  const f=fixture(96,72,(x,y)=>{const a=[255,100,255,140,165,200,255][(x+y)%7];return {rgb:shade(a),alpha:a,label:a===255?0:a===165?1:-1};},[C(ink),C(shade(165))]);
  const q=run(f);assert.ok(q.hypotheses.length,JSON.stringify(q));assert.equal(q.hypotheses[0].evidence[0].kind,'alpha-density');assert.deepEqual(q.hypotheses[0].removed,[shade(165)]);
  const g=fixture(96,72,(x,y)=>x<20?{rgb:shade(165),alpha:255,label:1}:(()=>{const a=[255,100,255,140,165,200,255][(x+y)%7];return {rgb:shade(a),alpha:a,label:a===255?0:a===165?1:-1};})(),[C(ink),C(shade(165))]);
  assert.equal(run(g).hypotheses.length,0);
});
test('complete-link prevents near-mode hierarchy from merging distant endpoints by chaining',()=>{
  const l:V2Rgb=[110,125,80],m:V2Rgb=[123,137,93],r:V2Rgb=[136,149,106],lm:V2Rgb=[117,131,87],mr:V2Rgb=[130,143,100];
  const f=fixture(104,72,(x,y)=>{const z=x%13;return z===0?{rgb:noisy(l,y),label:0}:z===1||z===12?{rgb:lm}:z===5?{rgb:noisy(r,y),label:2}:z===4||z===6?{rgb:mr}:{rgb:m,label:1};},[C(l),C(m),C(r)]);
  const q=run(f);assert.ok(q.hypotheses.length>=1,JSON.stringify(q));assert.ok(q.hypotheses.every(h=>h.removed.length<=1),'must not merge chain endpoints far apart');
});
test('empty, invalid, overflow and unprotected source state proposes nothing',()=>{
  const f=fixture(36,36,()=>({rgb:a,label:0}),[C(a),C(b)]);
  assert.equal(buildV3Hierarchy(f.data,f.w,f.h,{...f.regions,overflow:true}).hypotheses.length,0);
  assert.equal(buildV3Hierarchy(f.data,f.w,f.h,{...f.regions,labels:new Int16Array(0)}).hypotheses.length,0);
  assert.equal(run(f).hypotheses.length,0);
});

import {discoverV3LocalModes} from '../../shared/screenV3Hierarchy';
const discover=(f:ReturnType<typeof fixture>)=>discoverV3LocalModes(f.data,f.w,f.h,f.regions);
test('independent exact local cores promote weak hypotheses without counting global color weight',()=>{
  const base:V2Rgb=[95,122,160],weak:V2Rgb=[176,121,90];
  const f=fixture(96,72,(x,y)=>x>=24&&x<48&&y>=20&&y<44?{rgb:weak,label:1}:{rgb:base,label:0},[C(base),{...C(weak),protected:false}]);
  const d=discover(f);assert.equal(d.overflow,false);assert.equal(d.modes.length,1,JSON.stringify(d));assert.deepEqual(d.modes[0].rgb,weak);assert.equal(d.modes[0].candidateIndex,1);assert.equal(d.modes[0].kind,'exact-core');assert.ok(d.modes[0].coarsePatches>0&&d.modes[0].shiftedPatches>0&&d.modes[0].supportedAxes===2);assert.equal(f.regions.candidates[1].protected,false);
});
test('multiscale local modes can discover an unlabelled authored core within a dominant graphic',()=>{
  const base:V2Rgb=[35,41,45],novel:V2Rgb=[225,171,54];
  const f=fixture(90,72,(x,y)=>x>=35&&x<63&&y>=19&&y<47?{rgb:noisy(novel,x+y)}:{rgb:base,label:0},[C(base)]);
  const d=discover(f);assert.ok(d.modes.length>=1,JSON.stringify(d));assert.ok(d.modes.some(m=>m.candidateIndex===undefined&&m.kind==='robust-core'&&m.rgb.every((v,i)=>Math.abs(v-novel[i])<=1)));
});
test('smooth near-hue gradient, existing protected palette and tiny codec-like block are not independent local-mode evidence',()=>{
  const gradient=fixture(96,72,(x,y)=>({rgb:[64+x,85+x,110+x],label:-1}),[C([80,101,126])]);
  assert.equal(discover(gradient).modes.length,0);
  const f=fixture(96,72,(x,y)=>x>=24&&x<27&&y>=20&&y<23?{rgb:[210,102,47]}:{rgb:[40,50,60],label:0},[C([40,50,60])]);
  assert.equal(discover(f).modes.length,0);
  const p=fixture(96,72,(x,y)=>x<48?{rgb:a,label:0}:{rgb:b,label:1},[C(a),C(b)]);assert.equal(discover(p).modes.length,0);
});
