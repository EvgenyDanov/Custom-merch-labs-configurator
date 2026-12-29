import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {inspectScreenV5NativeGroup} from '../lib/screenV5NativeGroup';
import {renderScreenProxy,screenGroupCrop} from '../lib/export';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent} from '../../shared/prints';

const inks:V2Rgb[]=[[204,83,49],[27,78,188],[47,178,65]];
const file='12345678-4321-1234-4321-123456789abc.png';
function crc32(data:Buffer){let c=0xffffffff;for(const byte of data){c^=byte;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}return (c^0xffffffff)>>>0;}
function chunk(name:string,data=Buffer.alloc(0)){
 const t=Buffer.from(name,'ascii'),buf=Buffer.alloc(12+data.length);buf.writeUInt32BE(data.length);t.copy(buf,4);data.copy(buf,8);buf.writeUInt32BE(crc32(Buffer.concat([t,data])),8+data.length);return buf;
}
function encode(w:number,h:number,data:Uint8Array|Uint8ClampedArray){
 const head=Buffer.alloc(13);head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=6;
 const scan=Buffer.alloc(h*(w*4+1));for(let y=0;y<h;y++)Buffer.from(data.subarray(y*w*4,(y+1)*w*4)).copy(scan,y*(w*4+1)+1);
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(scan)),chunk('IEND')]);
}
function family(w:number,h:number,count:number,block=4){
 const data=new Uint8ClampedArray(w*h*4),levels=[255,225,199,171,141,100];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=levels[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=inks[Math.floor(x*count/w)],t=1-.85*(1-a/255);
  data.set([...c.map(v=>Math.round(t*v)),a],4*(y*w+x));
 }
 return data;
}
function fixture(t:TestContext,w:number,h:number,data:Uint8ClampedArray,placement:Partial<Layer>={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-native-group-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const bytes=encode(w,h,data);fs.writeFileSync(path.join(dir,file),bytes);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:80*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,...placement};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};
 return {dir,bytes,product,project,plan,l};
}
function straight(w:number,h:number,count:number,partial=false){
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const c=inks[Math.floor(x*count/w)];d.set([...c,partial?(x+3*y)%210+45:255],4*(y*w+x));
 }
 return d;
}
test('large 2-ink density PNG beyond single V4 limit is tiled and replayed through actual render',async t=>{
 const w=1152,h=1024,{dir,bytes,product,project,plan}=fixture(t,w,h,family(w,h,2));
 const before=JSON.stringify({product,project,plan}),raw=await renderScreenProxy(product,project,plan,dir);
 const r=await inspectScreenV5NativeGroup(product,project,plan,dir);
 assert.equal(r.reason,'accepted',JSON.stringify(r));const p=r.hypotheses[0]!;
 assert.equal(p.method,'native-tiles');assert.equal(r.nativeReason,'accepted');assert.ok(r.tileEvidence!.tiles.length>1&&r.tileEvidence!.overlapPixels!>0&&r.tileEvidence!.densityPixels!>0);
 assert.deepEqual(p.palette.slice().sort(),inks.slice(0,2).sort());assert.ok(p.inkWitnesses.every(k=>k.nativePurePixels>0&&k.proxyPurePixels>0&&k.proxyContributionPixels>0));
 assert.ok(p.maxAlphaError<=1&&p.maxPremultipliedError<=5);assert.equal(p.physicalInkCountCertified,false);assert.equal(r.canPrice,false);
 assert.equal(r.sourceHash,createHash('sha256').update(bytes).digest('hex'));assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
 assert.equal(JSON.stringify({product,project,plan}),before);assert.deepEqual(await renderScreenProxy(product,project,plan,dir),raw);
 t.diagnostic(`native ${w}x${h}: ${Math.round(r.elapsedMs)} ms, ${r.tileEvidence!.work} work, replay ${r.replayPixels} pixels`);
});
test('large exact straight palette preserves genuine white and rare marks at source resolution',async t=>{
 const w=1024,h=1152,data=straight(w,h,2,true);
 for(let y=350;y<780;y++)for(let x=480;x<490;x++)data.set([255,255,255,255],4*(y*w+x));
 for(let x=100;x<900;x++)data.set([...inks[2],255],4*(512*w+x));
 const {dir,product,project,plan}=fixture(t,w,h,data,{rotation:17,width:65,height:65});
 const r=await inspectScreenV5NativeGroup(product,project,plan,dir),p=r.hypotheses[0]!;
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(p.palette.slice().sort(),[...inks,[255,255,255]].sort());
 assert.ok(p.inkWitnesses.every(k=>k.nativePurePixels>0&&k.proxyPurePixels>0));
 assert.equal(r.tileEvidence!.densityPixels,0);assert.equal(p.physicalInkCountCertified,false);
});
test('actual safe-margin crop: surviving source inks accepted, fully cropped source ink cannot be counted',async t=>{
 const w=1152,h=1024,data=family(w,h,2);
 const a=fixture(t,w,h,data,{cx:25,cy:60,width:80,height:65});assert.ok(screenGroupCrop(a.product,a.project,a.plan));
 const partial=await inspectScreenV5NativeGroup(a.product,a.project,a.plan,a.dir);assert.equal(partial.reason,'accepted',JSON.stringify(partial));
 const b=fixture(t,w,h,data,{cx:0,cy:60,width:80,height:65});assert.ok(screenGroupCrop(b.product,b.project,b.plan));
 const hidden=await inspectScreenV5NativeGroup(b.product,b.project,b.plan,b.dir);
 assert.equal(hidden.reason,'accepted',JSON.stringify(hidden));assert.deepEqual(hidden.hypotheses[0].palette,[inks[1]]);
 assert.deepEqual(hidden.hypotheses[0].clippedInks?.map(c=>c.rgb),[inks[0]]);
 assert.equal(hidden.inkWitnesses?.find(i=>i.rgb.join(',')===inks[0].join(','))?.nativePurePixels,0);
});
test('limits fail closed before replay, never silently downsample or use a partial palette',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,straight(256,256,2));
 const run=(o:Parameters<typeof inspectScreenV5NativeGroup>[4])=>inspectScreenV5NativeGroup(product,project,plan,dir,o);
 for(const o of [{maxNativePixels:16},{maxNativeWork:1},{maxReplayPixels:1},{maxDiagnosticColors:1}]){
  const r=await run(o);assert.equal(r.reason,'resource-limit');assert.deepEqual(r.hypotheses,[]);
 }
 assert.equal((await run({maxTiles:0})).reason,'invalid-options');
});
test('unsupported/unsafe sources, multiple layers and mismatched native dimensions fail closed',async t=>{
 const {dir,product,project,plan,l}=fixture(t,256,256,straight(256,256,2));
 const run=(p:Project)=>inspectScreenV5NativeGroup(product,p,plan,dir);
 assert.equal((await run({...project,layers:[l,{...l,id:'other'}]})).reason,'multi-layer');
 assert.equal((await run({...project,layers:[{...l,file:'../'+file}]})).reason,'unsupported-layer');
 assert.equal((await run({...project,layers:[{...l,srcWidthPx:999}]})).reason,'dimension-mismatch');
 fs.renameSync(path.join(dir,file),path.join(dir,'source.png'));fs.symlinkSync('source.png',path.join(dir,file));
 assert.equal((await run(project)).reason,'invalid-source');
});
test('mutation after async renderer begins invalidates already-computed tiled proof',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,straight(256,256,2));
 const pending=inspectScreenV5NativeGroup(product,project,plan,dir);
 fs.writeFileSync(path.join(dir,file),encode(256,256,straight(256,256,3)));
 const r=await pending;assert.equal(r.reason,'source-changed',JSON.stringify(r));assert.deepEqual(r.hypotheses,[]);
});
test('real renderer omits strictly separated zero-contribution native pigment after plan-bound crop',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,straight(256,256,2));
 const r=await inspectScreenV5NativeGroup(product,project,{...plan,x0:plan.x0+(plan.x1-plan.x0)*.60},dir);
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.hypotheses[0].palette,[inks[1]]);
 assert.deepEqual(r.hypotheses[0].clippedInks?.map(c=>c.rgb),[inks[0]]);
});
test('oversize 4 MP uncached renderer path really replays native source and temporary masks',async t=>{
 const w=2048,h=2048,{dir,product,project,plan,bytes}=fixture(t,w,h,straight(w,h,2));
 const r=await inspectScreenV5NativeGroup(product,project,plan,dir);
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.hypotheses[0].palette.slice().sort(),inks.slice(0,2).sort());
 assert.ok(r.replayPixels!>20_000_000);assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
 t.diagnostic(`native ${w}x${h}: ${Math.round(r.elapsedMs)} ms, ${r.tileEvidence!.work} work, maxRSS ${process.resourceUsage().maxRSS} KiB`);
});

