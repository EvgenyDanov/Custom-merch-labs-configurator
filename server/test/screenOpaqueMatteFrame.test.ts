import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {deflateSync} from 'node:zlib';
import path from 'node:path';
import {createCanvas,type Image} from '@napi-rs/canvas';
import type {Layer,Product,Project,Pt} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob} from '../lib/screenQuote';
import {layerExtent} from '../../shared/prints';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {renderScreenProxy} from '../lib/export';
import {verifiedOpaqueMatteFrame} from '../lib/screenOpaqueMatteFrame';
import {prepareTonalContext} from '../../shared/screenTonalContext';
import {ScreenProxyInference} from '../lib/screenProxyInference';
const file='12345678-4321-1234-4321-123456789abc.jpg',W=320,H=220;
const book=[{name:'K',hex:'#000000'},{name:'Gray',hex:'#505050'},{name:'Light',hex:'#b8b8b8'}];
const contour:Pt[]=[[0,0],[400,0],[400,400],[0,400]];
const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,centerlineX:200,necklineY:0,contour};
const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
const layer:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:144,height:99,rotation:23,visible:true,srcWidthPx:W,srcHeightPx:H};
function job(dir:string,l=layer,p=product,margin:number|undefined=5):ScreenJob{
 const project:Project={id:'o',productId:p.id,productVersion:p.version,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:margin,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4',quantity:55,widthMm:l.width,heightMm:l.height,technology:'plastisol',effects:[],members:[]};
 return {dataDir:dir,uploadsDir:dir,fontManifest:null,product:p,project,plan,geometryKey:'test',options:{technology:'plastisol',fabricHex:'#191919',maxForms:6,book}};
}
async function fixture(t:{after(fn:()=>void):void},photo=false) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-opaque-matte-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const cv=createCanvas(W,H),c=cv.getContext('2d');c.fillStyle='#000';c.fillRect(0,0,W,H);
 const im=c.createImageData(W-60,H-60);
 for(let y=0;y<im.height;y++)for(let x=0;x<im.width;x++){
  const i=4*(y*im.width+x),u=x/im.width,v=y/im.height;
  const g=75+90*Math.max(0,Math.sin(18*u+5*v))*Math.max(.25,v);
  const a=photo?[125+90*Math.sin(13*u+3*v),127+87*Math.sin(8*v-5*u),123+91*Math.cos(8*u-11*v)]:[g,g,g];im.data.set([...a,255],i);
 }
 c.putImageData(im,30,30);const bytes=cv.toBuffer('image/jpeg',96);fs.writeFileSync(path.join(dir,file),bytes);
 const j=job(dir),cache=new Map<string,Image>();
 async function render(jj=j){return renderScreenProxy(jj.product,jj.project,jj.plan,dir,undefined,512,{imageCache:cache});}
 const actual=await render();return {dir,j,cache,actual,render,bytes};
}
test('verified opaque rectangle perimeter corrects only the matte context of the original composition',async t=>{
 const {dir,j,cache,actual,bytes}=await fixture(t),before=actual.rgba.slice();
 const frame=await verifiedOpaqueMatteFrame(j,actual,cache);assert.ok(frame&&frame.length>=Math.min(actual.width,actual.height));
 assert.ok(frame.every(p=>actual.rgba[4*p+3]>=248));
 const corrected=prepareTonalContext(actual.rgba,actual.width,actual.height,false,frame);
 assert.ok(corrected?.opaqueDarkMatte);assert.ok(corrected.spots.some(s=>s.matte&&s.rgb.every(v=>v===0)&&s.weight>0));
 assert.deepEqual(actual.rgba,before);assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
 const inference=new ScreenProxyInference(),original=inference.analyze(actual.rgba,actual.width,actual.height,j.options);
 inference.analyze(actual.rgba,actual.width,actual.height,{...j.options,sourceOpaqueFrame:frame});
 assert.deepEqual(inference.analyze(actual.rgba,actual.width,actual.height,j.options),original,'metadata must not pollute ordinary exact-content result');
});
test('source frame refuses clipping including legacy unset margin, concavity, extra layers, effects and forged support',async t=>{
 const {dir,j,cache,actual,render}=await fixture(t);
 const outside=job(dir,{...layer,cx:15},product,undefined);delete outside.project.safeMarginMm;
 assert.equal(await verifiedOpaqueMatteFrame(outside,await render(outside),cache),undefined);
 const notched={...product,pieces:[{...piece,contour:[[0,0],[400,0],[400,400],[230,400],[230,150],[170,150],[170,400],[0,400]] as Pt[]}]};
 const notch=job(dir,{...layer,cy:160},notched,undefined);delete notch.project.safeMarginMm;
 assert.equal(await verifiedOpaqueMatteFrame(notch,await render(notch),cache),undefined);
 const multi=structuredClone(j);multi.project.layers.push({...layer,id:'another'});assert.equal(await verifiedOpaqueMatteFrame(multi,actual,cache),undefined);
 const fx=structuredClone(j);fx.plan.effects=['foil'];assert.equal(await verifiedOpaqueMatteFrame(fx,actual,cache),undefined);
 const crop=structuredClone(j);crop.plan.x0+=1;assert.equal(await verifiedOpaqueMatteFrame(crop,actual,cache),undefined);
 const nonBlack={...actual,rgba:actual.rgba.slice()},perimeter=(await verifiedOpaqueMatteFrame(j,actual,cache))!;
 for(const p of perimeter)nonBlack.rgba.set([220,220,220],4*p);
 assert.equal(await verifiedOpaqueMatteFrame(j,nonBlack,cache),undefined,'no rerun for non-dark boundary');
 const forged={...actual,rgba:actual.rgba.slice()};forged.rgba[4*(Math.floor(actual.height/2)*actual.width+Math.floor(actual.width/2))+3]=0;assert.equal(await verifiedOpaqueMatteFrame(j,forged,cache),undefined);
 const nonJPEG=createCanvas(W,H).toBuffer('image/png');fs.writeFileSync(path.join(dir,file),nonJPEG);
 assert.equal(await verifiedOpaqueMatteFrame(j,actual,cache),undefined);
});
test('matte metadata does not override full-color photographic suitability',async t=>{
 const {j,cache,actual}=await fixture(t,true),frame=await verifiedOpaqueMatteFrame(j,actual,cache);assert.ok(frame);
 const inference=new ScreenProxyInference(),a=inference.analyze(actual.rgba,actual.width,actual.height,j.options),b=inference.analyze(actual.rgba,actual.width,actual.height,{...j.options,sourceOpaqueFrame:frame});
 assert.ok(a.reviewCodes?.includes('photo')||a.continuousToneUnconfirmed||a.formCountsUnconfirmed);
 assert.ok(b.reviewCodes?.includes('photo')||b.continuousToneUnconfirmed||b.formCountsUnconfirmed);
 assert.notEqual(b.status,'ok');
});

