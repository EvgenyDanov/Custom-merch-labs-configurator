import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateV3Hypothesis,type V3Hypothesis} from '../../shared/screenV3ModelSelection';
import {verifyV2Palette} from '../../shared/screenV2Reconstruction';
import type {V2Regions,V2Rgb,V2Candidate} from '../../shared/screenV2Regions';

const color=(r:number,g:number,b:number):V2Rgb=>[r,g,b];
const cand=(rgb:V2Rgb,kind:V2Candidate['kind']='region'):V2Candidate=>({rgb,corePixels:10,largestComponent:10,weight:10,protected:true,kind});
function fixture(w:number,h:number,candidates:V2Candidate[],fn:(x:number,y:number)=>{rgb:V2Rgb;alpha:number;label:number}){
  const rgba=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h);let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x,{rgb,alpha,label}=fn(x,y);rgba.set([...rgb,alpha],p*4);labels[p]=label;visibleWeight+=alpha/255;if(label>=0)stableWeight+=alpha/255;}
  return {rgba,regions:{candidates,labels,visibleWeight,stableWeight,overflow:false} as V2Regions,w,h};
}
function removal(regs:V2Regions,remove:number[]):V3Hypothesis{
  return {removed:remove.map(id=>regs.candidates[id].rgb),regions:{...regs,candidates:regs.candidates.map((c,i)=>({...c,protected:c.protected&&!remove.includes(i)})),labels:Int16Array.from(regs.labels,id=>remove.includes(id)?-1:id)},sourceToCandidate:Int16Array.from(regs.candidates,(_,i)=>remove.includes(i)?-1:i)};
}
const gradient=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>a.map((v,i)=>Math.round(v+(b[i]-v)*t)) as unknown as V2Rgb;
const red=color(190,40,50),blue=color(40,70,200),middle=gradient(red,blue,.5);

test('v3 local sparse hypothesis reconstructs the explicit mixed transition and measures both spatial scales',()=>{
  const f=fixture(42,32,[cand(red),cand(blue),cand(middle)],(x)=>x<=18?{rgb:red,alpha:255,label:0}:x>=24?{rgb:blue,alpha:255,label:1}:{rgb:gradient(red,blue,(x-18)/6),alpha:255,label:x===21?2:-1});
  const hyp=removal(f.regions,[2]),baseline=verifyV2Palette(f.rgba,f.w,f.h,f.regions,'#ffffff');
  const source=f.rgba.slice(),originalLabels=f.regions.labels.slice(),alteredLabels=hyp.regions.labels.slice(),originalMask=baseline.masks!.primary.slice();
  const result=validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,hyp,'#ffffff',baseline);
  assert.equal(result.status,'accepted',JSON.stringify(result.anchors));
  assert.equal(result.reconstruction?.palette.length,2);
  assert.ok(result.anchors[0].mixturePixels>=32);
  assert.ok(result.alternative!.spatialP95.every(e=>e<=2.5),JSON.stringify(result.alternative));
  assert.ok(result.alternative!.coverage>=99);
  assert.deepEqual(f.rgba,source);assert.deepEqual(f.regions.labels,originalLabels);assert.deepEqual(hyp.regions.labels,alteredLabels);assert.deepEqual(baseline.masks!.primary,originalMask);
});

test('v3 refuses real third flat fill even when its RGB lies exactly on a chord',()=>{
  for(const stripeWidth of [1,8]){
    const f=fixture(42,32,[cand(red),cand(blue),cand(middle)],(x)=>x<20?{rgb:red,alpha:255,label:0}:x>=20+stripeWidth?{rgb:blue,alpha:255,label:1}:{rgb:middle,alpha:255,label:2});
    const result=validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,removal(f.regions,[2]),'#ffffff');
    assert.notEqual(result.status,'accepted');
    assert.ok(result.anchors[0].witnessedPixels<result.anchors[0].labeledPixels||result.anchors[0].protectedFlatPixels>0);
  }
});

test('v3 protects real micro accents and requires injective surviving source anchors',()=>{
  const f=fixture(32,32,[cand(red),cand(blue),cand(middle,'accent')],(x,y)=>x===20&&y===12?{rgb:middle,alpha:255,label:2}:x<16?{rgb:red,alpha:255,label:0}:{rgb:blue,alpha:255,label:1});
  const r=validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,removal(f.regions,[2]),'#ffffff');assert.equal(r.status,'rejected');
  const altered=removal(f.regions,[1]);altered.sourceToCandidate![2]=0;
  assert.equal(validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,altered,'#ffffff').status,'rejected');
});