test('near-boundary native pigment cannot be omitted from a zero proxy alone',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,straight(256,256,2));
 const r=await inspectScreenV5NativeGroup(product,project,{...plan,x0:plan.x0+(plan.x1-plan.x0)*.501},dir);
 assert.equal(r.reason,'visibility-failed',JSON.stringify(r));assert.deepEqual(r.hypotheses,[]);
});
test('indexed PNG uses actual visible palette entries only with exact tRNS coverage, not unused swatches',async t=>{
 const w=256,h=256,{dir,product,project,plan}=fixture(t,w,h,straight(w,h,2));
 const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=2;header[9]=3;
 const scan=Buffer.alloc(h*(1+w/4));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const id=y<16||y>=240||x<16||x>=240?0:x<128?1:2;
  scan[y*(1+w/4)+1+Math.floor(x/4)]|=id<<(6-2*(x%4));
 }
 const bytes=Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('PLTE',Buffer.of(0,0,0,...inks[0],...inks[1],250,20,180)),chunk('tRNS',Buffer.of(0,255,80)),chunk('IDAT',deflateSync(scan)),chunk('IEND')]);
 fs.writeFileSync(path.join(dir,file),bytes);
 const r=await inspectScreenV5NativeGroup(product,project,plan,dir);
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.hypotheses[0].palette.slice().sort(),inks.slice(0,2).sort());
 assert.ok(r.hypotheses[0].inkWitnesses.every(i=>i.nativePurePixels>0&&i.proxyContributionPixels>0));assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
});