const nativeW=1024,nativeH=768;
function matteFormatJob(dir:string,ext:'png'|'webp'):ScreenJob{
 return job(dir,{...layer,file:file.replace('.jpg','.'+ext),srcWidthPx:nativeW,srcHeightPx:nativeH,width:160,height:120,rotation:27});
}
function matteFormatCanvas(alpha=255){
 const canvas=createCanvas(nativeW,nativeH),ctx=canvas.getContext('2d');ctx.fillStyle='#000';ctx.fillRect(0,0,nativeW,nativeH);
 ctx.fillStyle='#505050';ctx.fillRect(150,160,320,400);ctx.fillStyle='#b8b8b8';ctx.fillRect(570,160,300,400);
 if(alpha!==255){const pixel=ctx.createImageData(1,1);pixel.data.set([0,0,0,alpha]);ctx.putImageData(pixel,nativeW/2,nativeH/2);}
 return canvas;
}
const encodeMatte=(ext:'png'|'webp',alpha=255)=>ext==='png'?matteFormatCanvas(alpha).toBuffer('image/png'):matteFormatCanvas(alpha).toBuffer('image/webp',100);
async function formatActual(dir:string,ext:'png'|'webp',bytes:Buffer){
 const j=matteFormatJob(dir,ext),cache=new Map<string,Image>();
 fs.writeFileSync(path.join(dir,j.project.layers[0].file!),bytes);
 const actual=await renderScreenProxy(j.product,j.project,j.plan,dir,undefined,512,{imageCache:cache});
 return {j,cache,actual};
}
function nativeAlphaAt(cache:Map<string,Image>,j:ScreenJob,x:number,y:number){
 const im=cache.get(path.join(j.uploadsDir,j.project.layers[0].file!));assert.ok(im);
 const c=createCanvas(im.width,im.height),g=c.getContext('2d');g.drawImage(im,0,0);
 return g.getImageData(x,y,1,1).data[3];
}
test('static PNG/WebP opaque formats share the verified full rectangle; hidden native alpha=254 is rejected even at identical proxy opacity',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-opaque-formats-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const kind of ['png','webp'] as const){
  const opaqueBytes=encodeMatte(kind);
  const a=await formatActual(dir,kind,opaqueBytes);
  const alphaBearing=kind==='png'?opaqueBytes[25]===6||opaqueBytes[25]===4:true;
  assert.ok(alphaBearing,'PNG fixture is alpha-bearing but entirely opaque');
  const frame=await verifiedOpaqueMatteFrame(a.j,a.actual,a.cache);assert.ok(frame,kind);
  assert.deepEqual(fs.readFileSync(path.join(dir,a.j.project.layers[0].file!)),opaqueBytes);
  assert.equal(nativeAlphaAt(a.cache,a.j,nativeW/2,nativeH/2),255);
  const b=await formatActual(dir,kind,encodeMatte(kind,254));
  assert.equal(nativeAlphaAt(b.cache,b.j,nativeW/2,nativeH/2),254,kind+' native texel');
  // The actual opacity raster may still satisfy the fully opaque proxy
  // rectangle, i.e. the 512px sample cannot independently prove this.
  const alphaOnly=(r:Uint8ClampedArray)=>r.filter((_,i)=>i%4===3);
  assert.deepEqual(alphaOnly(b.actual.rgba),alphaOnly(a.actual.rgba),kind+' one native texel disappears in actual proxy opacity');
  assert.equal(await verifiedOpaqueMatteFrame(b.j,b.actual,b.cache),undefined);
 }
});
const CRC32=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function pngChunk(type:string,data:Buffer){const b=Buffer.alloc(12+data.length);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC32[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;}
function firstFrameApng(png:Buffer){
 const actl=Buffer.alloc(8);actl.writeUInt32BE(1,0);
 const fctl=Buffer.alloc(26);fctl.writeUInt32BE(nativeW,4);fctl.writeUInt32BE(nativeH,8);fctl.writeUInt16BE(1,20);fctl.writeUInt16BE(100,22);
 return Buffer.concat([png.subarray(0,33),pngChunk('acTL',actl),pngChunk('fcTL',fctl),png.subarray(33)]);
}
function webpChunk(type:string,data:Buffer){const b=Buffer.alloc(8+data.length+(data.length&1));b.write(type,0,4,'ascii');b.writeUInt32LE(data.length,4);b.set(data,8);return b;}
function explicitOpaqueWebpAlpha(webp:Buffer):Buffer{
 // Synthetic lossy static VP8 frame with explicit uncompressed alpha plane
 // of all 255 values. The native decoder must see the actual alpha channel.
 let body:Buffer|undefined;
 for(let q=12;q+8<=webp.length;){const n=webp.readUInt32LE(q+4),end=q+8+n+(n&1);if(webp.toString('ascii',q,q+4)==='VP8 '){body=webp.subarray(q,end);break;}q=end;}
 assert.ok(body,'lossy VP8 payload');
 const extended=Buffer.alloc(10);extended[0]=16;extended.writeUIntLE(nativeW-1,4,3);extended.writeUIntLE(nativeH-1,7,3);
 const alpha=Buffer.alloc(1+nativeW*nativeH,255);alpha[0]=0;
 const chunks=Buffer.concat([webpChunk('VP8X',extended),webpChunk('ALPH',alpha),body]);
 const hdr=Buffer.alloc(12);hdr.write('RIFF',0);hdr.writeUInt32LE(4+chunks.length,4);hdr.write('WEBP',8);
 return Buffer.concat([hdr,chunks]);
}
test('opaque explicit WebP alpha qualifies but fake extension, animation and malformed static chunk refuse',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-opaque-format-signature-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const png=encodeMatte('png'),pngCase=await formatActual(dir,'png',png),pp=path.join(dir,pngCase.j.project.layers[0].file!);
 assert.ok(await verifiedOpaqueMatteFrame(pngCase.j,pngCase.actual,pngCase.cache));
 fs.writeFileSync(pp,firstFrameApng(png));assert.equal(await verifiedOpaqueMatteFrame(pngCase.j,pngCase.actual,pngCase.cache),undefined,'APNG first-frame opacity is not static source proof');
 fs.writeFileSync(pp,Buffer.concat([png,Buffer.of(0)]));assert.equal(await verifiedOpaqueMatteFrame(pngCase.j,pngCase.actual,pngCase.cache),undefined,'malformed PNG bytes after IEND');
 const invalid=Buffer.from(png);invalid.writeUInt32BE(0x7fffffff,33);fs.writeFileSync(pp,invalid);
 assert.equal(await verifiedOpaqueMatteFrame(pngCase.j,pngCase.actual,pngCase.cache),undefined,'chunk length cannot overrun');
 const webp=matteFormatCanvas().toBuffer('image/webp',90),ext=explicitOpaqueWebpAlpha(webp),webpCase=await formatActual(dir,'webp',ext),wp=path.join(dir,webpCase.j.project.layers[0].file!);
 assert.equal(nativeAlphaAt(webpCase.cache,webpCase.j,nativeW/2,nativeH/2),255);
 assert.ok(await verifiedOpaqueMatteFrame(webpCase.j,webpCase.actual,webpCase.cache),'static WebP with explicit opaque alpha');
 fs.writeFileSync(wp,png);assert.equal(await verifiedOpaqueMatteFrame(webpCase.j,webpCase.actual,webpCase.cache),undefined,'actual source signature must match extension');
 const animation=Buffer.from('UklGRoQAAABXRUJQVlA4WAoAAAACAAAA/wMA/wIAQU5JTQYAAAAAAAAAAABBTk1GJgAAAAAAAAAAAP8DAP8CAGQAAAJWUDhMDgAAAC//w78ABxAR/Q9ERP8DQU5NRioAAAAAAAAAAAD/AwD/AgBkAAAAVlA4TBEAAAAv/8O/AAdQhSpUof+BiOh/AAA=','base64');
 fs.writeFileSync(wp,animation);assert.equal(await verifiedOpaqueMatteFrame(webpCase.j,webpCase.actual,webpCase.cache),undefined,'valid animated WebP cannot certify opaque first frame');
});

