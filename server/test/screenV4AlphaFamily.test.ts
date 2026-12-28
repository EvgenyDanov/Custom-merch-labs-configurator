import {test} from 'node:test';
import assert from 'node:assert/strict';
import {proposeV4AlphaFamily} from '../../shared/screenV4AlphaFamily';
import type {V2Rgb} from '../../shared/screenV2Regions';
const inks:V2Rgb[]=[[204,83,49],[27,78,188],[47,178,65]];
function fixture(side:number,block:number,count:number,slope:number,straight=false){
  const data=new Uint8ClampedArray(side*side*4),levels=[255,225,199,171,141,100];
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const a=levels[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=inks[Math.floor(x*count/side)],t=straight&&(Math.floor(x/block)+Math.floor(y/block))%5===0?1:1-slope*(1-a/255);
    data.set([...c.map(v=>Math.round(t*v)),a],4*(y*side+x));
  }
  return data;
}
for(const [block,count,slope] of [[2,2,.56],[4,2,.85],[8,3,.67],[12,3,.95],[16,2,.75]])test(`raw alpha family recovery at replicated scale ${block}, ${count} inks`,()=>{
  const d=fixture(256,block,count,slope),old=d.slice(),r=proposeV4AlphaFamily(d,256,256);
  assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,work:r.work}));assert.deepEqual(r.proposal?.palette.slice().sort(),inks.slice(0,count).sort());
  assert.equal(r.proposal?.physicalInkCountCertified,false);assert.equal(r.proposal?.validation.accepted,true);
  assert.ok(Math.abs((r.proposal?.coverage.reduce((a,b)=>a+b,0)??0)-100)<1e-8);
  assert.ok(r.proposal!.densityPixels>0);assert.deepEqual(d,old);
  for(let i=3;i<d.length;i+=4)assert.equal(r.proposal!.predicted[i],d[i]);
});
test('mixed straight-alpha and radial branches retain two real measured anchors',()=>{
  const d=fixture(256,4,2,.85,true),r=proposeV4AlphaFamily(d,256,256);
  assert.equal(r.reason,'accepted');assert.equal(r.proposal?.palette.length,2);
  assert.ok(r.proposal!.straightPixels>15000&&r.proposal!.densityPixels>15000);
});
test('unrelated stable low-opacity green accent cannot vanish from two-ink claim',()=>{
  const d=fixture(256,4,2,.85);
  for(let y=23;y<113;y++)for(let x=25;x<33;x++)d.set([26,230,30,15],4*(y*256+x));
  assert.equal(proposeV4AlphaFamily(d,256,256).proposal,undefined);
});
test('single opaque independent same-hue shade is never silently folded into a density anchor',()=>{
  const d=fixture(256,4,2,.85);d.set([100,41,24,255],4*(23*256+41));
  const r=proposeV4AlphaFamily(d,256,256);
  if(r.proposal)assert.ok(r.proposal.palette.some(c=>c[0]===100&&c[1]===41&&c[2]===24));
});
test('independent same-radial low-opacity authored line vetoes a weak texture inference',()=>{
  const d=fixture(256,4,2,.85),alpha=100,t=1-.85*(1-alpha/255);
  for(let y=20;y<100;y++)d.set([...inks[0].map(v=>Math.round(t*v)),alpha],4*(y*256+41));
  const r=proposeV4AlphaFamily(d,256,256);assert.equal(r.proposal,undefined);
});
test('invalid inputs/budget, photo-like many opaque anchors and mere straight opacity cannot certify density',()=>{
  assert.equal(proposeV4AlphaFamily(new Uint8Array(),4,4).reason,'invalid-input');
  assert.equal(proposeV4AlphaFamily(fixture(64,2,2,.85),64,64,{maxWork:1}).reason,'work-limit');
  const d=new Uint8Array(64*64*4);for(let p=0;p<64*64;p++)d.set([p%256,Math.floor(p/256),42,255],4*p);
  assert.equal(proposeV4AlphaFamily(d,64,64).reason,'anchor-limit');
  assert.equal(proposeV4AlphaFamily(fixture(64,2,2,0),64,64).reason,'no-density-evidence');
});
test('a detached same-ray translucent mark inside local texture context remains unconfirmed',()=>{
  const d=fixture(256,4,2,.85),alpha=100,t=1-.85*(1-alpha/255);
  for(let y=50;y<60;y++)for(let x=50;x<60;x++)d.set([0,0,0,0],4*(y*256+x));
  for(let y=53;y<57;y++)for(let x=53;x<57;x++)d.set([...inks[0].map(v=>Math.round(t*v)),alpha],4*(y*256+x));
  assert.equal(proposeV4AlphaFamily(d,256,256).proposal,undefined);
});