test('v3 alpha-linked density needs an actual correlated population on both scales',()=>{
  const ink=color(185,102,65),dark=gradient([0,0,0],ink,.6);
  const f=fixture(32,32,[cand(ink),cand(dark)],(x,y)=>{const a=[1,.4,.6,.8][(x+2*y)%4];return {rgb:gradient([0,0,0],ink,a),alpha:Math.round(a*255),label:a===1?0:a===.6?1:-1};});
  const result=validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,removal(f.regions,[1]),'#171717');
  assert.equal(result.status,'accepted',JSON.stringify({reason:result.reason,anchors:result.anchors,baseline:result.baseline,alternative:result.alternative}));
  assert.equal(result.reconstruction?.palette.length,1);
  assert.ok(result.anchors[0].densityPixels>=256);
  assert.ok(result.reconstruction!.masks!.secondary.some(x=>x===-3));
  const g=fixture(32,32,[cand(ink),cand(dark)],(x,y)=>{const a=[1,.4,.6,.8][(x+2*y)%4];return {rgb:gradient([0,0,0],ink,a),alpha:255,label:a===1?0:a===.6?1:-1};});
  assert.notEqual(validateV3Hypothesis(g.rgba,g.w,g.h,g.regions,removal(g.regions,[1]),'#171717').status,'accepted');
});

test('v3 close independent same-hue fills may not share one verified anchor',()=>{
  const second=color(192,45,54);const f=fixture(40,32,[cand(red),cand(second)],(x)=>x<20?{rgb:red,alpha:255,label:0}:{rgb:second,alpha:255,label:1});
  const result=validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,removal(f.regions,[1]),'#ffffff');
  assert.notEqual(result.status,'accepted');assert.ok(result.anchors[0].protectedFlatPixels>0);
});

test('v3 proposal cannot forge endpoint support at formerly unlabeled source pixels',()=>{
  const f=fixture(32,32,[cand(red),cand(blue),cand(middle)],(x)=>x<14?{rgb:red,alpha:255,label:0}:x>17?{rgb:blue,alpha:255,label:1}:{rgb:middle,alpha:255,label:x===15?2:-1});
  const hyp=removal(f.regions,[2]);hyp.regions.labels[14]=0;
  assert.equal(validateV3Hypothesis(f.rgba,f.w,f.h,f.regions,hyp,'#ffffff').status,'rejected');
});

test('v3 independent proof reconstructs genuinely alpha-linked replicated texels with actual extracted anchors',async()=>{
  const {proposeV3Density}=await import('../../shared/screenV3Density');
  const {extractV2Regions}=await import('../../shared/screenV2Regions');
  for(const block of [4,8]){
    const w=256,h=256,d=new Uint8ClampedArray(w*h*4),a:V2Rgb=[204,83,49],b:V2Rgb=[27,78,188];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const c=x<w/2?a:b,alpha=[255,225,199,171,141,100][(Math.floor(x/block)+2*Math.floor(y/block))%6];
      d.set([...c.map(v=>Math.round(v*(.15+.85*alpha/255))),alpha],(y*w+x)*4);
    }
    const original=d.slice(),regions=extractV2Regions(d,w,h),base=verifyV2Palette(d,w,h,regions,'#1b1b1b'),proposal=proposeV3Density(d,w,h,regions);
    assert.ok(proposal&&proposal.removed.length>=1);
    const result=validateV3Hypothesis(d,w,h,regions,proposal,'#1b1b1b',base);
    assert.equal(result.status,'accepted',JSON.stringify({block,reason:result.reason,anchors:result.anchors,alternative:result.alternative}));
    assert.deepEqual(result.reconstruction?.palette.map(p=>p.rgb).sort(),[a,b].sort());
    assert.equal(result.alternative?.coverage,100);assert.equal(result.alternative?.largestResidual,0);
    assert.ok(result.anchors.every(v=>v.unwitnessedLabeledPixels===0&&v.unwitnessedOtherPixels===0));assert.deepEqual(d,original);
  }
});
