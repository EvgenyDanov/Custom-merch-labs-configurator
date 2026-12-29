import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {inspectScreenV5Sampling,createV5PhysicalAreaPrimary,compareV5SamplingPalettes,type V5SamplingPalette} from '../lib/screenV5Sampling';
import {diagnoseV5SamplingAblation} from '../lib/screenV5SamplingAblation';
import {blindOptions} from './screenV2BlindCorpus';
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
function straight(w:number,h:number,count=2){const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...inks[Math.floor(x*count/w)],255],4*(y*w+x));return d;}
function palette(hex:string[]):V5SamplingPalette{return {status:'ok',count:hex.length,palette:hex.map(hex=>({hex,coverage:50})),codes:[],unconfirmed:false,photo:false,independent:[]};}
test('physical 2x registration preserves premultiplied area and does not stretch rounded dimensions',()=>{
 const raw=new Uint8ClampedArray(5*2*4);for(let y=0;y<2;y++){
  raw.set([255,0,0,255,0,0,255,0,0,255,0,128,0,255,0,128,222,33,33,0],y*20);
 }
 const r=createV5PhysicalAreaPrimary({data:raw,width:5,height:2},2,1,2)!;
 assert.equal(r.complete,true);assert.equal(r.sample.width,2);assert.deepEqual(Array.from(r.sample.data),[255,0,0,128,0,255,0,128]);assert.equal(r.comparison?.width,4);
 assert.equal(r.discardedAlphaPixels,0);assert.equal(r.missingHighArea,0);
 raw[4*4+3]=255;const visible=createV5PhysicalAreaPrimary({data:raw,width:5,height:2},2,1,2)!;assert.equal(visible.complete,false);assert.equal(visible.discardedAlphaPixels,1);assert.equal(visible.comparison,undefined);
 const missing=createV5PhysicalAreaPrimary({data:new Uint8ClampedArray(3*2*4),width:3,height:2},2,1,2)!;assert.equal(missing.complete,false);assert.equal(missing.missingHighArea,2);assert.equal(missing.comparison,undefined);
 assert.equal(createV5PhysicalAreaPrimary({data:raw,width:5,height:2},20,1,2),undefined);
});
test('perceptually close colors cannot both borrow one source representative',()=>{
 assert.equal(compareV5SamplingPalettes(palette(['#101010','#111111']),palette(['#111111','#ff0000'])).compatible,false);
 assert.equal(compareV5SamplingPalettes(palette(['#cc5331','#1b4ebc']),palette(['#cd5330','#1b4fbc'])).compatible,true);
});
test('actual physical render shows independently stable source palette without pricing authority',async t=>{
 const {dir,bytes,product,project,plan}=fixture(t,1024,1024,straight(1024,1024),{width:100,height:100});
 const before=JSON.stringify({product,project,plan});
 const r=await inspectScreenV5Sampling(product,project,plan,dir,{...blindOptions,fabricHex:'#191919'});
 assert.equal(r.reason,'completed',JSON.stringify(r));assert.equal(r.decision,'stable-digital-palette',JSON.stringify(r));
 assert.ok(r.samples.some(s=>s.name==='actual512'));assert.ok(r.samples.some(s=>s.name==='actual1024'));assert.ok(r.samples.some(s=>s.name==='physical512'));
 assert.equal(r.nativeEvidence,'exact-raw');assert.equal(r.hypothesis?.count,3);assert.equal(r.hypothesis?.physicalInkCountCertified,false);assert.equal(r.canPrice,false);
 assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);assert.equal(JSON.stringify({product,project,plan}),before);assert.equal(r.sourceHash,createHash('sha256').update(bytes).digest('hex'));
});
test('a visible discarded high edge or missing physical grid remains explicit even when count happens to agree',async t=>{
 const {dir,product,project,plan}=fixture(t,691,1024,straight(691,1024),{width:67.48046875,height:100});
 const r=await inspectScreenV5Sampling(product,project,plan,dir,blindOptions);
 assert.equal(r.reason,'completed',JSON.stringify(r));assert.equal(r.decision,'registration-conflict',JSON.stringify(r));assert.equal(r.hypothesis,undefined);
 assert.ok(r.physicalProjection&&(!r.physicalProjection.complete||!r.physicalRegistration?.accepted));
});
test('mutation, invalid source geometry, and unsupported source type cannot return a selected result',async t=>{
 const {dir,product,project,plan,l}=fixture(t,256,256,straight(256,256));
 const pending=inspectScreenV5Sampling(product,project,plan,dir,blindOptions);
 fs.writeFileSync(path.join(dir,file),encode(256,256,straight(256,256,3)));
 const r=await pending;assert.equal(r.reason,'source-changed',JSON.stringify(r));assert.equal(r.hypothesis,undefined);assert.deepEqual(r.samples,[]);
 assert.equal((await inspectScreenV5Sampling(product,{...project,layers:[{...l,srcWidthPx:999}]},plan,dir,blindOptions)).reason,'dimension-mismatch');
 fs.renameSync(path.join(dir,file),path.join(dir,'source.png'));fs.symlinkSync('source.png',path.join(dir,file));
 assert.equal((await inspectScreenV5Sampling(product,project,plan,dir,blindOptions)).reason,'invalid-source');
});
test('local mixtures are diagnostic only; distinct isolated accent remains unexplained',()=>{
 const w=32,h=24,d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(x<16?[204,80,40,255]:[40,80,204,255],4*(y*w+x));
 d.set([122,80,122,255],4*(12*w+15)); // observed intermediate of two locally supported solid inks
 const a=diagnoseV5SamplingAblation(d,w,h,'#7a507a',['#cc5028','#2850cc'],32,24)!;
 assert.equal(a.classification,'local-mixture-plausible',JSON.stringify(a));assert.equal(a.physicalInkRemovalAllowed,false);assert.equal(a.exactPixels,1);assert.ok(a.localMixturePixels===1);
 d.set([20,250,20,255],4*(12*w+15));
 const b=diagnoseV5SamplingAblation(d,w,h,'#14fa14',['#cc5028','#2850cc'],32,24)!;
 assert.equal(b.classification,'independent-or-unexplained',JSON.stringify(b));assert.equal(b.physicalInkRemovalAllowed,false);assert.equal(b.exactPixels,1);assert.deepEqual(b.exactTexelMm,[1,1]);
});