const largeW=2048,largeH=2048;
function largeMatteCanvas(){
 const c=createCanvas(largeW,largeH),g=c.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,largeW,largeH);
 g.fillStyle='#505050';g.fillRect(300,300,600,1300);g.fillStyle='#b8b8b8';g.fillRect(1100,300,600,1300);return c;
}
async function largeActual(dir:string,ext:'jpg'|'png'|'webp',bytes:Buffer){
 const l={...layer,file:file.replace('.jpg','.'+ext),srcWidthPx:largeW,srcHeightPx:largeH,width:160,height:160,rotation:27};
 const j=job(dir,l),cache=new Map<string,Image>(),decodedSources=new Map<string,{width:number;height:number}>(),p=path.join(dir,l.file!);
 fs.writeFileSync(p,bytes);
 const actual=await renderScreenProxy(j.product,j.project,j.plan,dir,undefined,512,{imageCache:cache,decodedSources});
 assert.equal(cache.size,0,'large image must not be cached');assert.deepEqual(decodedSources.get(p),{width:largeW,height:largeH});
 return {j,cache,decodedSources,actual,p};
}
function largeRgbPng(transparency=false){
 const hdr=Buffer.alloc(13);hdr.writeUInt32BE(largeW,0);hdr.writeUInt32BE(largeH,4);hdr[8]=8;hdr[9]=2;
 const rgb=Buffer.alloc(largeH*(1+3*largeW));
 for(let y=300;y<1600;y++){const off=y*(1+3*largeW)+1;rgb.fill(80,off+300*3,off+900*3);rgb.fill(184,off+1100*3,off+1700*3);}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',hdr),...(transparency?[pngChunk('tRNS',Buffer.from([0,5,0,6,0,7]))]:[]),pngChunk('IDAT',deflateSync(rgb)),pngChunk('IEND',Buffer.alloc(0))]);
}
function largePureVp8(webp:Buffer,alpha=false){
 let body:Buffer|undefined;
 for(let q=12;q+8<=webp.length;){const n=webp.readUInt32LE(q+4),end=q+8+n+(n&1);if(webp.toString('ascii',q,q+4)==='VP8 '){body=webp.subarray(q,end);break;}q=end;}
 assert.ok(body);
 let chunks:Buffer=body;
 if(alpha){const ext=Buffer.alloc(10);ext[0]=16;ext.writeUIntLE(largeW-1,4,3);ext.writeUIntLE(largeH-1,7,3);const a=Buffer.alloc(1+largeW*largeH,255);a[0]=0;chunks=Buffer.concat([webpChunk('VP8X',ext),webpChunk('ALPH',a),body]);}
 const hdr=Buffer.alloc(12);hdr.write('RIFF',0);hdr.writeUInt32LE(4+chunks.length,4);hdr.write('WEBP',8);return Buffer.concat([hdr,chunks]);
}
test('large genuine opaque JPEG, RGB PNG and simple VP8 need only successful primary-draw dimensions, never native cache',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-large-opaque-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const cv=largeMatteCanvas(),jpg=cv.toBuffer('image/jpeg',96),png=largeRgbPng(),vp8=largePureVp8(cv.toBuffer('image/webp',90));
 for(const [kind,bytes] of [['jpg',jpg],['png',png],['webp',vp8]] as const){
  const a=await largeActual(dir,kind,bytes),before=a.actual.rgba.slice();
  assert.ok(await verifiedOpaqueMatteFrame(a.j,a.actual,a.cache,a.decodedSources),kind);
  assert.equal(await verifiedOpaqueMatteFrame(a.j,a.actual,a.cache),undefined);
  assert.equal(await verifiedOpaqueMatteFrame(a.j,a.actual,a.cache,new Map([[a.p,{width:largeW-1,height:largeH}]])),undefined);
  const clipped=job(dir,{...a.j.project.layers[0],cx:25},product,undefined);delete clipped.project.safeMarginMm;
  assert.equal(await verifiedOpaqueMatteFrame(clipped,a.actual,a.cache,a.decodedSources),undefined);
  assert.deepEqual(a.actual.rgba,before);assert.deepEqual(fs.readFileSync(a.p),bytes);
 }
});
test('large transparent alpha, tRNS, animation, false format and mismatching JPEG dimensions cannot certify opacity',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-large-opaque-negative-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const cv=largeMatteCanvas(),png=largeRgbPng(),jpg=cv.toBuffer('image/jpeg',96);
 const p=await largeActual(dir,'png',png);
 const rgba=cv.toBuffer('image/png');assert.equal(rgba[25],6);
 const opaque=await largeActual(dir,'png',rgba);assert.ok(await verifiedOpaqueMatteFrame(opaque.j,opaque.actual,opaque.cache,opaque.decodedSources));
 const g=cv.getContext('2d'),pixel=g.createImageData(1,1);pixel.data.set([0,0,0,254]);g.putImageData(pixel,largeW/2,largeH/2);
 const transparent=cv.toBuffer('image/png');
 for(const bytes of [largeRgbPng(true),transparent,Buffer.concat([png.subarray(0,33),pngChunk('acTL',Buffer.from([0,0,0,1,0,0,0,0])),png.subarray(33)]),jpg]){
  fs.writeFileSync(p.p,bytes);assert.equal(await verifiedOpaqueMatteFrame(p.j,p.actual,p.cache,p.decodedSources),undefined);
 }
 const w=await largeActual(dir,'webp',largePureVp8(cv.toBuffer('image/webp',90)));
 const lossless=Buffer.from('UklGRtIAAABXRUJQVlA4TMUAAAAv/8f/AQcQEf0PCAkS/383E9H/jP/85z//+c9//vOf//znP//5z3/+85///Oc///nPf/7zn//85z//+c9//vOf//znP//5z3/+85///Oc///nPf/7zn//85z//+c9//vOf//znP//5z3/+85///Oc///nPf/7zn//85z//+c9//vOf//znP//5z3/+85///Oc///nPf/7zn//85z//+c9//vN/DwA=','base64');
 const anim=Buffer.from('UklGRoQAAABXRUJQVlA4WAoAAAACAAAA/wcA/wcAQU5JTQYAAAAAAAAAAABBTk1GJgAAAAAAAAAAAP8HAP8HAGQAAAJWUDhMDgAAAC//x/8BBxAR/Q9ERP8DQU5NRioAAAAAAAAAAAD/BwD/BwBkAAAAVlA4TBEAAAAv/8f/AQdQhjKUof+BiOh/AAA=','base64');
 for(const bytes of [largePureVp8(cv.toBuffer('image/webp',90),true),lossless,anim,png]){
  fs.writeFileSync(w.p,bytes);assert.equal(await verifiedOpaqueMatteFrame(w.j,w.actual,w.cache,w.decodedSources),undefined);
 }
 const j=await largeActual(dir,'jpg',jpg);
 const malformed=Buffer.from(jpg);
 for(let i=2;i+9<malformed.length;i++)if(malformed[i]===255&&[192,193,194].includes(malformed[i+1])){malformed.writeUInt16BE(largeW-1,i+7);break;}
 fs.writeFileSync(j.p,malformed);assert.equal(await verifiedOpaqueMatteFrame(j.j,j.actual,j.cache,j.decodedSources),undefined);
 fs.writeFileSync(j.p,Buffer.concat([jpg.subarray(0,2),Buffer.alloc(1025,255),jpg.subarray(2)]));
 assert.equal(await verifiedOpaqueMatteFrame(j.j,j.actual,j.cache,j.decodedSources),undefined,'total header fill budget');
 fs.unlinkSync(j.p);const noDraw=new Map<string,{width:number;height:number}>();
 await assert.rejects(renderScreenProxy(j.j.product,j.j.project,j.j.plan,dir,undefined,512,{decodedSources:noDraw}));assert.equal(noDraw.size,0);
});
