import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {inspectScreenV5GlobalDensityGroup} from '../lib/screenV5GlobalDensityGroup';
import {proposeV4NativeTiles} from '../../shared/screenV4NativeTiles';
import {renderScreenProxy,screenGroupCrop} from '../lib/export';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
const file='12345678-4321-1234-4321-123456789abc.png',palette=[[208,78,43],[34,112,199]] as const,levels=[230,203,176,149,122,95];
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Uint8Array){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;}
function encode(d:Uint8Array,w:number,h:number,profile=false){const row=4*w,scan=Buffer.alloc(h*(row+1)),header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;for(let y=0;y<h;y++)scan.set(d.subarray(y*row,(y+1)*row),y*(row+1)+1);const gamma=Buffer.alloc(4);gamma.writeUInt32BE(100000);return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),...(profile?[chunk('gAMA',gamma)]:[]),chunk('IDAT',deflateSync(scan,{level:1})),chunk('IEND',new Uint8Array(0))]);}
function data(w:number,h:number,slope=.85,extra?:(d:Uint8Array)=>void){const d=new Uint8Array(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const c=palette[x<w/2?0:1],a=x<8||x>=w-8?255:levels[(Math.floor(x/4)+2*Math.floor(y/4))%6],tone=1-slope*(1-a/255),i=4*(y*w+x);d[i]=Math.round(tone*c[0]);d[i+1]=Math.round(tone*c[1]);d[i+2]=Math.round(tone*c[2]);d[i+3]=a;}extra?.(d);return d;}
function fixture(t:TestContext,w:number,h:number,d:Uint8Array,placement:Partial<Layer>={},profile=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-global-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const bytes=encode(d,w,h,profile);fs.writeFileSync(path.join(dir,file),bytes);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:75,height:75*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,...placement};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};return {dir,bytes,product,project,plan,l};
}
function inspect(f:ReturnType<typeof fixture>,o?:Parameters<typeof inspectScreenV5GlobalDensityGroup>[4]){return inspectScreenV5GlobalDensityGroup(f.product,f.project,f.plan,f.dir,o);}
test('large global density survives genuine native source and rotated production proxy, though local tiles lack endpoints',async t=>{
 const w=1152,h=1024,d=data(w,h),f=fixture(t,w,h,d,{rotation:17});assert.notEqual(proposeV4NativeTiles(d,w,h).reason,'accepted');const before=JSON.stringify([f.product,f.project,f.plan]);const raw=await renderScreenProxy(f.product,f.project,f.plan,f.dir);
 const r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.palette,palette);assert.equal(r.nativeReason,'accepted');assert.ok(r.densityPixels!>1_000_000);assert.equal(r.renderPasses,4);assert.ok(r.witnesses.every(s=>s.nativeOpaquePixels>0&&s.proxyPurePixels>0&&s.proxyMass>0));assert.ok(r.maxAlphaError!<=1&&r.maxPremultipliedError!<=5&&r.maxContributionAlphaError!<=2+r.palette.length);assert.equal(r.sourceHash,createHash('sha256').update(f.bytes).digest('hex'));assert.equal(r.physicalInkCountCertified,false);assert.equal(r.canPrice,false);assert.equal(JSON.stringify([f.product,f.project,f.plan]),before);assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),f.bytes);assert.deepEqual(await renderScreenProxy(f.product,f.project,f.plan,f.dir),raw);
 t.diagnostic(JSON.stringify({elapsedMs:r.elapsedMs,nativeWork:r.work,nativePixels:w*h,passes:r.renderPasses,proxy:r.proxyDimensions,maxAlpha:r.maxAlphaError,maxRgb:r.maxPremultipliedError,meanRgb:r.meanPremultipliedError,conservation:r.maxContributionAlphaError,processPeakRssKiB:process.resourceUsage().maxRSS}));
});
test('independent opaque third ink and white anchor remain in globally fitted family',async t=>{
 const w=256,h=256,d=data(w,h,.85,a=>{for(let y=50;y<82;y++)for(let x=70;x<105;x++)a.set([40,200,75,255],4*(y*w+x));for(let y=170;y<205;y++)for(let x=150;x<195;x++)a.set([255,255,255,255],4*(y*w+x));});const f=fixture(t,w,h,d),r=await inspect(f);assert.equal(r.reason,'accepted',JSON.stringify(r));assert.deepEqual(r.palette,[[208,78,43],[34,112,199],[40,200,75],[255,255,255]]);assert.equal(r.renderPasses,6);assert.ok(r.witnesses.every(x=>x.nativeOpaquePixels&&x.proxyPurePixels));assert.equal((await inspect(f,{maxColors:3})).reason,'palette-limit');
});
test('partially cropped or invalid-plan placement cannot claim native full visibility',async t=>{
 const w=256,h=256,d=data(w,h),f=fixture(t,w,h,d,{cx:30});assert.ok(screenGroupCrop(f.product,f.project,f.plan));assert.equal((await inspect(f)).reason,'clip-or-crop');
 const g=fixture(t,w,h,d);g.plan.x0+=5;assert.equal((await inspect(g)).reason,'clip-or-crop');
 const b=fixture(t,w,h,d,{cx:6});b.project.safeMarginMm=0;assert.equal((await inspect(b)).reason,'clip-or-crop');
});
test('unknown colors and detached density never certified by group replay',async t=>{
 const w=256,h=256,d=data(w,h,.85,a=>{for(let x=20;x<120;x++)a.set([20,192,60,15],4*(64*w+x));});const f=fixture(t,w,h,d),r=await inspect(f);assert.equal(r.reason,'no-global-proof');assert.deepEqual(r.witnesses,[]);assert.equal(r.renderPasses,0);
 const g=fixture(t,w,h,data(w,h,.85,a=>{for(let y=0;y<h;y++)for(let x=14;x<18;x++)a[4*(y*w+x)+3]=0;}));assert.equal((await inspect(g)).reason,'no-global-proof');
});
test('nonstandard PNG profile, dimensions, work and source security fail closed',async t=>{
 const w=256,h=256,d=data(w,h),g=fixture(t,w,h,d,{},true);assert.equal((await inspect(g)).reason,'profile-unavailable');const f=fixture(t,w,h,d);assert.equal((await inspect(f,{maxWork:1})).reason,'resource-limit');assert.equal((await inspect(f,{maxPixels:1024})).reason,'resource-limit');
 f.project.layers[0].srcWidthPx=999;assert.equal((await inspect(f)).reason,'dimension-mismatch');f.project.layers[0].srcWidthPx=w;
 f.project.layers[0].file='../'+file;assert.equal((await inspect(f)).reason,'unsupported-layer');f.project.layers[0].file=file;
 fs.renameSync(path.join(f.dir,file),path.join(f.dir,'source.png'));fs.symlinkSync('source.png',path.join(f.dir,file));assert.equal((await inspect(f)).reason,'invalid-source');
});
test('source replacement during asynchronous actual render rejects hypotheses',async t=>{
 const w=256,h=256,f=fixture(t,w,h,data(w,h));const pending=inspect(f);fs.writeFileSync(path.join(f.dir,file),encode(data(w,h,.76),w,h));const r=await pending;assert.equal(r.reason,'source-changed',JSON.stringify(r));assert.deepEqual(r.palette,[]);assert.deepEqual(r.witnesses,[]);
});
