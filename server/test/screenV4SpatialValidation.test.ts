import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateV4Spatial,v4SpatialPartition,v4SpatialPartitionBlockSize} from '../../shared/screenV4SpatialValidation';

type RGBA=readonly [number,number,number,number];
const gray:RGBA=[100,100,100,255],red:RGBA=[235,15,30,255],blue:RGBA=[15,65,215,255];
function fixture(w:number,h:number,fn:(x:number,y:number)=>RGBA){
  const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(fn(x,y),(y*w+x)*4);return d;
}
const changed=(d:Uint8Array|Uint8ClampedArray,w:number,x:number,y:number,c:RGBA)=>d.set(c,(y*w+x)*4);

test('V4 identical visible RGBA accepts digital reconstruction; hidden RGB does not become an ink or residual',()=>{
  const w=35,h=25,src=fixture(w,h,(x,y)=>x<2?[255,0,123,0]:x%3===0?[26,98,220,111]:y%2?red:blue),pred=new Uint8Array(src);
  for(let y=0;y<h;y++)for(let x=0;x<2;x++)changed(pred,w,x,y,[11,99,77,0]);
  const old=src.slice(),copy=pred.slice(),r=validateV4Spatial(src,pred,w,h);
  assert.equal(r.status,'accepted');assert.equal(r.interpretation,'digital-reconstruction-only');assert.equal(r.applicability,'not-assessed');assert.equal(r.trainingExclusionVerified,false);
  assert.equal(r.coverage,100);assert.equal(r.p95,0);assert.equal(r.mean,0);assert.deepEqual(r.spatialP95,[0,0]);assert.deepEqual(r.spatialMax,[0,0]);assert.equal(r.residualComponents,0);
  const visible=Array.from(src).filter((_,i)=>i%4===3).reduce((a,b)=>a+b,0)/255;
  assert.ok(Math.abs(r.visibleWeight-visible)<1e-8);assert.ok(Math.abs(r.partitions.reduce((s,p)=>s+p.visibleWeight,0)-visible)<1e-8);
  assert.deepEqual(src,old);assert.deepEqual(pred,copy);
});

test('V4 rejects malformed dimensions, invalid threshold options, oversize and any changed alpha',()=>{
  const src=fixture(8,8,()=>gray),pred=src.slice();
  assert.deepEqual(validateV4Spatial(src,pred,9,8).reasonCodes,['invalid-input']);
  assert.deepEqual(validateV4Spatial(src,pred,0,8).reasonCodes,['invalid-input']);
  assert.deepEqual(validateV4Spatial(new Uint8Array(),new Uint8Array(),2048,2048).reasonCodes,['invalid-input']);
  assert.deepEqual(validateV4Spatial(src,pred,8,8,{maxMean:Infinity}).reasonCodes,['invalid-options']);
  assert.deepEqual(validateV4Spatial(src,pred,8,8,{minCoverage:89}).reasonCodes,['invalid-options']);
  pred[3]=254;const r=validateV4Spatial(src,pred,8,8);assert.equal(r.accepted,false);assert.equal(r.alphaMatches,false);assert.deepEqual(r.reasonCodes,['alpha-mismatch']);
  const hidden=fixture(8,8,()=>[25,77,91,0]);assert.deepEqual(validateV4Spatial(hidden,hidden,8,8).reasonCodes,['empty-image']);
  const changedHidden=hidden.slice();changedHidden[3]=1;assert.deepEqual(validateV4Spatial(hidden,changedHidden,8,8).reasonCodes,['alpha-mismatch']);
});

test('V4 independently protects a 1px diagonal colored wire with tiny global area',()=>{
  const w=512,h=512,src=fixture(w,h,(x,y)=>x+y===300&&x>100&&x<165?red:gray),pred=fixture(w,h,()=>gray);
  const r=validateV4Spatial(src,pred,w,h);
  assert.ok(r.coverage>99.9);assert.equal(r.p95,0);assert.ok(r.mean<.1);
  assert.equal(r.status,'rejected');assert.ok(r.reasonCodes.includes('independent-feature-loss'));
  assert.equal(r.missingFeatureComponents,1);assert.equal(r.largestResidual,64);assert.ok(r.componentExamples[0].erasedFeature);
});

test('V4 rejects deleting a tiny opaque accent on opaque and transparent artwork',()=>{
  const w=128,h=128;
  for(const background of [gray,[0,0,0,0] as RGBA]){
    const src=fixture(w,h,(x,y)=>x===37&&y===42?blue:background),pred=src.slice();changed(pred,w,37,42,red);
    // Opaque surroundings need the predicted accent actually erased, not
    // simply replaced by another novel accent of equivalent contrast.
    if(background[3])changed(pred,w,37,42,gray);
    const r=validateV4Spatial(src,pred,w,h);
    assert.equal(r.status,'rejected',JSON.stringify(r.reasonCodes));assert.equal(r.missingFeatureComponents,1);assert.ok(r.reasonCodes.includes('independent-feature-loss'));
    assert.equal(r.largestResidual,1);
  }
});

