import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyV2Palette,v2LocalSeedMasks} from '../../shared/screenV2Reconstruction';
import type {V2Rgb,V2Candidate,V2Regions} from '../../shared/screenV2Regions';

const candidate=(rgb:V2Rgb,weight=1,kind:V2Candidate['kind']='region',independent=true):V2Candidate=>({rgb,corePixels:Math.round(weight),largestComponent:Math.round(weight),weight,protected:independent,kind});
function fixture(w:number,h:number,fn:(x:number,y:number)=>{rgb:V2Rgb;alpha?:number;label?:number},candidates:V2Candidate[]){
  const rgba=new Uint8ClampedArray(w*h*4),labels=new Int16Array(w*h).fill(-1);
  let visibleWeight=0,stableWeight=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,{rgb,alpha=255,label=-1}=fn(x,y);rgba.set([...rgb,alpha],p*4);labels[p]=label;visibleWeight+=alpha/255;if(label>=0)stableWeight+=alpha/255;
  }
  const regions:V2Regions={candidates,labels,visibleWeight,stableWeight,overflow:false};return {rgba,regions};
}
const ink1:V2Rgb=[48,91,36],ink2:V2Rgb=[111,154,61],accent:V2Rgb=[180,23,36];

test('v2 reconstruction protects independent close swatches, small accents, original alpha and RGB',()=>{
  const tiny=candidate(accent,1,'accent'),w=60,h=45;
  const {rgba,regions}=fixture(w,h,(x,y)=>x===20&&y===20?{rgb:accent,label:2}:x<3||y<3?{rgb:[4,240,240],alpha:0}:x<30?{rgb:ink1,label:0}:{rgb:ink2,alpha:y>=40?100:255,label:1},[candidate(ink1,1000),candidate(ink2,1000),tiny]);
  const source=rgba.slice(),labels=regions.labels.slice();
  const a=verifyV2Palette(rgba,w,h,regions,'#ffffff');
  assert.equal(a.accepted,true,a.reason);assert.equal(a.modeledCoverage,100);assert.equal(a.p95Error,0);
  assert.deepEqual(a.palette.map(i=>i.rgb),[ink1,ink2,accent]);assert.equal(a.palette[2].weight,1);
  assert.equal(a.masks!.primary[20*w+20],2);assert.equal(a.masks!.primary[0],-1);
  assert.ok(Math.abs(a.palette.reduce((sum,c)=>sum+c.weight,0)-regions.visibleWeight)<1e-5);
  assert.deepEqual(source,rgba);assert.deepEqual(labels,regions.labels);
});

test('v2 reconstruction explains local mixed edges without promoting their weak color bins',()=>{
  const a:V2Rgb=[15,18,20],b:V2Rgb=[80,180,220],w=60,h=45;
  const blend=(v:number):V2Rgb=>[0,1,2].map(j=>Math.round(a[j]*(1-v)+b[j]*v)) as unknown as V2Rgb;
  const {rgba,regions}=fixture(w,h,(x)=>x<28?{rgb:a,label:0}:x>32?{rgb:b,label:1}:{rgb:blend((x-27)/6)},[candidate(a,1000),candidate(b,1000),candidate(blend(.5),200,'region',false)]);
  const q=verifyV2Palette(rgba,w,h,regions,'#ffffff');
  assert.equal(q.accepted,true,q.reason);assert.equal(q.palette.length,2);
  assert.ok(q.tonalCoverage>2);assert.ok(q.masks!.secondary[30+w*20]>=0);assert.ok(q.p95Error<=2);
});

test('v2 reconstruction will not merge a broad flat independent color solely because it lies on the display chord',()=>{
  const a:V2Rgb=[10,20,30],b:V2Rgb=[210,220,230],third:V2Rgb=[100,110,120],w=100,h=50;
  const {rgba,regions}=fixture(w,h,(x)=>x<42?{rgb:a,label:0}:x>58?{rgb:b,label:1}:{rgb:third},[candidate(a,2000),candidate(b,2000),candidate(third,300,'region',false)]);
  const q=verifyV2Palette(rgba,w,h,regions,'#ffffff');
  assert.equal(q.accepted,false);assert.ok(q.residualLargest>=500);
  const r={...regions,candidates:[...regions.candidates.slice(0,2),candidate(third,300)]};
  const accepted=verifyV2Palette(rgba,w,h,r,'#ffffff');assert.equal(accepted.accepted,true,accepted.reason);assert.equal(accepted.palette.length,3);
});

