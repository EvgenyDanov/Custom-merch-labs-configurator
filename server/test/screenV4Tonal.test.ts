import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV4Tonal} from '../../shared/screenV4Tonal';
import {extractV2Regions,type V2Candidate,type V2Regions,type V2Rgb} from '../../shared/screenV2Regions';

const C=(r:number,g:number,b:number):V2Rgb=>[r,g,b];
const gray=(v:number)=>C(v,v,v);
const mix=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[0,1,2].map(k=>Math.round(a[k]*(1-t)+b[k]*t)) as unknown as V2Rgb;
const lin=(c:number)=>{const a=c/255;return a<=.04045?a/12.92:((a+.055)/1.055)**2.4;};
const enc=(x:number)=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
const mixLinear=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>[0,1,2].map(k=>enc((1-t)*lin(a[k])+t*lin(b[k]))) as unknown as V2Rgb;
const candidate=(c:V2Rgb,kind:V2Candidate['kind']='region'):V2Candidate=>({rgb:c,kind,protected:true,largestComponent:20,corePixels:0,weight:0});
const diff=(a:V2Rgb,b:V2Rgb)=>Math.max(...a.map((v,k)=>Math.abs(v-b[k])));
function fixture(w:number,h:number,candidates:V2Candidate[],fn:(x:number,y:number)=>[V2Rgb,number,number]){
  const data=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h);let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,[color,a,id]=fn(x,y);data.set([...color,a],p*4);labels[p]=id;visibleWeight+=a/255;
    if(id>=0){stableWeight+=a/255;candidates[id].weight+=a/255;candidates[id].corePixels++;}
  }
  return {data,regions:{candidates,labels,visibleWeight,stableWeight,overflow:false} as V2Regions,w,h};
}
function gradient(a:V2Rgb,b:V2Rgb,w=256,linear=false){
  const fn=linear?mixLinear:mix,colors=[0,.25,.5,.75,1].map(t=>fn(a,b,t)),candidates=colors.map(c=>candidate(c));
  const sample=(x:number,_y:number):[V2Rgb,number,number]=>{const c=fn(a,b,x/(w-1));const j=colors.findIndex(t=>diff(c,t)<=2);return[c,255,j];};
  return {colors,candidates,sample};
}

