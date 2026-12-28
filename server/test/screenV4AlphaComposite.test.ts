import {test} from 'node:test';
import assert from 'node:assert/strict';
import {proposeV4AlphaComposite} from '../../shared/screenV4AlphaComposite';
import type {V2Rgb} from '../../shared/screenV2Regions';
const A:V2Rgb=[218,48,54],B:V2Rgb=[31,83,207],C:V2Rgb=[31,190,66];
function mix(a:number,b:number,p:V2Rgb,q:V2Rgb):[number,number,number,number]{
 const alpha=a+b-a*b,va=a*(1-b);
 return alpha?[Math.round((va*p[0]+b*q[0])/alpha),Math.round((va*p[1]+b*q[1])/alpha),Math.round((va*p[2]+b*q[2])/alpha),Math.round(alpha*255)]:[0,0,0,0];
}
function crossFixture(w=160,h=160,p=A,q=B){
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=x>=24&&x<136?.25+.55*(x-24)/111:0,b=y>=24&&y<136?.20+.60*(y-24)/111:0;
  // A depends on x and B on y, but pure continuation exists above/below
  // and to the sides. Outside both fields alpha remains zero.
  d.set(mix(a,b,p,q),4*(y*w+x));
 }
 return d;
}
test('source-over two independently varying translucent fields are recovered without alpha baking',()=>{
 const w=160,h=160,d=crossFixture(w,h),before=d.slice(),r=proposeV4AlphaComposite(d,w,h);
 assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,work:r.work}));const p=r.proposal!;
 assert.deepEqual(p.palette.slice().sort(),[A,B].sort());assert.equal(p.physicalInkCountCertified,false);assert.equal(p.validation.accepted,true);
 assert.ok(p.mixedPixels>1000&&p.straightPixels>1000);assert.ok(p.pairs.every(x=>x.crossingsSmall>0&&x.crossingsLarge>0&&x.heldoutAnchorSupport));
 for(let k=0;k<d.length/4;k++){assert.equal(p.predicted[4*k+3],d[4*k+3]);const a=p.lowerAlpha[k],b=p.upperAlpha[k];assert.ok(Math.abs(a+b-a*b-d[4*k+3]/255)<1e-6);}
 assert.deepEqual(d,before);
});
test('three true inks with separate pair crossings yield exact independently observed palette',()=>{
 const w=320,h=160,d=new Uint8ClampedArray(w*h*4),a=crossFixture(160,160,A,B),b=crossFixture(160,160,B,C);
 for(let y=0;y<h;y++){d.set(a.subarray(y*160*4,(y+1)*160*4),4*y*w);d.set(b.subarray(y*160*4,(y+1)*160*4),4*(y*w+160));}
 const r=proposeV4AlphaComposite(d,w,h);assert.equal(r.reason,'accepted',JSON.stringify(r.reason));assert.deepEqual(r.proposal!.palette.slice().sort(),[A,B,C].sort());assert.equal(r.proposal!.pairs.length,2);
});
test('simple varying straight alpha remains a single true ink, never darkened or divided',()=>{
 const w=80,h=80,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...A,20+Math.floor(x*230/w)],4*(y*w+x));
 const r=proposeV4AlphaComposite(d,w,h);assert.equal(r.reason,'straight-only');assert.deepEqual(r.proposal!.palette,[A]);assert.deepEqual(r.proposal!.predicted,d);assert.equal(r.proposal!.mixedPixels,0);
});
test('pre-mixed flat third color on a chord is not claimed as two intersecting inks',()=>{
 const w=160,h=160,d=new Uint8ClampedArray(w*h*4),other:V2Rgb=[Math.round((A[0]+B[0])/2),Math.round((A[1]+B[1])/2),Math.round((A[2]+B[2])/2)];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const c=x<55?A:x<105?other:B;
  d.set([...c,x>=55&&x<105?180:40+Math.floor(y*210/h)],4*(y*w+x));
 }
 const r=proposeV4AlphaComposite(d,w,h);
 assert.ok(!r.proposal||r.proposal.palette.length===3);
});
test('unrelated low-opacity accent cannot be erased by overlap evidence',()=>{
 const w=160,h=160,d=crossFixture(w,h);for(let y=30;y<100;y++)for(let x=40;x<44;x++)d.set([...C,12],4*(y*w+x));
 const r=proposeV4AlphaComposite(d,w,h);assert.ok(!r.proposal||r.proposal.palette.some(x=>x.join(',')===C.join(',')));
});
test('authored same-chord stripe inside a real cross-field cannot borrow unrelated crossing evidence',()=>{
 const w=160,h=160,d=crossFixture(w,h);for(let y=35;y<125;y++)d.set(mix(.45,.45,A,B),4*(y*w+80));
 const r=proposeV4AlphaComposite(d,w,h);assert.equal(r.proposal,undefined);
});
test('photo-like continuous colors and arbitrary invalid input are never certified as sparse alpha overlays',()=>{
 const w=80,h=80,d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([x*3,y*3,(x*y)%255,255],4*(y*w+x));
 assert.equal(proposeV4AlphaComposite(d,w,h).proposal,undefined);
 assert.equal(proposeV4AlphaComposite(d,w,h,{maxWork:1}).reason,'work-limit');
 assert.equal(proposeV4AlphaComposite(d,w+1,h).reason,'invalid-input');
});
test('a changing-alpha same-chord authored stripe cannot borrow perpendicular smoothness',()=>{
 const w=160,h=160,d=crossFixture(w,h);
 for(let y=35;y<125;y++){
  const a=.1+(y-35)*.001,b=.78-(y-35)*.001;
  d.set(mix(a,b,A,B),4*(y*w+80));
 }
 assert.equal(proposeV4AlphaComposite(d,w,h).proposal,undefined);
});
test('recovered densities are numerically correct for the identified encoded source-over order',()=>{
 const w=160,h=160,d=crossFixture(w,h),p=proposeV4AlphaComposite(d,w,h).proposal!;
 assert.ok(p);let e=0,n=0;
 for(let y=28;y<132;y++)for(let x=28;x<132;x++){
  const idx=y*w+x;assert.deepEqual(p.palette[p.lower[idx]],A);assert.deepEqual(p.palette[p.upper[idx]],B);
  e+=Math.abs(p.lowerAlpha[idx]-(.25+.55*(x-24)/111))+Math.abs(p.upperAlpha[idx]-(.20+.60*(y-24)/111));n++;
 }
 assert.ok(e/n<.008,'quantized raw RGBA must replay original independent densities');
});
test('the same crossing evidence works on rotated independent opacity axes',()=>{
 const w=192,h=192,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=x+y-191,v=x-y;
  const a=Math.abs(u)<72?.25+.55*(u+72)/144:0,b=Math.abs(v)<72?.20+.60*(v+72)/144:0;
  d.set(mix(a,b,A,B),4*(y*w+x));
 }
 const r=proposeV4AlphaComposite(d,w,h);assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,work:r.work}));assert.deepEqual(r.proposal!.palette.slice().sort(),[A,B].sort());
});
test('a single exact opaque authored chord accent in translucent overlap is not suppressed',()=>{
 const w=160,h=160,d=crossFixture(w,h);d.set([124,66,131,255],4*(80*w+80));
 const r=proposeV4AlphaComposite(d,w,h);assert.ok(!r.proposal||r.proposal.palette.some(c=>c.join(',')==='124,66,131'));
});