test('v2 reconstruction rejects a tiny unmodelled accent and unexplainable coherent photo-like color variation',()=>{
  const w=100,h=100;
  const {rgba,regions}=fixture(w,h,(x,y)=>x===50&&y===50?{rgb:accent}:{rgb:ink1,label:0},[candidate(ink1,9999)]);
  const q=verifyV2Palette(rgba,w,h,regions,'#ffffff');assert.equal(q.accepted,false);assert.equal(q.unexplainedAccent,true);
  const photo=fixture(w,h,(x,y)=>x<15?{rgb:ink1,label:0}:x>85?{rgb:ink2,label:1}:{rgb:[30+x*2,30+y*2,155-y]},[candidate(ink1,1500),candidate(ink2,1500)]);
  const p=verifyV2Palette(photo.rgba,w,h,photo.regions,'#ffffff');assert.equal(p.accepted,false);assert.ok(p.residualLargest>100);
});

test('v2 reconstruction respects dark substrate: opaque white remains independently protected; unanchored white cannot vanish as background',()=>{
  const white:V2Rgb=[255,255,255],w=60,h=60;
  const {rgba,regions}=fixture(w,h,(x,y)=>x<20&&y<20?{rgb:white,label:1}:{rgb:ink1,label:0},[candidate(ink1,3200),candidate(white,400)]);
  const q=verifyV2Palette(rgba,w,h,regions,'#191919');assert.equal(q.accepted,true,q.reason);assert.deepEqual(q.palette.map(i=>i.rgb),[ink1,white]);
  const weak={...regions,candidates:regions.candidates.slice(0,1)};
  const p=verifyV2Palette(rgba,w,h,weak,'#191919');assert.equal(p.accepted,false);assert.ok(p.residualLargest>100);
});

test('v2 reconstruction has explicit bounded and malformed-data failure paths',()=>{
  const {rgba,regions}=fixture(12,12,()=>({rgb:ink1,label:0}),[candidate(ink1,144)]);
  assert.equal(verifyV2Palette(rgba,12,12,{...regions,overflow:true},'#ffffff').accepted,false);
  assert.equal(verifyV2Palette(rgba,12,12,{...regions,labels:new Int16Array(0)},'#ffffff').accepted,false);
  assert.equal(verifyV2Palette(rgba,12,12,regions,'invalid').accepted,false);
  assert.equal(verifyV2Palette(rgba,12,12,{...regions,candidates:[candidate(ink1,144,'region',false)]},'#ffffff').accepted,false);
});

test('v2 reconstruction handles heterogeneous opaque antialias fringe but does not erase a foreign saturated boundary mark',()=>{
  const w=100,h=100,black:V2Rgb=[0,0,0];
  const colorAt=(x:number,y:number,mark=false):{rgb:V2Rgb;alpha?:number;label?:number}=>{
    if(x<8||y<8||x>=92||y>=92)return {rgb:[255,255,255],alpha:0};
    if(mark&&x===8&&y===42)return {rgb:[240,20,45]};
    const edge=Math.min(x-8,y-8,91-x,91-y);
    if(edge===0){const value=30+(x*19+y*13)%190;return {rgb:[value,Math.min(255,value+5),Math.max(0,value-5)]};}
    if(edge<3)return {rgb:black,label:1};
    return {rgb:ink1,label:0};
  };
  const anchors=[candidate(ink1,6000),candidate(black,500,'line')];
  const plain=fixture(w,h,(x,y)=>colorAt(x,y),anchors);
  const verified=verifyV2Palette(plain.rgba,w,h,plain.regions,'#ffffff');
  assert.equal(verified.accepted,true,verified.reason);assert.equal(verified.palette.length,2);
  const marked=fixture(w,h,(x,y)=>colorAt(x,y,true),anchors);
  const guarded=verifyV2Palette(marked.rgba,w,h,marked.regions,'#ffffff');
  assert.equal(guarded.accepted,false);assert.equal(guarded.unexplainedAccent,true);
});