test('broad single connected grayscale progression yields a local tone family and independent endpoint hypothesis, not a physical count',()=>{
  const t=gradient(gray(25),gray(220)),f=fixture(256,126,t.candidates,t.sample),before=f.data.slice(),labels=f.regions.labels.slice();
  const out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions,{substrateRgb:gray(25)}),hyp=out.hypotheses[0];
  assert.ok(hyp,JSON.stringify(out));assert.deepEqual(hyp.removedIndices,[1,2,3]);assert.deepEqual(hyp.retainedIndices,[0,4]);assert.equal(hyp.physicalInkCountCertified,false);
  assert.ok(hyp.evidence.every(e=>e.witnessedAll&&e.witnessedPixels===e.sourcePixels&&e.minDensityLevels>=9&&e.minEndpointSamples.every(x=>x>=4)&&e.gradualBoundaryFraction>=.55));
  const family=out.families.find(x=>x.witnessedIndices.length===3);assert.ok(family);assert.equal(family.hue,'neutral');assert.equal(family.substrateLikeEndpoint,true);assert.equal(family.physicalRoleAmbiguous,true);
  assert.deepEqual(f.data,before);assert.deepEqual(f.regions.labels,labels);assert.ok(f.regions.candidates.every(x=>x.protected));
});
test('observed chromatic lightening in linear RGB is a separate digital tonal hypothesis',()=>{
  const t=gradient(C(75,25,18),C(240,185,119),256,true),f=fixture(256,112,t.candidates,t.sample),out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);
  const hyp=out.hypotheses[0];assert.ok(hyp,JSON.stringify(out));assert.deepEqual(hyp.removedIndices,[1,2,3]);assert.ok(hyp.evidence.some(e=>e.model==='linear-rgb-corridor'));
});
test('separate authored same-hue solid plateau vetoes removal, even when unlabeled in an otherwise valid tonal field',()=>{
  const t=gradient(gray(25),gray(220)),f=fixture(256,126,t.candidates,(x,y)=>x>=85&&x<150&&y>=22&&y<95?[t.colors[2],255,-1]:t.sample(x,y)),out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);
  assert.ok(out.hypotheses.every(h=>!h.removedIndices.includes(2)));assert.ok(out.preservedIndices.includes(2));
  assert.ok(out.families.some(f=>f.incompleteIndices.includes(2)),JSON.stringify(out));
});
test('distinct cream artwork is not a neutral gray tone; actual black, white and cream are preserved',()=>{
  const t=gradient(gray(0),gray(255));const cream=C(239,231,207),black=gray(0),white=gray(255);t.candidates.push(candidate(cream));
  const f=fixture(256,126,t.candidates,(x,y)=>x>=80&&x<140&&y>=36&&y<92?[cream,255,5]:t.sample(x,y)),out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions,{substrateRgb:black});
  assert.ok(out.preservedIndices.includes(0)&&out.preservedIndices.includes(4)&&out.preservedIndices.includes(5));assert.ok(out.families.every(f=>!f.witnessedIndices.includes(5)));assert.ok(out.families.some(f=>f.whiteLikeEndpoint&&f.substrateLikeEndpoint&&f.physicalRoleAmbiguous));
  assert.deepEqual(f.regions.candidates[4].rgb,white);
});
test('same-hue broad discrete plateaus are not collapsed by global RGB collinearity',()=>{
  const t=gradient(C(40,20,10),C(230,110,55)),f=fixture(256,110,t.candidates,(x)=>{const j=Math.min(4,Math.floor(x/52));return[t.colors[j],255,j];}),out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);
  assert.equal(out.hypotheses.length,0);assert.equal(out.preservedIndices.length,5);
});
test('tiny true line and accent are not erased by a tonal corridor, even when exactly on its axis',()=>{
  const t=gradient(C(25,38,53),C(170,205,235));t.candidates[1].kind='line';t.candidates[3].kind='accent';
  const f=fixture(256,116,t.candidates,t.sample),out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);
  assert.ok(out.hypotheses.some(h=>h.removedIndices.includes(2)));assert.ok(out.preservedIndices.includes(1)&&out.preservedIndices.includes(3));
});
test('nonlinear multi-axis pseudo-photo field cannot be collapsed into a single hue corridor',()=>{
  const w=256,h=126;const colors=[C(30,40,120),C(220,40,120),C(30,210,120),C(220,210,120),C(125,125,120),C(125,40,120)];
  const f=fixture(w,h,colors.map(c=>candidate(c)),(x,y)=>{const c=C(Math.round(30+190*x/(w-1)),Math.round(40+170*y/(h-1)),120+Math.round(15*Math.sin(x/24)*Math.cos(y/16)));return[c,255,colors.findIndex(k=>diff(k,c)<=2)];});
  const out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);assert.equal(out.hypotheses.length,0);assert.equal(out.preservedIndices.length,6);
  assert.equal(diagnoseV4Tonal(f.data,f.w,f.h,f.regions,{photoConflict:true}).reason,'photo-conflict');
});
test('opaque black RGB is never silently removed as the fabric; white source role stays ambiguous',()=>{
  const t=gradient(gray(8),gray(245)),f=fixture(256,126,t.candidates,t.sample),out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions,{substrateRgb:gray(8)});
  assert.ok(out.hypotheses.length);assert.ok(out.preservedIndices.includes(0)&&out.preservedIndices.includes(4));
  assert.ok(out.families.some(f=>f.substrateLikeEndpoint&&f.whiteLikeEndpoint&&f.physicalRoleAmbiguous));
  const unknown=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);assert.ok(unknown.preservedIndices.includes(0));assert.ok(unknown.families.every(q=>!q.substrateLikeEndpoint));
});
test('two-stage broad gradient with local texture does not collapse an independently observed mid-hue corner',()=>{
  const w=256,corner=C(210,60,44),dark=C(35,15,10),light=C(235,180,160),colors=[dark,mix(dark,corner,.5),corner,mix(corner,light,.5),light];
  const f=fixture(w,122,colors.map(c=>candidate(c)),(x,y)=>{const t=x/(w-1),texture=Math.sin(y/7)*.012*(Math.sin(t*Math.PI)**2);const c=t<=.5?mix(dark,corner,Math.max(0,Math.min(1,t*2+texture))):mix(corner,light,Math.max(0,Math.min(1,(t-.5)*2+texture)));return[c,255,colors.findIndex(q=>diff(c,q)<=2)];});
  const out=diagnoseV4Tonal(f.data,f.w,f.h,f.regions);assert.ok(out.preservedIndices.includes(2),JSON.stringify(out));assert.ok(out.families.length>=1);
});
test('bounded actual region extractor and work-limit diagnostic',()=>{
  const t=gradient(gray(20),gray(230)),f=fixture(256,112,t.candidates,t.sample),r=extractV2Regions(f.data,f.w,f.h);
  const out=diagnoseV4Tonal(f.data,f.w,f.h,r);assert.ok(out.complete||out.reason==='work-limit');assert.ok(out.hypotheses.every(h=>!h.physicalInkCountCertified));
  const low=diagnoseV4Tonal(f.data,f.w,f.h,f.regions,{maxWork:100});assert.equal(low.complete,false);assert.equal(low.reason,'work-limit');assert.equal(low.hypotheses.length,0);
  assert.equal(diagnoseV4Tonal(f.data,0,f.h,f.regions).reason,'invalid-input');
});

