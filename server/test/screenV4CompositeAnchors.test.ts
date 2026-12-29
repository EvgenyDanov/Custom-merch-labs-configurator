import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV4CompositeAnchors} from '../../shared/screenV4CompositeAnchors';
const w=160,h=160,A=[218,48,54],B=[31,83,207],C=[31,190,66];
function fixture(coarse=false,three=false){
 const data=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const t=(v:number)=>coarse?Math.floor(v/6)*6:v;
  const a=x>=24&&x<136?.25+.55*t(x-24)/111:0;
  const b=y>=24&&y<136?.2+.6*t(y-24)/111:0;
  const c=three&&x+y>=126&&x+y<190?.18+.4*t(x+y-126)/63:0;
  let q=0,r=[0,0,0];for(const [ink,alpha] of [[A,a],[B,b],[C,c]] as [number[],number][]){r=r.map((v,k)=>v*(1-alpha)+ink[k]*alpha);q=q*(1-alpha)+alpha;}
  const i=4*(y*w+x);if(q){data.set([...r.map(v=>v/q),255*q],i);}
 }
 return data;
}
test('two actual transparent endpoints and independent opacity fields',()=>{
 const d=diagnoseV4CompositeAnchors(fixture(),w,h);
 assert.equal(d.reason,'accepted',JSON.stringify({reason:d.reason,colors:d.candidatePalette,ev:d.mixEvidence}));
 assert.equal(d.candidatePalette.length,2);assert.ok(d.proposal!.mixedPixels>10000);assert.equal(d.physicalInkCountCertified,false);assert.equal(d.proposal!.validation.alphaMatches,true);
});
test('coarse plateaus do not automatically become extra inks',()=>{
 const d=diagnoseV4CompositeAnchors(fixture(true),w,h);
 assert.equal(d.candidatePalette.length,2,JSON.stringify({reason:d.reason,p:d.candidatePalette}));assert.equal(d.reason,'accepted',JSON.stringify(d.mixEvidence));assert.equal(d.proposal!.validation.accepted,true);
});
test('third independent low-alpha chord mark never silently erased',()=>{
 const data=fixture(true),chord=A.map((v,k)=>Math.round((v+B[k])/2));
 for(let y=45;y<97;y++)for(let x=50;x<52;x++)data.set([...chord,41],4*(y*w+x));
 const d=diagnoseV4CompositeAnchors(data,w,h);
 assert.ok(d.reason!=='accepted'||d.candidatePalette.some(v=>v.every((c,k)=>c===chord[k])));assert.equal(d.physicalInkCountCertified,false);
});
test('unrelated isolated premixed flat cannot certify two original layers',()=>{
 const data=fixture(true),chord=A.map((v,k)=>Math.round((v+B[k])/2));
 for(let y=0;y<16;y++)for(let x=0;x<16;x++)data.set([...chord,127],4*(y*w+x));
 const d=diagnoseV4CompositeAnchors(data,w,h);
 assert.ok(d.reason!=='accepted'||d.candidatePalette.some(v=>v.every((c,k)=>c===chord[k])));assert.equal(d.physicalInkCountCertified,false);
});
test('bounded incomplete work never returns a proposal',()=>{const d=diagnoseV4CompositeAnchors(fixture(),w,h,{maxWork:100});assert.equal(d.reason,'work-limit');assert.equal(d.complete,false);assert.equal(d.proposal,undefined);});
test('pure flat ink does not require an invented density decomposition',()=>{const data=new Uint8Array(32*32*4);for(let i=0;i<32*32;i++)data.set([40,80,40,255],i*4);const d=diagnoseV4CompositeAnchors(data,32,32);assert.equal(d.reason,'straight-only');assert.equal(d.candidatePalette.length,1);assert.equal(d.proposal,undefined);});
test('three actual intersecting fields admit conditional premultiplied weights with exact alpha',()=>{
 const data=fixture(false,true),d=diagnoseV4CompositeAnchors(data,w,h);
 assert.equal(d.reason,'accepted');assert.equal(d.candidatePalette.length,3);assert.equal(d.physicalInkCountCertified,false);
 const p=d.proposal!;assert.ok(p.triplePixels>6000);assert.equal(p.validation.alphaMatches,true);
 for(let i=0;i<w*h;i++){let a=0,pre=[0,0,0];for(let j=0;j<3;j++){const k=p.indices[j][i];if(k<0)continue;const op=p.opacities[j][i];pre=pre.map((v,l)=>v*(1-op)+op*p.palette[k][l]);a=a*(1-op)+op;}
  assert.ok(Math.abs(a*255-data[i*4+3])<.001);if(a)for(let k=0;k<3;k++)assert.ok(Math.abs(pre[k]/a-data[i*4+k])<=2.1);
 }
});
