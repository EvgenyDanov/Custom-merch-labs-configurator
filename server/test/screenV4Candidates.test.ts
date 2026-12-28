import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverV4CandidateHypotheses} from '../../shared/screenV4Candidates';
import {extractV2Regions,type V2Rgb,type V2Candidate,type V2Regions} from '../../shared/screenV2Regions';
const dark:V2Rgb=[25,40,55],red:V2Rgb=[216,30,61],purple:V2Rgb=[100,61,142],gray:V2Rgb=[70,80,90],transparent:V2Rgb=[0,255,255];
const candidate=(rgb:V2Rgb):V2Candidate=>({rgb,corePixels:0,largestComponent:0,weight:0,protected:true,kind:'region'});
function fixture(w:number,h:number,colors:V2Rgb[],fn:(x:number,y:number)=>[V2Rgb,number,number?]){
  const data=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h).fill(-1),candidates=colors.map(candidate);let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x,[rgb,a,id=-1]=fn(x,y);data.set([...rgb,a],4*p);labels[p]=id;visibleWeight+=a/255;if(id>=0){stableWeight+=a/255;candidates[id].weight+=a/255;}}
  return {data,w,h,regions:{candidates,labels,visibleWeight,stableWeight,overflow:false} as V2Regions};
}
const same=(a:V2Rgb,b:V2Rgb)=>a.every((v,i)=>v===b[i]);
const has=(p:readonly V2Rgb[],c:V2Rgb)=>p.some(a=>same(a,c));
const run=(f:ReturnType<typeof fixture>,sourcePalette:V2Rgb[]=f.regions.candidates.map(c=>c.rgb),comparisonSamples?:{data:Uint8Array|Uint8ClampedArray;width:number;height:number;name?:string}[])=>
  discoverV4CandidateHypotheses(f.data,f.w,f.h,f.regions,{sourcePalette,comparisonSamples});
function evidence(r:ReturnType<typeof run>,rgb:V2Rgb){const e=r.evidence.find(x=>x.source==='supplied'&&same(x.rgb,rgb));assert.ok(e);return e;}