test('fragmented broad tonal illustrations can report local-only families without deleting unconnected shades',()=>{
  const w=256,h=140,colors=[gray(20),gray(70),gray(125),gray(180),gray(230)];
  const f=fixture(w,h,colors.map(c=>candidate(c)),(x,y)=>{
    const band=y<44?0:y<48?-1:y<92?1:y<96?-1:2;if(band<0)return[gray(0),0,-1];
    const intervals=[[0,.46],[.23,.77],[.54,1]],t=intervals[band][0]+(intervals[band][1]-intervals[band][0])*x/(w-1),c=mix(colors[0],colors[4],t);
    return[c,255,colors.findIndex(v=>diff(v,c)<=2)];
  });
  const out=diagnoseV4Tonal(f.data,w,h,f.regions);
  assert.ok(out.families.some(f=>f.localOnlyIndices.includes(2)),JSON.stringify(out));
  assert.ok(out.families.some(f=>f.physicalRoleAmbiguous&&f.localOnlyIndices.length>0));assert.ok(out.hypotheses.every(h=>h.evidence.every(e=>!e.localOnly)));
});

test('straight alpha fringe around a witnessed broad tone does not manufacture another ink, but isolated partial marks still veto removal',()=>{
  const t=gradient(gray(25),gray(220)),w=256,h=126;
  const alphaSample=(x:number,y:number):[V2Rgb,number,number]=>{const [c,_a,j]=t.sample(x,y),a=y<3?0:y===3?64:y===4?160:y>122?0:y===122?64:y===121?160:255;return[c,a,a?j:-1];};
  const f=fixture(w,h,t.candidates,alphaSample),out=diagnoseV4Tonal(f.data,w,h,f.regions),hyp=out.hypotheses[0];
  assert.ok(hyp,JSON.stringify(out));assert.deepEqual(hyp.removedIndices,[1,2,3]);assert.ok(hyp.evidence.every(e=>e.alphaFringeWitnesses>0));
  const g=gradient(gray(25),gray(220));const isolated=fixture(w,h,g.candidates,(x,y)=>x>=180&&x<220&&y>=20&&y<55?[g.colors[2],140,-1]:alphaSample(x,y));
  const rejected=diagnoseV4Tonal(isolated.data,w,h,isolated.regions);
  assert.ok(rejected.hypotheses.every(h=>!h.removedIndices.includes(2)));assert.ok(rejected.preservedIndices.includes(2));
});
