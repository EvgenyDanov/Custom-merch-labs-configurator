import {test} from 'node:test';
import assert from 'node:assert/strict';
import {proposeV4Density} from '../../shared/screenV4Density';
import {extractV2Regions,type V2Candidate,type V2Regions,type V2Rgb} from '../../shared/screenV2Regions';
import {verifyV2Palette} from '../../shared/screenV2Reconstruction';
import {validateV3Hypothesis} from '../../shared/screenV3ModelSelection';

const C=(r:number,g:number,b:number):V2Rgb=>[r,g,b];
const red=C(204,83,49),blue=C(27,78,188),white=C(255,255,255),black=C(20,20,20);
const mix=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[0,1,2].map(k=>Math.round(a[k]*(1-t)+b[k]*t)) as unknown as V2Rgb;
const tone=(a:V2Rgb,t:number)=>mix(C(0,0,0),a,t);
const linear=(c:number)=>{const a=c/255;return a<=.04045?a/12.92:((a+.055)/1.055)**2.4;};
const enc=(x:number)=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
const mixLinear=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[0,1,2].map(k=>enc((1-t)*linear(a[k])+t*linear(b[k]))) as unknown as V2Rgb;
const levels=[0,.2,.4,.6,.8,1];
const candidate=(c:V2Rgb,kind:V2Candidate['kind']='region'):V2Candidate=>({rgb:c,kind,protected:true,largestComponent:4,corePixels:0,weight:0});
function fixture(w:number,h:number,candidates:V2Candidate[],fn:(x:number,y:number)=>[V2Rgb,number,number]){
  const data=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h);let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,[color,a,id]=fn(x,y);data.set([...color,a],p*4);labels[p]=id;visibleWeight+=a/255;
    if(id>=0){stableWeight+=a/255;candidates[id].weight+=a/255;candidates[id].corePixels++;}
  }
  return {data,regions:{candidates,labels,visibleWeight,stableWeight,overflow:false} as V2Regions,w,h};
}
function texture(a:V2Rgb,b:V2Rgb,block=3,lin=false){
  const colors=levels.map(t=>(lin?mixLinear:mix)(a,b,t)),candidates=colors.map(c=>candidate(c));
  const sample=(x:number,y:number):[V2Rgb,number,number]=>{const j=(Math.floor(x/block)+2*Math.floor(y/block))%6;return[colors[j],255,j];};
  return {colors,candidates,sample};
}