test('V4 rejects an invented high-contrast color island',()=>{
  const w=256,h=256,src=fixture(w,h,()=>gray),pred=src.slice();changed(pred,w,101,103,red);
  const r=validateV4Spatial(src,pred,w,h);assert.ok(r.coverage>99.9);assert.equal(r.status,'rejected');assert.equal(r.introducedFeatureComponents,1);assert.ok(r.reasonCodes.includes('introduced-feature'));
});

test('V4 does not confuse a harmless one-pixel shifted high-contrast edge with loss of a source stroke',()=>{
  const w=256,h=256,src=fixture(w,h,x=>x<128?gray:red),pred=fixture(w,h,x=>x<129?gray:red);
  const r=validateV4Spatial(src,pred,w,h);assert.equal(r.status,'accepted',JSON.stringify({reasons:r.reasonCodes,example:r.componentExamples[0],parts:r.partitions,blocks:r.blocks}));
  assert.equal(r.largestResidual,256);assert.equal(r.missingFeatureComponents,0);assert.equal(r.introducedFeatureComponents,0);assert.equal(r.coherentResidualComponents,0);
});

test('V4 detects coherent compact residuals masked by benign global averages',()=>{
  const w=512,h=512,src=fixture(w,h,()=>gray),pred=src.slice();
  // <1.0% wrong pixels; a small but spatially coherent plate error.
  for(let y=100;y<143;y++)for(let x=100;x<143;x++)changed(pred,w,x,y,[142,142,142,255]);
  const r=validateV4Spatial(src,pred,w,h);assert.ok(r.coverage>99);assert.equal(r.p95,0);assert.equal(r.status,'rejected');assert.ok(r.coherentResidualComponents>=1);assert.ok(r.reasonCodes.includes('coherent-residual'));
});

test('V4 linear-light spatial means catch alternating encoded-gray cancellation',()=>{
  const w=64,h=64,src=fixture(w,h,x=>x%2===0?[0,0,0,255]:[255,255,255,255]),pred=fixture(w,h,()=>[128,128,128,255]);
  const r=validateV4Spatial(src,pred,w,h);assert.equal(r.status,'rejected');assert.ok(r.spatialP95.every(e=>e>12));assert.ok(r.reasonCodes.includes('spatial-p95'));
  assert.ok(r.blocks.every(b=>b.blocks>0&&b.shiftedBlocks>0));assert.equal(r.blocks[1].size,r.blocks[0].size*3);
});

test('V4 deterministic whole-block partitions are disjoint, exhaustive, and independent of image RGB',()=>{
  const w=71,h=53,bs=v4SpatialPartitionBlockSize(w,h),counts=Array(4).fill(0);
  assert.ok(bs>=8);for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const f=v4SpatialPartition(x,y,w,h);counts[f]++;assert.equal(v4SpatialPartition(Math.floor(x/bs)*bs,Math.floor(y/bs)*bs,w,h),f);
  }
  assert.equal(counts.reduce((a,b)=>a+b,0),w*h);assert.ok(counts.every(c=>c>0));assert.throws(()=>v4SpatialPartition(w,0,w,h));
  const src=fixture(w,h,()=>gray),pred=fixture(w,h,(x,y)=>v4SpatialPartition(x,y,w,h)===2?blue:gray),r=validateV4Spatial(src,pred,w,h);
  assert.equal(r.status,'rejected');assert.deepEqual(r.partitions.map(p=>p.visibleWeight),counts);assert.equal(r.partitions[0].p95,0);assert.ok(r.partitions[2].p95>10);assert.ok(r.reasonCodes.includes('partition-p95'));assert.equal(r.trainingExclusionVerified,false);
});

test('V4 an exact continuous photo-like RGB field establishes fidelity, never photographic suitability',()=>{
  const w=96,h=96,src=fixture(w,h,(x,y)=>[Math.round(128+70*Math.sin(x*.039+y*.017)),Math.round(122+70*Math.sin(y*.08-x*.021)),Math.round(150+50*Math.sin(x*y/2300)),255]);
  const r=validateV4Spatial(src,src,w,h);assert.equal(r.accepted,true);assert.equal(r.interpretation,'digital-reconstruction-only');assert.equal(r.applicability,'not-assessed');
});

