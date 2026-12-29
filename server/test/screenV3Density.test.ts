import {test} from 'node:test';
import assert from 'node:assert/strict';
import {proposeV3Density} from '../../shared/screenV3Density';
import {verifyV2Palette} from '../../shared/screenV2Reconstruction';
import {validateV3Hypothesis} from '../../shared/screenV3ModelSelection';
import {extractV2Regions,type V2Regions,type V2Rgb,type V2Candidate} from '../../shared/screenV2Regions';
const rgb=(r:number,g:number,b:number):V2Rgb=>[r,g,b];
const anchor=rgb(204,83,49),blue=rgb(27,78,188),tone=(color:V2Rgb,t:number):V2Rgb=>color.map(v=>Math.round(v*t)) as unknown as V2Rgb;
const label=(c:V2Rgb,kind:V2Candidate['kind']='region'):V2Candidate=>({rgb:c,corePixels:0,largestComponent:0,weight:0,protected:true,kind});
function fixture(w:number,h:number,candidates:V2Candidate[],fn:(x:number,y:number)=>[V2Rgb,number,number]){
  const data=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h);let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,[color,a,id]=fn(x,y);data.set([...color,a],p*4);labels[p]=id;visibleWeight+=a/255;
    if(id>=0){stableWeight+=a/255;candidates[id].weight+=a/255;candidates[id].corePixels++;}
  }
  return {data,regions:{candidates,labels,visibleWeight,stableWeight,overflow:false} as V2Regions,w,h};
}
const levels=[255,225,199,171,141,100];
function textured(x:number,y:number,pigment:V2Rgb,corrected=.15):[V2Rgb,number]{
  const level=levels[(x+y*2)%levels.length];return [tone(pigment,corrected+(1-corrected)*level/255),level];
}
const shade=tone(anchor,.15+.85*141/255),other=tone(blue,.15+.85*141/255);
test('alpha-linked repeated texture proposes removal only with two-scale complete source-label witness',()=>{
  const f=fixture(96,84,[label(anchor),label(shade)],(x,y)=>{
    const [c,a]=textured(x,y,anchor);return [c,a,a===255?0:a===141&&x>=3&&x<93&&y>=3&&y<81?1:-1];
  });
  const before=f.data.slice(),labels=f.regions.labels.slice();
  const result=proposeV3Density(f.data,f.w,f.h,f.regions);
  assert.ok(result);assert.deepEqual(result.removed,[shade]);assert.equal(result.evidence.length,1);
  assert.equal(result.evidence[0].candidateIndex,1);assert.equal(result.evidence[0].anchorIndex,0);
  assert.ok(result.evidence[0].minCorrelation>.79);assert.ok(result.evidence[0].minLocalAnchorCount>=3);
  assert.ok(result.evidence[0].largeScale>result.evidence[0].smallScale);
  assert.equal(result.regions.candidates[0].protected,true);assert.equal(result.regions.candidates[1].protected,false);
  assert.equal(result.sourceToCandidate[1],-1);assert.equal(result.regions.labels.includes(1),false);
  for(let p=0;p<f.regions.labels.length;p++)if(f.regions.labels[p]===1){assert.equal(result.densityMask[p],0);const t:number=1-result.densityMix[p]/255;assert.ok(Math.abs(f.data[p*4]-anchor[0]*t)<=1.5);}
  assert.deepEqual(f.data,before);assert.deepEqual(f.regions.labels,labels);assert.equal(f.regions.candidates[1].protected,true);
});
test('different source inks may get independently supported local density candidates',()=>{
  const f=fixture(120,84,[label(anchor),label(shade),label(blue),label(other)],(x,y)=>{
    const left=x<60,pigment=left?anchor:blue,[c,a]=textured(x,y,pigment);
    const away=x>=4&&x<116&&Math.abs(x-60)>4&&y>=4&&y<80;
    return [c,a,a===255?(left?0:2):a===141&&away?(left?1:3):-1];
  });
  const result=proposeV3Density(f.data,f.w,f.h,f.regions);assert.ok(result);
  assert.deepEqual(result.removed,[shade,other]);assert.deepEqual(result.evidence.map(e=>e.anchorIndex),[0,2]);
});
test('a single opaque support pixel vetoes the same shade even when every surrounding patch has density proof',()=>{
  const f=fixture(96,84,[label(anchor),label(shade)],(x,y)=>{
    if(x===30&&y===30)return [shade,255,1];
    const [c,a]=textured(x,y,anchor);return [c,a,a===255?0:a===141&&x>=3&&x<93&&y>=3&&y<81?1:-1];
  });
  assert.equal(proposeV3Density(f.data,f.w,f.h,f.regions),undefined);
});
test('similarly colored flat semitransparent authored region has no local density covariance',()=>{
  const f=fixture(72,64,[label(anchor),label(shade)],(x)=>x<36?[anchor,255,0]:[shade,141,1]);
  assert.equal(proposeV3Density(f.data,f.w,f.h,f.regions),undefined);
});
test('random opacity with independent same-ray colors does not demonstrate alpha-correlated density',()=>{
  const f=fixture(96,84,[label(anchor),label(shade)],(x,y)=>{
    const a=levels[(x+y*2)%levels.length];
    // Same visible RGB on the putative shaded region despite variable alpha.
    if(a===255)return [anchor,a,0];
    const color=tone(anchor,.15+.85*141/255);
    return [color,a,1];
  });
  assert.equal(proposeV3Density(f.data,f.w,f.h,f.regions),undefined);
});
test('a density-correlated background cannot erase a separate isolated opaque or translucent foreign swatch',()=>{
  const f=fixture(100,84,[label(anchor),label(shade)],(x,y)=>{
    // A disconnected same-RGB authored patch with no local measured anchor.
    if(x>=60&&x<95&&y>=30&&y<75)return [shade,141,1];
    const [c,a]=textured(x,y,anchor);return [c,a,a===255?0:a===141&&x>=3&&x<97&&y>=3&&y<81?1:-1];
  });
  assert.equal(proposeV3Density(f.data,f.w,f.h,f.regions),undefined);
});
test('neutral white, true black and separate protected line or accent are not removal candidates',()=>{
  const f=fixture(48,48,[label(rgb(255,255,255)),label(rgb(12,12,12)),label(anchor),label(shade,'line')],(x,y)=>{
    if(x<8)return [rgb(12,12,12),120,1];if(x>40)return [rgb(255,255,255),120,0];
    const [c,a]=textured(x,y,anchor);return [c,a,a===255?2:a===141?3:-1];
  });
  assert.equal(proposeV3Density(f.data,f.w,f.h,f.regions),undefined);
});
test('invalid geometry and overflow skip without mutating input',()=>{
  const f=fixture(24,24,[label(anchor),label(shade)],(x,y)=>{const [c,a]=textured(x,y,anchor);return[c,a,a===255?0:a===141?1:-1];});
  assert.equal(proposeV3Density(f.data,0,f.h,f.regions),undefined);
  assert.equal(proposeV3Density(f.data,f.w,f.h,{...f.regions,overflow:true}),undefined);
});