test('opaque observed substrate and repeated graded density admit one ink without dropping the actual cloth-colored reference',()=>{
  const t=texture(white,red),f=fixture(96,84,t.candidates,t.sample),before=f.data.slice(),labels=f.regions.labels.slice();
  const out=proposeV4Density(f.data,f.w,f.h,f.regions,{substrateRgb:white});
  const hyp=out.hypotheses.find(h=>h.method==='opaque-substrate');assert.ok(hyp,JSON.stringify(out));
  assert.deepEqual(hyp.removedIndices,[1,2,3,4]);assert.deepEqual(hyp.retainedIndices,[0,5]);assert.equal(hyp.physicalInkCountCertified,false);
  for(const e of hyp.evidence){assert.equal(e.witnessedAll,true);assert.ok(e.sourcePixels>=12);assert.ok(e.minDensityLevels>=5);assert.ok(e.minEndpointSamples.every(x=>x>=3));assert.ok(e.components>=4);assert.ok(e.separatedComponents>=3);assert.ok(e.largeScale>e.smallScale);assert.deepEqual(e.anchorIndices,[0,5]);}
  assert.deepEqual(f.data,before);assert.deepEqual(f.regions.labels,labels);assert.ok(f.regions.candidates.every(x=>x.protected));assert.equal(hyp.regions.labels.includes(1),false);
});
test('actual linear-light raster against dark fabric is a separate digital model and preserves the dark artwork endpoint',()=>{
  const t=texture(black,blue,4,true),f=fixture(120,96,t.candidates,t.sample);
  const out=proposeV4Density(f.data,f.w,f.h,f.regions,{substrateRgb:black});
  const hyp=out.hypotheses.find(h=>h.method==='opaque-substrate');assert.ok(hyp,JSON.stringify(out));
  assert.deepEqual(hyp.removedIndices,[1,2,3,4]);assert.deepEqual(hyp.retainedIndices,[0,5]);assert.ok(hyp.evidence.some(e=>e.model==='linear-rgb-segment'));
});
test('two real color anchors can explain a repeated local mixed density but do not certify overprinted physical ink count',()=>{
  const t=texture(red,blue),f=fixture(96,84,t.candidates,t.sample);
  const out=proposeV4Density(f.data,f.w,f.h,f.regions);
  const hyp=out.hypotheses.find(h=>h.method==='opaque-overlap');assert.ok(hyp,JSON.stringify(out));
  assert.deepEqual(hyp.removedIndices,[1,2,3,4]);assert.deepEqual(hyp.retainedIndices,[0,5]);assert.equal(hyp.physicalInkCountCertified,false);
});
test('the same shade on a separately authored solid plateau is vetoed even if that whole area lacks stable labels',()=>{
  const t=texture(red,blue),f=fixture(96,84,t.candidates,(x,y)=>x>=54&&x<89&&y>=22&&y<70?[t.colors[2],255,-1]:t.sample(x,y));
  const out=proposeV4Density(f.data,f.w,f.h,f.regions);
  assert.ok(out.hypotheses.every(h=>!h.removedIndices.includes(2)));
});
test('a protected true thin line or tiny accent is not removed even when its RGB lies on an observed density segment',()=>{
  const t=texture(red,blue);t.candidates[2].kind='line';t.candidates[3].kind='accent';
  const f=fixture(96,84,t.candidates,t.sample),out=proposeV4Density(f.data,f.w,f.h,f.regions);
  assert.ok(out.hypotheses.some(h=>h.removedIndices.length>0));assert.ok(out.hypotheses.every(h=>!h.removedIndices.includes(2)&&!h.removedIndices.includes(3)));
});
test('opaque plateaus on a single broad boundary are not repeated local density',()=>{
  const t=texture(white,red),f=fixture(96,84,t.candidates,(x)=>{const j=Math.floor(x/16);return[t.colors[j],255,j];});
  const out=proposeV4Density(f.data,f.w,f.h,f.regions,{substrateRgb:white});assert.equal(out.hypotheses.length,0);
});
test('two neighboring solid endpoint regions and one anti-aliased third color cannot prove a graded density ladder',()=>{
  const colors=[red,mix(red,blue,.5),blue],f=fixture(96,84,colors.map(c=>candidate(c)),(x,y)=>{const j=(x+2*y)%3;return[colors[j],255,j];});
  assert.equal(proposeV4Density(f.data,f.w,f.h,f.regions).hypotheses.length,0);
});
test('known substrate is not sufficient when it is not present in the image; no fabricated independent cloth endpoint',()=>{
  const colors=[.2,.4,.6,.8,1].map(t=>mix(white,red,t));
  const f=fixture(120,84,colors.map(c=>candidate(c)),(x,y)=>{const j=(x+2*y)%5;return[colors[j],255,j];});
  const out=proposeV4Density(f.data,f.w,f.h,f.regions,{substrateRgb:white});
  assert.ok(out.hypotheses.every(h=>h.evidence.every(e=>!e.anchorIndices.includes(-1))));
});
test('locally observed substrate can be an endpoint hypothesis despite no explicit substrate candidate',()=>{
  const t=texture(white,red),candidates=t.candidates.slice(1),f=fixture(96,84,candidates,(x,y)=>{const [c,a,id]=t.sample(x,y);return[c,a,id-1];});
  const out=proposeV4Density(f.data,f.w,f.h,f.regions,{substrateRgb:white}),hyp=out.hypotheses.find(h=>h.method==='opaque-substrate');
  assert.ok(hyp,JSON.stringify(out)); assert.deepEqual(hyp.removedIndices,[0,1,2,3]);assert.deepEqual(hyp.retainedIndices,[4]);assert.ok(hyp.evidence.every(e=>e.anchorIndices.includes(-1)));
});
test('independent source palette alpha-linked V3 replay still recovers two inks with 100% digital coverage',()=>{
  const side=256,block=4,opacity=[255,225,199,171,141,100],data=new Uint8ClampedArray(side*side*4);
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const a=opacity[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=x<side/2?red:blue;
    data.set([...tone(c,.15+.85*a/255),a],4*(y*side+x));
  }
  const regions=extractV2Regions(data,side,side),out=proposeV4Density(data,side,side,regions),hyp=out.hypotheses.find(h=>h.method==='alpha-linked');
  assert.ok(hyp?.alphaLinked);assert.ok(hyp.removedIndices.length>=4);assert.deepEqual(hyp.alphaLinked.sourceToCandidate,hyp.sourceToCandidate);
  const checked=validateV3Hypothesis(data,side,side,regions,hyp.alphaLinked,'#ffffff',verifyV2Palette(data,side,side,regions,'#ffffff'));
  assert.equal(checked.status,'accepted',checked.reason);assert.equal(checked.reconstruction?.palette.length,2);assert.equal(checked.alternative?.coverage,100);
});
test('actual V2 region extraction of opaque replicated graded image can provide a bounded density alternative',()=>{
  const side=256,t=texture(white,red,4),f=fixture(side,side,t.candidates,t.sample),r=extractV2Regions(f.data,side,side),out=proposeV4Density(f.data,side,side,r,{substrateRgb:white});
  assert.ok(r.candidates.filter(c=>c.protected).length>2);
  const hyp=out.hypotheses.find(h=>h.method==='opaque-substrate');assert.ok(hyp,JSON.stringify({out:{...out,hypotheses:out.hypotheses.map(h=>h.removed)},candidates:r.candidates}));
  assert.ok(hyp.removedIndices.length>=2);assert.ok(hyp.retainedIndices.length<r.candidates.filter(c=>c.protected).length);
});
test('budget exhaustion and malformed input yield explicit incompleteness without mutating candidates',()=>{
  const t=texture(white,red),f=fixture(96,84,t.candidates,t.sample),labels=f.regions.labels.slice();
  const out=proposeV4Density(f.data,f.w,f.h,f.regions,{substrateRgb:white,maxWork:f.w*f.h});assert.equal(out.complete,false);assert.equal(out.reason,'work-limit');assert.deepEqual(out.hypotheses,[]);
  assert.equal(proposeV4Density(f.data,0,f.h,f.regions).reason,'invalid-input');assert.equal(proposeV4Density(f.data,f.w,f.h,{...f.regions,overflow:true}).reason,'invalid-input');
  assert.deepEqual(f.regions.labels,labels);assert.ok(f.regions.candidates.every(c=>c.protected));
});