test('V4 bounded component reporting counts every isolated residual, truncating only the examples',()=>{
  const w=128,h=128,src=fixture(w,h,()=>gray),pred=src.slice();let count=0;
  for(let y=5;y<h-5;y+=7)for(let x=5;x<w-5;x+=9){changed(pred,w,x,y,red);count++;}
  const r=validateV4Spatial(src,pred,w,h);assert.equal(r.residualComponents,count);assert.equal(r.introducedFeatureComponents,count);assert.ok(r.componentExamples.length<=24);assert.equal(r.largestResidual,1);
});

test('V4 missing novel stripe between two different surrounding colors is independently detected',()=>{
  const w=256,h=256,src=fixture(w,h,x=>x<128?gray:x===128?red:blue),pred=fixture(w,h,x=>x<=128?gray:blue);
  const r=validateV4Spatial(src,pred,w,h);assert.ok(r.coverage>99.5);assert.equal(r.missingFeatureComponents,1);assert.ok(r.reasonCodes.includes('independent-feature-loss'));
});

test('V4 ordinary one-pixel antialias intermediate between two fills is not a novel hue loss',()=>{
  const w=256,h=256,src=fixture(w,h,x=>x<128?[15,15,15,255]:x===128?[128,128,128,255]:[240,240,240,255]),pred=fixture(w,h,x=>x<=128?[15,15,15,255]:[240,240,240,255]);
  const r=validateV4Spatial(src,pred,w,h);assert.equal(r.missingFeatureComponents,0);assert.equal(r.coherentResidualComponents,0);assert.equal(r.status,'accepted',JSON.stringify(r.reasonCodes));
});

test('V4 low-alpha coherent novel stripe cannot disappear behind a strong two-ink density reconstruction',()=>{
  const w=256,h=256,levels=[255,225,199,171,141,100],src=fixture(w,h,(x,y)=>{
    const a=levels[(Math.floor(x/4)+2*Math.floor(y/4))%6],c=x<w/2?[204,83,49]:[27,78,188];
    return [Math.round(c[0]*(.15+.85*a/255)),Math.round(c[1]*(.15+.85*a/255)),Math.round(c[2]*(.15+.85*a/255)),a];
  }),pred=src.slice();
  assert.equal(validateV4Spatial(src,pred,w,h).accepted,true);
  for(let y=23;y<113;y++)for(let x=25;x<33;x++){
    changed(src,w,x,y,[26,230,30,15]);changed(pred,w,x,y,[41,17,10,15]);
  }
  const r=validateV4Spatial(src,pred,w,h);assert.ok(r.coverage>99.8);assert.equal(r.p95,0);
  assert.equal(r.accepted,false,JSON.stringify(r.componentExamples));assert.ok(r.reasonCodes.includes('independent-feature-loss'));assert.ok(r.componentExamples.some(c=>c.lowOpacityFeature));
});

test('V4 detached coherent low-alpha compact feature and long thin stripe survive independent color-loss screening',()=>{
  const w=256,h=256;
  for(const [ww,hh,a] of [[6,6,15],[12,12,5],[1,40,15]]){
    const src=fixture(w,h,(x,y)=>x<100?gray:[0,0,0,0]),pred=src.slice();
    for(let y=180;y<180+hh;y++)for(let x=150;x<150+ww;x++){
      changed(src,w,x,y,[26,230,30,a]);changed(pred,w,x,y,[200,20,30,a]);
    }
    const r=validateV4Spatial(src,pred,w,h);assert.ok(r.coverage>99.9);assert.equal(r.accepted,false,JSON.stringify({ww,hh,a,examples:r.componentExamples}));assert.ok(r.componentExamples.some(c=>c.lowOpacityFeature));
  }
});

test('V4 isolated low-alpha specks do not automatically veto a sound reconstruction',()=>{
  const w=256,h=256,src=fixture(w,h,()=>gray),pred=src.slice();
  for(let i=0;i<20;i++){changed(src,w,10+i*8,100,[26,230,30,15]);changed(pred,w,10+i*8,100,[100,100,100,15]);}
  const r=validateV4Spatial(src,pred,w,h);assert.equal(r.accepted,true,JSON.stringify(r.reasonCodes));assert.equal(r.missingFeatureComponents,0);
});

test('V4 surviving same-color interior prevents harmless low-alpha boundary mutation from becoming a missing ink',()=>{
  const w=256,h=256,src=fixture(w,h,(x)=>x<128?gray:x===128?[235,15,30,15]:red),pred=src.slice();
  for(let y=0;y<h;y++)changed(pred,w,128,y,[100,100,100,15]);
  const r=validateV4Spatial(src,pred,w,h);assert.equal(r.accepted,true,JSON.stringify(r.reasonCodes));assert.equal(r.missingFeatureComponents,0);
});