test('straight-alpha samples can coexist locally with a separately witnessed darkening branch',()=>{
  const f=fixture(96,84,[label(anchor),label(shade)],(x,y)=>{
    const [c,a]=textured(x,y,anchor);
    // The same parent pigment can appear as straight RGB at some lower
    // alpha values, while others are premultiplied-like. This is measured
    // as a separate t≈1 branch, not fit by a single global regression.
    if(a<255&&(x+3*y)%5===0)return [anchor,a,-1];
    return [c,a,a===255?0:a===141&&x>=3&&x<93&&y>=3&&y<81?1:-1];
  });
  const result=proposeV3Density(f.data,f.w,f.h,f.regions);assert.ok(result);assert.deepEqual(result.removed,[shade]);
  for(let p=0;p<f.regions.labels.length;p++)if(f.data[p*4]===anchor[0]&&f.data[p*4+3]<255)assert.equal(result.densityMask[p],-1,'straight RGB must not be darkened');
});
for(const block of [4,8])test(`native V2 region extraction of ${block}px replicated density texels admits a bounded multi-scale alternative`,()=>{
  const side=256,levels=[255,225,199,171,141,100],data=new Uint8ClampedArray(side*side*4);
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const a=levels[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=x<side/2?anchor:blue;
    data.set([...tone(c,.15+.85*a/255),a],4*(y*side+x));
  }
  const regions=extractV2Regions(data,side,side),before=regions.labels.slice();
  assert.ok(regions.candidates.filter(c=>c.protected).length>2);
  const result=proposeV3Density(data,side,side,regions);assert.ok(result);assert.ok(result.removed.length>=4);
  let assignments=0;
  for(let p=0;p<regions.labels.length;p++){
    const j:number=result.densityMask[p];if(j<0)continue;assignments++;
    assert.equal(result.regions.candidates[j].protected,true);assert.ok(data[p*4+3]<240);
    const t:number=1-result.densityMix[p]/255,c:V2Rgb=result.regions.candidates[j].rgb;
    assert.ok(Math.hypot(...c.map((v:number,k:number)=>data[p*4+k]-v*t))<=12);
    const id:number=before[p];if(id>=0)assert.equal(result.regions.candidates[id].protected,false);
  }
  assert.ok(assignments>side*side*.35);assert.deepEqual(regions.labels,before);
  // The actual V2 extractor and independent V3 model-selector, not just
  // a handcrafted region list, must agree on this authored two-ink source.
  const initial=verifyV2Palette(data,side,side,regions,'#ffffff');
  const checked=validateV3Hypothesis(data,side,side,regions,result,'#ffffff',initial);
  assert.equal(checked.status,'accepted',checked.reason);assert.equal(checked.reconstruction?.palette.length,2);
  assert.equal(checked.alternative?.coverage,100);assert.ok((checked.alternative?.p95??Infinity)<=6);
});