test('at most 0.01% exact opaque source line survives all alternatives even when omitted by V2 regions',()=>{
  const f=fixture(256,256,[dark],(x,y)=>x===70&&y>=48&&y<54?[red,255,-1]:[dark,255,0]);
  const before=f.data.slice(),labels=f.regions.labels.slice(),d=run(f,[dark,red]);
  assert.ok(d.hypotheses.length>=1);
  assert.equal(evidence(d,red).independent,true);assert.ok(evidence(d,red).scales.some(s=>s.exactLine>0));
  assert.ok(d.hypotheses.every(h=>has(h.proposed,red)),'supplemental true source line is not dropped by the regional-only route');
  assert.deepEqual(f.data,before);assert.deepEqual(f.regions.labels,labels);
});
test('native high-resolution coherent accent survives a primary proxy that lost every red pixel',()=>{
  const low=fixture(64,64,[dark],()=>[dark,255,0]);
  const native=fixture(128,128,[dark],(x,y)=>x===31&&y>20&&y<38?[red,255,-1]:[dark,255,0]);
  const d=run(low,[dark,red],[{data:native.data,width:native.w,height:native.h,name:'native'}]);
  const e=evidence(d,red);assert.equal(e.scales[0].supportPixels,0);assert.ok(e.scales.some(s=>s.name==='native'&&s.independent));
  assert.ok(d.hypotheses.every(h=>has(h.proposed,red)),JSON.stringify(d.hypotheses.map(h=>h.method)));
});
test('nearby, genuinely distinct exact fills and single-pixel detached marks must survive',()=>{
  const subtle:V2Rgb=[29,44,59];
  const f=fixture(96,96,[dark,subtle],(x,y)=>x<48?[dark,255,0]:[subtle,255,1]);
  const d=run(f);assert.ok(evidence(d,subtle).independent);assert.ok(d.hypotheses.every(h=>has(h.proposed,subtle)));
  for(const alpha of [255,96,7]){
    const g=fixture(72,72,[dark],(x,y)=>x===55&&y===55?[red,alpha,-1]:x<24&&y<24?[dark,255,0]:[transparent,0,-1]);
    const r=run(g,[dark,red]);assert.ok(evidence(r,red).independent,'nonzero-alpha detached source mark must be retained');
    assert.ok(evidence(r,red).artifactEvidence.scales.some(s=>s.independentDetachedMarks>0)||alpha===255);
    assert.ok(r.hypotheses.every(h=>has(h.proposed,red)));
  }
});
test('translucent same-hue typography and one-pixel partial-alpha line are not automatically treated as halo',()=>{
  const shade:V2Rgb=[56,72,88];
  for(const alpha of [120,35,7]){
    const f=fixture(80,80,[dark,shade],(x,y)=>x<32?[dark,255,0]:x>=48&&x<=52&&y>=18&&y<=55||y===60&&x>=45&&x<74?[shade,alpha,1]:[transparent,0,-1]);
    const r=run(f);const e=evidence(r,shade);assert.ok(e.independent,`alpha=${alpha}`);assert.ok(e.artifactEvidence.coherentPartial);
    assert.ok(r.hypotheses.every(h=>has(h.proposed,shade)));
  }
  // Authored semi-transparent one-pixel outline immediately beside another
  // ink. Same RGB at very low opacity must not disappear as an alpha edge.
  const g=fixture(48,48,[dark,red],(x,y)=>x<20?[dark,255,0]:x===20&&y>0&&y<47?[red,20+(y%5),1]:[transparent,0,-1]);
  const r=run(g);assert.ok(evidence(r,red).independent);assert.ok(r.hypotheses.every(h=>has(h.proposed,red)));
});
test('actual low-alpha edge pixels have a positive same-alpha display certificate over black and white',()=>{
  const fringe:V2Rgb=[65,80,95];
  const f=fixture(48,48,[dark,fringe],(x,y)=>{
    if(x<21)return [dark,255,0];
    if(x===21){const n=(y%3-1)*7;return [[fringe[0]+n,fringe[1]-n,fringe[2]+n],6+y%4,1];}
    return [transparent,0,-1];
  });
  const d=run(f),e=evidence(d,fringe);assert.equal(e.independent,false,JSON.stringify(e));
  const dep=e.dependency;assert.ok(dep,JSON.stringify(e));assert.ok(dep.alphaEdge?.edgeBandPixels===dep.supportPixels);
  assert.ok(dep.alphaEdge?.localEndpointPixels===dep.supportPixels);assert.equal(dep.alphaEdge?.complete,true,JSON.stringify(dep));
  assert.equal(dep.completeDependency,true);assert.equal(dep.reason,'alpha-edge-display-fit');
  const h=d.hypotheses.find(h=>h.method==='local-dependency');assert.ok(h);assert.deepEqual(h.proposed,[dark]);
  assert.ok(dep.supportIndices instanceof Uint32Array&&dep.supportIndices.length===48);assert.equal(Object.keys(dep).includes('supportIndices'),false);
  for(const p of dep.supportIndices)assert.equal(p%f.w,21);
});
test('foreign chroma, unobserved support, and exhausted witness budget are never a complete dependency',()=>{
  const f=fixture(48,48,[dark,red],(x,y)=>x<21?[dark,255,0]:x===21?[[red[0]+(y%3-1)*8,red[1]-(y%3-1)*8,red[2]],112+y%5,1]:[transparent,0,-1]);
  const d=run(f),e=evidence(d,red);assert.ok(e.independent||!e.dependency?.completeDependency);
  const g=fixture(48,48,[dark],()=>[dark,255,0]);const a=run(g,[dark,gray]);const absent=evidence(a,gray);
  assert.equal(absent.dependency?.reason,'unobserved');assert.equal(absent.dependency?.completeDependency,false);assert.ok(a.hypotheses.every(h=>has(h.proposed,gray)));
  const b=discoverV4CandidateHypotheses(f.data,f.w,f.h,f.regions,{sourcePalette:[dark,red],maxWitnesses:0});
  assert.ok(b.hypotheses.every(h=>h.removals.every(x=>!x.completeDependency)));
});
test('component counts and shifted scale evidence are complete diagnostics, not area cutoffs',()=>{
  const f=fixture(128,96,[dark,red,purple],(x,y)=>x<32?[dark,255,0]:x===50&&y>=20&&y<41?[red,255,1]:x>=86&&x<91&&y>=38&&y<44?[purple,130,2]:[transparent,0,-1]);
  const d=run(f);for(const e of d.evidence)for(const s of e.artifactEvidence.scales){
    assert.equal(s.edgeBandPixels+s.nonEdgePixels,s.supportPixels);
    assert.equal(s.componentSizeBands.reduce((sum,n)=>sum+n,0),s.supportComponents);
    assert.ok(s.largestNonEdgeComponent<=s.nonEdgePixels);
    assert.ok(s.largestSupportComponent<=s.supportPixels);
  }
  assert.ok(evidence(d,red).artifactEvidence.scales.some(s=>s.name==='half-area-shifted'));
  assert.ok(evidence(d,purple).artifactEvidence.scales.some(s=>s.independentPartialPlateaus>0));
});
test('V3 positive two-ink alpha-density proposal preserved separately from speculative removals',()=>{
  const side=128,levels=[255,225,199,171,141,100],data=new Uint8ClampedArray(side*side*4),c1:V2Rgb=[204,83,49],c2:V2Rgb=[27,78,188];
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const alpha=levels[(Math.floor(x/4)+2*Math.floor(y/4))%6],c=x<side/2?c1:c2;
    data.set([...c.map(v=>Math.round(v*(.15+.85*alpha/255))),alpha],4*(y*side+x));
  }
  const regions=extractV2Regions(data,side,side),before=data.slice(),d=discoverV4CandidateHypotheses(data,side,side,regions);
  const h=d.hypotheses.find(h=>h.method==='v3-density');assert.ok(h,'V3 source-covariance route must remain');
  assert.equal(h.proposed.length,2);assert.ok(h.removals.length>0&&h.removals.every(r=>r.completeDependency&&r.supportIndices instanceof Uint32Array));
  assert.deepEqual(data,before);
});
test('more than six exact colors remain, regardless of hypothetical capacity; invalid geometry rejected',()=>{
  const colors:V2Rgb[]=[[10,20,30],[171,34,41],[230,164,45],[100,220,63],[38,164,193],[105,56,169],[225,225,220],[140,87,42]];
  const f=fixture(80,32,colors,(x)=>[colors[Math.floor(x/10)],255,Math.floor(x/10)]);
  const d=run(f);assert.ok(d.hypotheses.every(h=>h.proposed.length===8));
  const invalid=discoverV4CandidateHypotheses(f.data,0,f.h,f.regions);assert.equal(invalid.hypotheses.length,0);assert.equal(invalid.budgetExceeded,true);
});

