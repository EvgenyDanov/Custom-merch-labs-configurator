import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {inspectScreenV4NativeGroup} from '../lib/screenV4NativeGroup';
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
function cross(w=160,h=160){
 const data=new Uint8ClampedArray(w*h*4),aColor=inks[0],bColor=inks[1];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=x>=24&&x<136?.25+.55*(x-24)/111:0,b=y>=24&&y<136?.20+.60*(y-24)/111:0,alpha=a+b-a*b;
  if(alpha)data.set([...aColor.map((v,k)=>Math.round((a*(1-b)*v+b*bColor[k])/alpha)),Math.round(alpha*255)],4*(y*w+x));
 }
 return data;
}
function fixture(t:TestContext,w:number,h:number,data:Uint8ClampedArray,placement:Partial<Layer>={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v4-native-group-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const bytes=encode(w,h,data);fs.writeFileSync(path.join(dir,file),bytes);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:80*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,...placement};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};
 return {dir,bytes,product,project,plan,l};
}
for(const n of [2,3])test(`native ${n}-ink density survives actual group projection although smoothed 512 proxy has no native proof`,async t=>{
 const w=768,h=256,{dir,bytes,product,project,plan}=fixture(t,w,h,family(w,h,n));
 const before=JSON.stringify({product,project,plan}),raw=await renderScreenProxy(product,project,plan,dir);
 const r=await inspectScreenV4NativeGroup(product,project,plan,dir);
 assert.equal(r.reason,'accepted',JSON.stringify(r));
 const p=r.hypotheses.find(h=>h.method==='alpha-family')!;
 assert.ok(p,JSON.stringify(r));assert.equal(r.nativeReasons?.family,'accepted');
 assert.notEqual(r.proxyReasons?.family,'accepted');
 assert.deepEqual(p.palette.slice().sort(),inks.slice(0,n).sort());assert.ok(p.inkWitnesses.every(k=>k.proxyPurePixels>0&&k.proxyContributionPixels>0));
 assert.ok(p.maxAlphaError<=1&&p.maxPremultipliedError<=5);
 assert.equal(p.physicalInkCountCertified,false);assert.equal(r.canPrice,false);
 assert.equal(r.sourceHash,createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
 assert.equal(JSON.stringify({product,project,plan}),before);assert.deepEqual(await renderScreenProxy(product,project,plan,dir),raw);
});
test('native crossed translucent fields retain two independently visible contribution families after real rotation',async t=>{
 const {dir,product,project,plan}=fixture(t,160,160,cross(),{rotation:17,width:65,height:65});
 const r=await inspectScreenV4NativeGroup(product,project,plan,dir);
 assert.equal(r.reason,'accepted',JSON.stringify(r));const p=r.hypotheses.find(p=>p.method==='alpha-composite')!;
 assert.ok(p);assert.deepEqual(p.palette.slice().sort(),inks.slice(0,2).sort());assert.ok(p.inkWitnesses.every(k=>k.proxyPureMass>0));
});
test('actual safe-margin clip admits surviving colors, rejects fully cropped source ink',async t=>{
 const a=fixture(t,256,256,family(256,256,2),{cx:25,cy:60,width:80,height:65});
 assert.ok(screenGroupCrop(a.product,a.project,a.plan));
 const partial=await inspectScreenV4NativeGroup(a.product,a.project,a.plan,a.dir);
 assert.equal(partial.reason,'accepted',JSON.stringify(partial));
 const b=fixture(t,256,256,family(256,256,2),{cx:0,cy:60,width:80,height:65});
 assert.ok(screenGroupCrop(b.product,b.project,b.plan));
 const hidden=await inspectScreenV4NativeGroup(b.product,b.project,b.plan,b.dir);
 assert.equal(hidden.hypotheses.length,0);assert.equal(hidden.reason,'visibility-failed',JSON.stringify(hidden));
 assert.equal(hidden.trials.find(t=>t.method==='alpha-family')?.inks?.find(i=>i.rgb.join(',')===inks[0].join(','))?.nativePurePixels,0);
});
test('plan-bound crop also cannot count an invisible source anchor',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,family(256,256,2));
 const r=await inspectScreenV4NativeGroup(product,project,{...plan,x0:plan.x0+(plan.x1-plan.x0)*.55},dir);
 assert.equal(r.hypotheses.length,0);assert.equal(r.reason,'visibility-failed',JSON.stringify(r));
});
test('multiple visible layers, unsafe paths, symlink, unsupported and metadata mismatched sources fail closed',async t=>{
 const f=fixture(t,256,256,family(256,256,2));
 const {dir,product,project,plan,l}=f;
 const m=await inspectScreenV4NativeGroup(product,{...project,layers:[l,{...l,id:'other'}]},plan,dir);
 assert.equal(m.reason,'multi-layer');
 assert.equal((await inspectScreenV4NativeGroup(product,{...project,layers:[{...l,file:'../'+file}]},plan,dir)).reason,'unsupported-layer');
 assert.equal((await inspectScreenV4NativeGroup(product,{...project,layers:[{...l,srcWidthPx:999}]},plan,dir)).reason,'dimension-mismatch');
 fs.renameSync(path.join(dir,file),path.join(dir,'source.png'));fs.symlinkSync('source.png',path.join(dir,file));
 assert.equal((await inspectScreenV4NativeGroup(product,project,plan,dir)).reason,'invalid-source');
});

test('source identity mutation during async render invalidates all native hypotheses',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,family(256,256,2));
 const pending=inspectScreenV4NativeGroup(product,project,plan,dir);
 // The source is synchronously read and hashed before the first decoder
 // await. Replace it now while the ongoing renderer holds original bytes.
 fs.writeFileSync(path.join(dir,file),encode(256,256,family(256,256,3)));
 const r=await pending;
 assert.equal(r.reason,'source-changed',JSON.stringify(r));assert.equal(r.hypotheses.length,0);
});
test('a diagnostic work bound cannot return an unsupported source hypothesis',async t=>{
 const {dir,product,project,plan}=fixture(t,256,256,family(256,256,2));
 const r=await inspectScreenV4NativeGroup(product,project,plan,dir,{maxNativeWork:1});
 assert.equal(r.reason,'no-native-proof');assert.deepEqual(r.hypotheses,[]);
});