test('v2 reconstruction certifies alpha-linked pigment density without inventing dark ink; opaque dark accents remain independent',()=>{
  const w=128,h=96,red:V2Rgb=[170,30,18],green:V2Rgb=[10,105,73],cream:V2Rgb=[203,182,132],inks=[red,green,cream];
  const random=(x:number,y:number)=>{let n=Math.imul(x+12345,0x45d9f3b)^Math.imul(y+56789,0x119de1f3);n=Math.imul(n^(n>>>16),0x45d9f3b);return (n>>>0)%10;};
  const base=(x:number,y:number):{rgb:V2Rgb;alpha:number;label?:number}=>{
    const id=Math.min(2,Math.floor(3*x/w)),rgb=inks[id],n=random(x,y);
    // In addition to intact pigment samples, encode several varying levels
    // of premultiplied-like coverage. This is NOT a second opaque ink.
    const alpha=n<4?255:[70,100,130,165,200,230][n-4],t=alpha/255;
    return {rgb:rgb.map(v=>Math.round(v*t)) as unknown as V2Rgb,alpha,label:alpha===255?id:-1};
  };
  const candidates=inks.map(c=>candidate(c,3500));
  const source=fixture(w,h,base,candidates),q=verifyV2Palette(source.rgba,w,h,source.regions,'#ffffff');
  assert.equal(q.accepted,true,q.reason);assert.equal(q.palette.length,3);assert.ok((q.densityCoverage??0)>10);
  assert.ok(q.masks!.secondary.some(i=>i===-3));
  // One fully opaque, substantially darker on-axis pixel lies in the same
  // noisy pigment field. It is not a partially premultiplied sample.
  const dark:V2Rgb=[70,12,8];
  const marked=fixture(w,h,(x,y)=>x===20&&y===35?{rgb:dark,alpha:255}:base(x,y),candidates);
  const rejected=verifyV2Palette(marked.rgba,w,h,marked.regions,'#ffffff');assert.equal(rejected.accepted,false);assert.equal(rejected.unexplainedAccent,true);
  const retained=fixture(w,h,(x,y)=>x===20&&y===35?{rgb:dark,alpha:255,label:3}:base(x,y),[...candidates,candidate(dark,1,'accent')]);
  const safe=verifyV2Palette(retained.rgba,w,h,retained.regions,'#ffffff');assert.equal(safe.accepted,true,safe.reason);assert.equal(safe.palette.length,4);assert.equal(safe.masks!.primary[35*w+20],3);
});

test('v2 fast bitmask dilation matches direct rectangular neighborhood at all clipped edges and 32-bit mask indices',()=>{
  let rng=0x9387ba1;
  for(let w=1;w<=25;w++)for(let h=1;h<=25;h++){
    const seeds=new Uint32Array(w*h),expected=new Uint32Array(w*h);
    for(let p=0;p<seeds.length;p++){
      rng=(Math.imul(rng,1664525)+1013904223)|0;
      // Sparse so edge leaks are observable rather than hidden by saturation.
      if((rng>>>24)%7===0)seeds[p]=1<<((rng>>>12)%32);
    }
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      for(let yy=Math.max(0,y-5);yy<=Math.min(h-1,y+5);yy++)for(let xx=Math.max(0,x-5);xx<=Math.min(w-1,x+5);xx++)expected[y*w+x]|=seeds[yy*w+xx];
    }
    assert.deepEqual(v2LocalSeedMasks(seeds,w,h),expected,`dimensions ${w} x ${h}`);
  }
});

test('virtual white is a dark plastisol edge endpoint only, not a discharge or water ink',()=>{
 const w=60,h=60,ink:V2Rgb=[175,23,37],white:V2Rgb=[255,255,255],edge:V2Rgb=[215,139,146];
 const f=fixture(w,h,(x,y)=>x<5||x>=55||y<5||y>=55?{rgb:white,alpha:0}:x===5||x===54||y===5||y===54?{rgb:edge,alpha:240}:{rgb:ink,label:0},[candidate(ink,2200)]);
 const p=verifyV2Palette(f.rgba,w,h,f.regions,'#191919','plastisol');
 assert.equal(p.accepted,true,p.reason);assert.deepEqual(p.masks!.background,white);
 assert.equal(p.masks!.secondary[5+30*w],-2);
 const d=verifyV2Palette(f.rgba,w,h,f.regions,'#191919','discharge');
 assert.equal(d.accepted,false,d.reason);assert.deepEqual(d.masks!.background,[25,25,25]);
 assert.notEqual(d.masks!.secondary[5+30*w],-2);
 const water=verifyV2Palette(f.rgba,w,h,f.regions,'#eeeeee','water');
 assert.deepEqual(water.masks!.background,[238,238,238]);
 const bright=verifyV2Palette(f.rgba,w,h,f.regions,'#ffffff','plastisol');
 assert.deepEqual(bright.masks!.background,white);
 const authored=fixture(w,h,(x)=>x<30?{rgb:white,label:1}:{rgb:ink,label:0},[candidate(ink,1800),candidate(white,1800)]);
 const dWhite=verifyV2Palette(authored.rgba,w,h,authored.regions,'#191919','discharge');
 assert.equal(dWhite.accepted,true,dWhite.reason);assert.deepEqual(dWhite.palette.map(c=>c.rgb),[ink,white]);
});