test('a low-resolution-only exact translucent line on an alpha edge remains an explicit conflict even if the display fit passes',()=>{
  const fringe:V2Rgb=[65,80,95];
  const lo=fixture(48,48,[dark,fringe],(x)=>x<21?[dark,255,0]:x===21?[fringe,7,1]:[transparent,0,-1]);
  const hi=fixture(96,96,[dark,fringe],(x,y)=>{
    const n=(y%3-1)*7;return x<42?[dark,255,0]:x===42?[ [fringe[0]+n,fringe[1]-n,fringe[2]+n],6+y%4,1]:[transparent,0,-1];
  });
  const d=run(lo,[dark,fringe],[{data:hi.data,width:hi.w,height:hi.h,name:'higher-native'}]),e=evidence(d,fringe);
  assert.equal(e.independent,true,'raw low-res line must remain recorded');assert.equal(e.artifactEvidence.lowerScaleOnlyPartial,true,JSON.stringify(e));
  assert.equal(e.dependency?.lowerScaleIndependentConflict,true);assert.equal(e.dependency?.completeDependency,false);
  assert.ok(d.hypotheses.some(h=>h.method==='multiscale-support'&&!has(h.proposed,fringe)&&h.removals.every(r=>!r.completeDependency)));
});
test('native-corroborated translucent line near an opaque silhouette is not removed by the artifact sensitivity route',()=>{
  const lo=fixture(48,48,[dark,purple],(x,y)=>x<21?[dark,255,0]:x===21&&y>=4&&y<44?[purple,20,1]:[transparent,0,-1]);
  const hi=fixture(96,96,[dark,purple],(x,y)=>x<42?[dark,255,0]:x>=42&&x<=43&&y>=8&&y<88?[purple,20,1]:[transparent,0,-1]);
  const d=run(lo,[dark,purple],[{data:hi.data,width:hi.w,height:hi.h,name:'higher-native'}]),e=evidence(d,purple);
  assert.equal(e.independent,true);assert.equal(e.artifactEvidence.lowerScaleOnlyPartial,false);
  assert.ok(e.scales.find(s=>s.name==='higher-native')?.artifact.independentPartialLines);
  assert.ok(d.hypotheses.every(h=>has(h.proposed,purple)));
});
