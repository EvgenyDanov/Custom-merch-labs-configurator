import {test} from 'node:test';
import assert from 'node:assert/strict';
import {proposeV4NativeTiles} from '../../shared/screenV4NativeTiles';
import type {V2Rgb} from '../../shared/screenV2Regions';
const inks:V2Rgb[]=[[204,83,49],[27,78,188],[47,178,65]];
function texture(w:number,h:number,count:number,block=4){
 const d=new Uint8ClampedArray(w*h*4),levels=[255,225,199,171,141,100];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=levels[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=inks[Math.floor(x*count/w)];
  d.set([...c.map(v=>Math.round(v*(.15+.85*a/255))),a],4*(y*w+x));
 }
 return d;
}
test('exact tiled native proof handles a 2-ink source larger than one alpha-family call',()=>{
 const w=1152,h=1024,d=texture(w,h,2),before=d.slice(),r=proposeV4NativeTiles(d,w,h);
 assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,conflict:r.conflict,tiles:r.tiles.map(t=>[t.kind,t.reason,t.expanded])}));const p=r.proposal!;
 assert.deepEqual(p.palette.slice().sort(),inks.slice(0,2).sort());assert.equal(p.nativeResampling,false);assert.equal(p.physicalInkCountCertified,false);
 assert.equal(p.tiles.reduce((a,t)=>a+t.centralVisiblePixels,0),w*h);assert.ok(p.overlapPixels>0);assert.ok(p.densityPixels>0);
 assert.ok(Math.abs(p.coverage.reduce((a,b)=>a+b,0)-100)<1e-8);assert.deepEqual(d,before);
 for(let i=3;i<d.length;i+=4)assert.equal(p.predicted[i],d[i]);
});
test('three independent native pigments survive multiple overlapping tiles with measured union',()=>{
 const w=1024,h=1152,d=texture(w,h,3),r=proposeV4NativeTiles(d,w,h);
 assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,conflict:r.conflict,tiles:r.tiles.map(t=>[t.kind,t.reason])}));assert.deepEqual(r.proposal!.palette.slice().sort(),inks.slice().sort());assert.ok(r.proposal!.tiles.length>1);
 assert.ok(r.proposal!.coverage.every(v=>v>30&&v<37));
});
test('straight partial-color and empty tiles preserve all raw bytes including hidden RGB',()=>{
 const w=640,h=384,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=4*(y*w+x);
  if(x>=24&&x<210&&y>=10&&y<120)d.set([...inks[0],(x+y)%240+15],p);
  else if(x>=350&&x<550&&y>=250&&y<350)d.set([...inks[1],80],p);
  else d.set([x%256,y%256,99,0],p);
 }
 const r=proposeV4NativeTiles(d,w,h,{coreSide:128,halo:32});assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,tiles:r.tiles.map(t=>[t.kind,t.reason])}));const p=r.proposal!;
 assert.ok(p.tiles.some(t=>t.kind==='empty'));assert.ok(p.tiles.some(t=>t.kind==='straight'));assert.equal(p.densityPixels,0);assert.deepEqual(p.predicted,d);
 assert.deepEqual(p.palette.slice().sort(),inks.slice(0,2).sort());
});
test('rare actual opaque line and single-pixel mark across exact native seams are never lost',()=>{
 const w=640,h=384,d=texture(w,h,2),line:V2Rgb=[47,178,65],dot:V2Rgb=[250,20,180];
 for(let x=260;x<390;x++)d.set([...line,255],4*(128*w+x));
 d.set([...dot,255],4*(256*w+256));
 const r=proposeV4NativeTiles(d,w,h,{coreSide:128,halo:64});assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,conflict:r.conflict,tiles:r.tiles.map(t=>[t.kind,t.reason,t.core])}));
 const p=r.proposal!;assert.deepEqual(p.palette.slice().sort(),[...inks.slice(0,2),line,dot].sort());assert.ok(p.overlapPixels>0);
 for(let x=260;x<390;x++)assert.deepEqual(p.palette[p.assignments[128*w+x]],line);
 assert.deepEqual(p.palette[p.assignments[256*w+256]],dot);
});
test('unsupported visible tile, work caps and tile count fail closed with no partial palette',()=>{
 const w=512,h=384,d=texture(w,h,2);
 for(let y=70;y<170;y++)for(let x=95;x<105;x++)d.set([26,230,30,15],4*(y*w+x));
 const r=proposeV4NativeTiles(d,w,h,{coreSide:128,halo:64});assert.equal(r.reason,'tile-unresolved');assert.equal(r.proposal,undefined);assert.ok(r.tiles.some(t=>t.kind==='unresolved'));
 assert.equal(proposeV4NativeTiles(d,w,h,{maxWork:1}).reason,'work-limit');
 assert.equal(proposeV4NativeTiles(d,w,h,{coreSide:128,maxTiles:1}).reason,'resource-limit');
 assert.equal(proposeV4NativeTiles(new Uint8Array(4),1,1).reason,'empty-source');
 assert.equal(proposeV4NativeTiles(d,w+1,h).reason,'invalid-input');
});
test('a coherent low-alpha straight line crossing a tile seam and cropped one-pixel opaque mark keep their own ink',()=>{
 const w=256,h=192,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...inks[0],255],4*(y*w+x));
 for(let x=80;x<176;x++)d.set([...inks[2],15],4*(77*w+x));
 const r=proposeV4NativeTiles(d,w,h,{coreSide:128,halo:32});assert.equal(r.reason,'accepted');const p=r.proposal!;
 assert.deepEqual(p.palette.slice().sort(),[inks[0],inks[2]].sort());assert.ok(p.haloIdentityPixels>=p.overlapPixels&&p.overlapPixels>0);assert.deepEqual(p.predicted,d);
 const e=proposeV4NativeTiles(Uint8Array.of(250,20,180,255),1,1);assert.equal(e.reason,'accepted');assert.deepEqual(e.proposal!.palette,[[250,20,180]]);
});
test('partial-only opacity ladder with no actual opaque pigment anchor does not become a many-ink straight claim',()=>{
 const w=128,h=128,d=new Uint8ClampedArray(w*h*4),levels=[100,130,160,190,220];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const a=levels[(Math.floor(x/4)+Math.floor(y/4))%levels.length];d.set([...inks[0].map(v=>Math.round(v*a/255)),a],4*(y*w+x));}
 const r=proposeV4NativeTiles(d,w,h,{coreSide:128,halo:32});assert.equal(r.reason,'tile-unresolved');assert.equal(r.proposal,undefined);
});
test('incompatible quantized predictions on a true overlapping interior cause explicit rejection, never seam averaging',()=>{
 const w=368,h=255,d=texture(w,h,2,12),r=proposeV4NativeTiles(d,w,h,{coreSide:129,halo:49});
 assert.equal(r.reason,'overlap-conflict');assert.equal(r.proposal,undefined);assert.equal(r.conflict?.reason,'rgba');
 assert.deepEqual(r.conflict?.first,r.conflict?.second); // exact pigment agrees; byte replay does not
 assert.ok(r.tiles.every(t=>t.kind==='alpha-family'&&t.validation?.accepted));
});
