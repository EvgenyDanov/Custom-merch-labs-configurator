import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {randomUUID} from 'node:crypto';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {createApp} from '../app';
import {sniffImage,webpPrintDimensions,preflightPrintRaster} from '../lib/printUpload';
import {MAX_PRINT_UPLOAD_BYTES} from '../../shared/printUpload';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {PriceResponse,Product,Project} from '../../shared/types';

const adminToken='print-upload-test-token';
async function instance(t:TestContext){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-print-upload-'));
  const app=createApp({dataDir,adminToken});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.close();app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const req=(url:string,o:RequestInit={})=>fetch(base+url,o);
  const admin={'x-admin-token':adminToken};
  async function upload(bytes:Buffer,filename='pretend.png',mime='image/png',route='/api/uploads',headers:Record<string,string>={}){
    const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:mime}),filename);
    return req(route,{method:'POST',body:form,headers});
  }
  async function json<T=any>(r:Response,status=200):Promise<T>{const value=await r.json();assert.equal(r.status,status,JSON.stringify(value));return value;}
  const send=(url:string,b:unknown,method='POST',a=false)=>req(url,{method,headers:{'content-type':'application/json',...(a?admin:{})},body:JSON.stringify(b)});
  return {...app,req,admin,upload,json,send};
}
function still(w=24,h=20,crop=false,empty=false){
 const c=createCanvas(w,h),ctx=c.getContext('2d');
 if(!empty){ctx.fillStyle='rgba(219,25,31,.7)';if(crop)ctx.fillRect(6,5,12,8);else ctx.fillRect(0,0,w,h);}
 return c.toBuffer('image/webp',100);
}
function padRiff(bytes:Buffer,target:number){
 assert.equal(target%2,0);assert.ok(target>=bytes.length+8);
 const out=Buffer.alloc(target);bytes.copy(out);out.writeUInt32LE(target-8,4);
 out.write('JUNK',bytes.length,4,'ascii');out.writeUInt32LE(target-bytes.length-8,bytes.length+4);
 return out;
}
test('static WebP header validates actual dimensions and rejects animation, oversized canvas, mismatch and malformed RIFF',()=>{
 const raw=still();
 assert.equal(sniffImage(raw),'webp');assert.deepEqual(webpPrintDimensions(raw),{width:24,height:20});
 assert.deepEqual(preflightPrintRaster(raw,'webp'),{width:24,height:20});
 // VP8X starts at offset 12 in the encoder's extended WebP. Mutating a
 // bounded header exercises rejection before any native image allocation.
 assert.equal(raw.toString('ascii',12,16),'VP8X');
 const animated=Buffer.from(raw);animated[20]|=2;
 assert.throws(()=>webpPrintDimensions(animated),/Анимированные WebP/);
 const tooLarge=Buffer.from(raw);tooLarge.writeUIntLE(12000,24,3);
 assert.throws(()=>webpPrintDimensions(tooLarge),/40 Мп|12 000/);
 const tooMany=Buffer.from(raw);tooMany.writeUIntLE(7999,24,3);tooMany.writeUIntLE(7999,27,3);
 assert.throws(()=>webpPrintDimensions(tooMany),/40 Мп/);
 const mismatch=Buffer.from(raw);mismatch.writeUIntLE(24,24,3);assert.throws(()=>webpPrintDimensions(mismatch));
 const malformed=Buffer.from(raw);malformed.writeUInt32LE(raw.length,4);assert.throws(()=>webpPrintDimensions(malformed));
 const frame=padRiff(raw,raw.length+8);frame.write('ANMF',raw.length,4,'ascii');
 assert.throws(()=>webpPrintDimensions(frame),/Анимированные WebP/);
 const pad=padRiff(raw,raw.length+10);pad.writeUInt32LE(1,raw.length+4);pad[pad.length-1]=1;
 assert.throws(()=>webpPrintDimensions(pad));
 // Existing JPEG path now preflights dimensions too.
 const c=createCanvas(32,16);assert.deepEqual(preflightPrintRaster(c.toBuffer('image/jpeg',90),'jpg'),{width:32,height:16});
});
test('WebP FourCC is exact, rejecting high-bit RIFF, form, VP8L, ANIM and ALPH aliases but retaining ASCII unknown chunks',()=>{
 const raw=still();
 for(const off of [0,8]){
  const alias=Buffer.from(raw);alias[off]|=0x80;
  assert.equal(sniffImage(alias),null);assert.throws(()=>webpPrintDimensions(alias));
 }
 // Explicitly construct valid RIFF payloads with the aliases appended to a
 // valid still frame. A high-bit pseudo-ANIM/ALPH must not be interpreted by
 // one parser as a known chunk while another native decoder ignores it.
 for(const type of ['VP8L','ANIM','ALPH']){
  const alias=padRiff(raw,raw.length+8);alias.write(type,raw.length,4,'latin1');alias[raw.length]|=0x80;
  assert.throws(()=>webpPrintDimensions(alias));
 }
 // Actual encoded frame may be lossy; make the lossless-header fixture
 // with reviewed dimensions only. Mutated FourCC must reject before decode.
 const header=Buffer.alloc(26);header.write('RIFF',0);header.writeUInt32LE(18,4);header.write('WEBPVP8L',8);header.writeUInt32LE(5,16);header[20]=0x2f;
 assert.deepEqual(webpPrintDimensions(header),{width:1,height:1});
 header[12]|=0x80;assert.throws(()=>webpPrintDimensions(header));
 assert.deepEqual(webpPrintDimensions(padRiff(raw,raw.length+8)),{width:24,height:20});
});
test('print uploads preserve native WebP bytes and alpha, crop transparency losslessly, save quote/order and ZIP originals',async t=>{
 const a=await instance(t),source=still();
 // Extension/MIME spoof must not change actual stored type.
 const native=await a.json(await a.upload(source,'not-actually-jpeg.jpg','image/jpeg'));
 assert.equal(native.kind,'webp');assert.equal(native.trimmed,false);assert.equal(native.widthPx,24);assert.equal(native.heightPx,20);
 assert.match(native.file,/\.webp$/);assert.deepEqual(fs.readFileSync(path.join(a.db.uploadsDir,native.file)),source);
 const served=await a.req(native.url);assert.equal(served.headers.get('content-type'),'image/webp');assert.equal(served.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await served.arrayBuffer()),source);
 const cropped=await a.json(await a.upload(still(24,20,true),'cropped.webp','image/webp'));
 assert.equal(cropped.kind,'png');assert.equal(cropped.trimmed,true);assert.match(cropped.file,/\.png$/);assert.equal(cropped.widthPx,12);assert.equal(cropped.heightPx,8);
 const cropBytes=fs.readFileSync(path.join(a.db.uploadsDir,cropped.file));assert.equal(sniffImage(cropBytes),'png');
 const image=await loadImage(cropBytes),c=createCanvas(12,8),ctx=c.getContext('2d');ctx.drawImage(image,0,0);
 assert.ok(ctx.getImageData(6,4,1,1).data[3]>160&&ctx.getImageData(6,4,1,1).data[3]<200,'retain partial alpha');
 const failed=await a.json(await a.upload(still(24,20,false,true),'empty.webp','image/webp'),400);assert.match(failed.error,/прозрачн/);
 const animated=Buffer.from(source);animated[20]|=2;
 assert.match((await a.json(await a.upload(animated,'animated.webp','image/webp'),400)).error,/Анимированные/);

 const settings=defaultScreenSettings();settings.enabled=true;settings.book=[{name:'Red',hex:'#db191f'}];await a.json(await a.send('/api/admin/screen-printing',{settings},'PUT',true));
 const t0=new Date().toISOString(),piece=randomUUID();
 const product:Product={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
    pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:320,height:300,contour:[[0,0],[320,0],[320,300],[0,300]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:a.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 a.db.insertProduct(product);const pub=a.db.publishProduct(product,t0);
 const layer={id:randomUUID(),type:'image',file:native.file,pieceId:piece,cx:130,cy:125,width:90,height:75,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
 const design={productId:product.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[layer]};
 const p=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',design),201);
 assert.equal(p.project.layers[0].file,native.file);assert.equal(p.project.layers[0].srcWidthPx,24);assert.ok(p.screenGroups?.[0]?.hasVisibleArtwork,JSON.stringify(p));
 assert.ok(p.screenGroups?.[0]?.analysis?.inks.length,'screen worker must read WebP');
 const opened=await a.json<{project:Project}&PriceResponse>(await a.req('/api/projects/'+p.project.id));assert.equal(opened.project.layers[0].file,native.file);
 assert.ok(a.db.referencedUploads().has(native.file),'garbage collection must retain WebP project reference');
 const order=await a.json(await a.send('/api/projects/'+p.project.id+'/order',{name:'Тест',phone:'+7 900 123-45-67',safeMarginMm:5}),201);
 const frozen=a.db.getStoredOrderSnapshot(order.orderId);assert.ok(frozen&&'project' in frozen);assert.equal(frozen.project.layers[0].file,native.file);
 const archive=await a.req('/api/admin/orders/'+order.orderId+'/export',{headers:a.admin});assert.equal(archive.status,200);
 const zip=await JSZip.loadAsync(Buffer.from(await archive.arrayBuffer()));
 assert.deepEqual(await zip.file('originals/uploads/'+native.file)!.async('nodebuffer'),source);
 assert.ok(zip.file('screen-printing.json'));
 assert.ok(Object.keys(zip.files).some(name=>name.startsWith('prints/')&&name.endsWith('.png')),'production raster remains lossless PNG');
});
test('customer print accepts exactly 40 MiB, rejects the next byte; admin texture keeps 20 MiB',async t=>{
 const a=await instance(t);
 // A tiny still image padded with an ignorable RIFF chunk tests the real
 // multipart byte boundary without allocating a large decoded raster.
 const exact=padRiff(still(8,8),MAX_PRINT_UPLOAD_BYTES);
 const accepted=await a.json(await a.upload(exact,'boundary.webp','image/webp'));assert.equal(accepted.kind,'webp');
 assert.equal(fs.statSync(path.join(a.db.uploadsDir,accepted.file)).size,MAX_PRINT_UPLOAD_BYTES);
 const over=Buffer.concat([exact,Buffer.from([0])]);
 assert.match((await a.json(await a.upload(over,'over.webp','image/webp'),400)).error,/40 МБ/);
 // Separate admin multer remains the original limit, not the print limit.
 assert.match((await a.json(await a.upload(exact,'admin.webp','image/webp','/api/admin/textile',a.admin),400)).error,/20 МБ/);
});
