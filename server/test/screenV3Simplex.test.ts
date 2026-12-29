import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV3Simplex,projectV3Simplex} from '../../shared/screenV3Simplex';
import {extractV2Regions,type V2Rgb,type V2Candidate,type V2Regions} from '../../shared/screenV2Regions';

const A:V2Rgb=[210,35,25],B:V2Rgb=[25,190,45],C:V2Rgb=[55,55,215];
const mix=(anchors:readonly V2Rgb[],weights:readonly number[]):V2Rgb=>[0,1,2].map(j=>Math.round(weights.reduce((sum,w,k)=>sum+w*anchors[k][j],0))) as unknown as V2Rgb;
const M=mix([A,B,C],[.25,.35,.4]);
function fixture(w:number,h:number,colors:V2Rgb[],fn:(x:number,y:number)=>number){
  const rgba=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h).fill(-1),weights=new Uint32Array(colors.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const id=fn(x,y),p=y*w+x;labels[p]=id;if(id>=0){rgba.set([...colors[id],255],p*4);weights[id]++;}}
  const candidates:V2Candidate[]=colors.map((rgb,id)=>({rgb,corePixels:weights[id],largestComponent:weights[id],weight:weights[id],protected:true,kind:'region'}));
  return {rgba,regions:{candidates,labels,visibleWeight:weights.reduce((a,b)=>a+b,0),stableWeight:weights.reduce((a,b)=>a+b,0),overflow:false} as V2Regions,w,h};
}

test('closed RGB simplex projection returns nonnegative normalized interior coordinates and nearest edge outside',()=>{
  const a:V2Rgb=[0,0,0],b:V2Rgb=[200,0,0],c:V2Rgb=[0,200,0];
  const p=projectV3Simplex([50,70,0],[a,b,c])!;
  assert.equal(p.method,'triangle-rgb');assert.ok(p.weights.every(v=>v>=0));assert.ok(Math.abs(p.weights.reduce((a,b)=>a+b,0)-1)<1e-10);
  assert.ok(Math.abs(p.weights[0]-.4)<1e-10);assert.ok(Math.abs(p.weights[1]-.25)<1e-10);assert.ok(Math.abs(p.weights[2]-.35)<1e-10);assert.ok(p.deltaE<1e-10);
  const outside=projectV3Simplex([200,200,0],[a,b,c])!;assert.equal(outside.weights[0],0);assert.deepEqual(outside.fittedRgb,[100,100,0]);assert.ok(outside.rgbDistance>100);
  const segment=projectV3Simplex([70,20,0],[a,b])!;assert.equal(segment.method,'segment-rgb');assert.deepEqual(segment.fittedRgb,[70,0,0]);assert.equal(segment.rgbDistance,20);
  const degenerate=projectV3Simplex([60,20,0],[a,[80,0,0],b])!;assert.deepEqual(degenerate.fittedRgb,[60,0,0]);assert.ok(degenerate.weights.some(v=>v===0));
});

test('a repeated locally surrounded three-endpoint RGB mixture is reported as ambiguous, never removed',()=>{
  const cell=40,patch=8,w=240,h=240;
  const f=fixture(w,h,[A,B,C,M],(x,y)=>{
    const xx=x%cell-cell/2,yy=y%cell-cell/2;
    if(xx>=-patch/2&&xx<patch/2&&yy>=-patch/2&&yy<patch/2)return 3;
    return Math.min(2,Math.floor((Math.atan2(yy,xx)+Math.PI)*3/(2*Math.PI)));
  });
  f.regions.candidates[3].largestComponent=patch*patch;
  const raw=f.rgba.slice(),labels=f.regions.labels.slice(),json=JSON.stringify(f.regions.candidates);
  const q=diagnoseV3Simplex(f.rgba,w,h,f.regions);
  assert.deepEqual(q.ambiguousDependent,[M]);
  const hypothesis=q.hypotheses.find(h=>h.candidateIndex===3&&h.projection.method==='triangle-rgb'&&h.spatiallySupported);assert.ok(hypothesis);
  assert.deepEqual(hypothesis.endpointIndices,[0,1,2]);assert.equal(hypothesis.decision,'ambiguous');assert.equal(hypothesis.projection.weights.length,3);assert.ok(hypothesis.projection.deltaE<1);assert.ok(hypothesis.compactPatches>=4);
  assert.deepEqual(f.rgba,raw);assert.deepEqual(f.regions.labels,labels);assert.equal(JSON.stringify(f.regions.candidates),json);
  // Also exercise the actual existing region extractor, not only synthetic
  // ground-truth labels. Its locally exact fourth plateau remains a source
  // candidate; V3 emits the reversible three-anchor ambiguity diagnostic.
  const extracted=extractV2Regions(f.rgba,w,h);
  assert.ok(extracted.candidates.some(c=>c.protected&&JSON.stringify(c.rgb)===JSON.stringify(M)));
  const actual=diagnoseV3Simplex(f.rgba,w,h,extracted);
  assert.deepEqual(actual.ambiguousDependent,[M]);
  assert.ok(actual.hypotheses.some(h=>h.spatiallySupported&&h.projection.method==='triangle-rgb'));
});

test('a midpoint along a true authored stripe or large independent flat field is not a local texture mixture',()=>{
  const midpoint=mix([A,B],[.5,.5]);
  for(const stripeWidth of [1,3,14,40]){
    const f=fixture(150,120,[A,B,midpoint],x=>x<60?0:x>=60+stripeWidth?1:2);
    assert.deepEqual(diagnoseV3Simplex(f.rgba,f.w,f.h,f.regions).ambiguousDependent,[]);
  }
  const f=fixture(150,120,[A,B,C,M],(x,y)=>x>=40&&x<110&&y>=20&&y<100?3:x<75?0:y<60?1:2);
  assert.deepEqual(diagnoseV3Simplex(f.rgba,f.w,f.h,f.regions).ambiguousDependent,[]);
});

test('globally available hull corners and line/accents do not license a local mixture diagnosis',()=>{
  const f=fixture(180,120,[A,B,C,M],(x,y)=>x<50?0:x<90?1:x<120?2:x%6<3&&y%6<3?3:-1);
  assert.deepEqual(diagnoseV3Simplex(f.rgba,f.w,f.h,f.regions).ambiguousDependent,[]);
  for(const kind of ['line','accent'] as const){f.regions.candidates[3].kind=kind;assert.deepEqual(diagnoseV3Simplex(f.rgba,f.w,f.h,f.regions).ambiguousDependent,[]);}
  assert.deepEqual(diagnoseV3Simplex(f.rgba,f.w,f.h,{...f.regions,overflow:true}).hypotheses,[]);
});
