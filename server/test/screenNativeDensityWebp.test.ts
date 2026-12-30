import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import {defaultScreenSettings} from '../../shared/screenSettings';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {inspectScreenV4NativeGroup} from '../lib/screenV4NativeGroup';
import {decodeScreenNativeDensityWebp} from '../lib/screenNativeDensityWebp';
import {decodeScreenV4NativePng} from '../lib/screenV4NativePng';
import {renderScreenProxy,screenGroupIsUnclippedForProof,screenGroupCrop} from '../lib/export';
import {webpPrintDimensions} from '../lib/printUpload';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
/** Independent, authored synthetic fixtures encoded with libwebp lossless and PNG outside the application. No source artwork. */
const densityWebp=Buffer.from('UklGRggBAABXRUJQVlA4TPwAAAAvNAE8EDegoG0UOHUv4AM1bRvBwb3f1Lvjd4raSIFjzz0BS6hp2whOUujW8bs7Phf//zfbm+3d3XbUiAEAt7XtoI0hSc3peQBcgCaAmrP/DJbOM+mk01FE/9G2bRv5AWVLWl+wLXI8SX6UgWQ2l2xJ7Cb5kt26olg3kfwoVcXUaE+yu1QQSx0V8yIbZY0op76ynpOYkv4Q04piVzUWUlVMjfYgDlXEfCi02yC4mZQvP2+iV0HM2PrU9aHQboPgZlK+/LyIewUxY+tTx4di7IvB2PqU+1CMfTEYW58yH8pf62gGuI398L+x750b++F/Yz9oaOyH/4398L+xnwI=','base64');
const densityPng=Buffer.from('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','base64');
const tinyOpaque=Buffer.from('UklGRrACAABXRUJQVlA4TKMCAAAvTIE+EBa4sW27TpohJCMiUoQpgCYogRIogZTS6MQefd3zjv6RfVcmsnh+xKAYAJhIYXAnwQwugRFMoGdhJJFAIkoCgGlCTM1dtXFrIUlACiqQgQhoChEEkBguM80gkwwyQo4gSVKUKlw3OKxp/JleWv1nsssRDgHP1jvycn+Qp32KPKkd5LEtI3+QG2Rv7pB9Rn49lNdeORp5/zvIu1eOvL0+5M2xIhfIDtlTELLfyDWAk6B9GGDkRfJyErQxry1su/YG2XUlsHmcBDbwLJf+pyVyg2w6PZtOjQ0y4ByxRm423Wvh1Fghm06NDgmnZ8DIO2Sj6Ulc5QbUFeu1L/wvCHNvWISvcofYFQd7iJ0d/CF0djCIyNnBJxZ2c7CIuFnpOT9g5Btkn+lZbM5HBpwj/pBotFbz4xad0fz4xWI8y49jLCb+qOV8YEyLLZHzeS32bDwb1/if7COU8ykttkTOJ7bY1SJEcj6txZbI+cQWu1qERM4nttgSOZ/YYs/Cs/GN30k+Gjmf2GJL5Hxmi10pQiPnE1tsmPOH0VvFV4qQyPnMFlsi5zNbbD0eYPI5vmSzmSOIRM5nttgSOZ/ZYleKkMj5zBZbIuczW+xKERI5n9liS+R8ZotdKUIi5zNbbImcz2yxK0VI5Hxmi9005w+Nb/c+NUr6Rs4ooZDzmS22RM4nttjVIhRyPrPFlnjUnthiV4uQyPnEFlsi5xNb7ClS0jVyZgmFnE9ssSVyPq/FzsYzz8iJP+kYOZ4l/SKNJj0ibp6MnC/yulmJR+05LfbgPyjbIgLnmU6RdpMGETrPdInMqJk9BM8z3SF6npnmQPhTJ7yB8tdt+AH9n/AIyvkir5uVaDojWuwC/qQRN8gC9IEsx/YnS7SdSQnbjvTS6j9jNhIA','base64');
const rasterNoise=Buffer.from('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','base64');
const fractionalOnly=Buffer.from('UklGRm4AAABXRUJQVlA4TGEAAAAvRYE4EDWwjSQpTlAkR3DYZIb3g6QWAhLih9kWyFKBABlrcSHFAIFAYrjjpE3Az/+nZUxdmbx7w+hN/vvMEUaH8t/XiUwX3yoqyn/8x3/8x3/8x3/8x3/8x3/8Nx/4/xgEAA==','base64');
const book=['#cf4b88','#a848d3','#e3a231','#10e272','#ffffff','#191919','#838383','#a36e83','#4e9f94'].map((hex,i)=>({name:'Test '+i,hex}));
const sha=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
function setup(t:TestContext){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-webp-literal-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 function job(bytes:Buffer,extension:string,w:number,h:number,rotation:number,fabric='#ffffff',maxForms=6):ScreenJob{
  const file=crypto.randomUUID()+'.'+extension;fs.writeFileSync(path.join(dir,file),bytes);
  const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:220,height:220*h/w,rotation,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
  const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
  const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
  return {dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test:'+file,options:{technology:'plastisol',fabricHex:fabric,maxForms,book}};
 }
 const direct=(j:ScreenJob)=>inspectScreenV4NativeGroup(j.product,j.project,j.plan,j.uploadsDir,{maxSide:512,maxDiagnosticColors:8,maxNativeWork:15_000_000,maxPixels:524288,alphaFamilyOnly:true});
 return {dir,job,direct};
}
const signature=(a:ScreenJobResult['analysis'])=>({status:a.status,unconfirmed:!!a.formCountsUnconfirmed,inks:a.inks.length,keys:screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),codes:a.reviewCodes??[],roles:a.inks.map(c=>c.role).sort()});
function actualRun(t:TestContext){
 const w=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>w.terminate());
 return (j:ScreenJob)=>new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};w.once('message',r=>{clearTimeout(timeout);w.off('error',error);r?resolve(r):reject(Error('empty worker result'));});w.once('error',error);w.postMessage(j);});
}

function addChunk(b:Buffer,type:string,payload:Buffer){
 const out=Buffer.alloc(b.length+8+payload.length+(payload.length&1));out.set(b);out.writeUInt32LE(out.length-8,4);out.write(type,b.length,4,'ascii');out.writeUInt32LE(payload.length,b.length+4);out.set(payload,b.length+8);return out;
}
test('native lossless WebP decoder preserves the exact independent straight RGBA, not rounded renderer storage',async()=>{
 const source=await decodeScreenNativeDensityWebp(densityWebp,524288);
 assert.ok(source);assert.deepEqual([source.width,source.height],[309,241]);
 assert.equal(sha(Buffer.from(source.data)),'15192d79fa5115ef2ef06b61d60de258d4f3e94cf132e3658bdac7ecd24d0a9c');
 const p=decodeScreenV4NativePng(densityPng,{cropVisibleAlpha:false,maxPixels:524288,maxSide:2048,maxInputBytes:20*1024*1024});
 assert.equal(p.ok,true);if(!p.ok)throw Error('PNG fixture');
 assert.deepEqual(Buffer.from(source.data),Buffer.from(p.data));
 const im=await loadImage(densityWebp),cv=createCanvas(im.width,im.height),ctx=cv.getContext('2d');ctx.drawImage(im,0,0);
 assert.notDeepEqual(Buffer.from(ctx.getImageData(0,0,im.width,im.height).data),Buffer.from(source.data),'fractional canvas pixels are not exact source proof');
 assert.equal(await decodeScreenNativeDensityWebp(densityWebp,1),undefined);
 assert.equal(await decodeScreenNativeDensityWebp(Buffer.alloc(4*1024*1024+1),524288),undefined);
});
test('new density path rejects lossy, metadata, malformed and opaque input without changing the literal route',async()=>{
 const image=await loadImage(densityWebp),cv=createCanvas(image.width,image.height),ctx=cv.getContext('2d');ctx.drawImage(image,0,0);
 const b=Buffer.from(densityWebp);const bits=b.readUInt32LE(21);b.writeUInt32LE((bits&~0x3fff)|2048,21);
 const noAlphaHint=Buffer.from(densityWebp);noAlphaHint.writeUInt32LE(bits&~0x10000000,21);
 const extended=(alpha:boolean)=>{
  const out=Buffer.alloc(densityWebp.length+18);out.set(densityWebp.subarray(0,12));out.writeUInt32LE(out.length-8,4);
  out.write('VP8X',12,4,'ascii');out.writeUInt32LE(10,16);out[20]=alpha?0x10:0;out.writeUIntLE(309-1,24,3);out.writeUIntLE(241-1,27,3);out.set(densityWebp.subarray(12),30);return out;
 };
 assert.ok(await decodeScreenNativeDensityWebp(extended(true),524288),'ordinary extended still-alpha VP8L');
 const negatives=[cv.toBuffer('image/webp',85),addChunk(densityWebp,'ICCP',Buffer.of(1,2,3)),addChunk(densityWebp,'EXIF',Buffer.of(1,2,3)),addChunk(densityWebp,'ANIM',Buffer.alloc(6)),addChunk(densityWebp,'JUNK',Buffer.of(1)),densityWebp.subarray(0,densityWebp.length-1),densityPng,b,noAlphaHint,extended(false)];
 ctx.fillStyle='#ff0000';ctx.fillRect(0,0,cv.width,cv.height);negatives.push(cv.toBuffer('image/webp',100));
 for(const n of negatives)assert.equal(await decodeScreenNativeDensityWebp(n,524288),undefined);
});
function corruptPayload(){
 // Keep a valid RIFF and VP8L dimension/alpha header, but omit the entire
 // compressed pixel stream. The structural preflight still succeeds.
 const b=Buffer.alloc(26);b.set(densityWebp.subarray(0,25));
 b.writeUInt32LE(b.length-8,4);b.writeUInt32LE(5,16);return b;
}
test('structurally valid RIFF with a missing VP8L pixel stream declines safely and does not kill a subsequent worker call',async t=>{
 const b=corruptPayload();assert.deepEqual(webpPrintDimensions(b),{width:309,height:241});
 assert.equal(await decodeScreenNativeDensityWebp(b,524288),undefined);
 assert.ok(await decodeScreenNativeDensityWebp(densityWebp,524288));
 const s=setup(t);assert.equal((await s.direct(s.job(b,'webp',309,241,0))).reason,'unsupported-native');
 if(process.env.SCREEN_SEPARATION_V2==='0')return;
 const run=actualRun(t);
 try{const invalid=await run(s.job(b,'webp',309,241,0));assert.ok(invalid.analysis.status==='empty'||invalid.analysis.status==='manual'&&invalid.analysis.formCountsUnconfirmed,JSON.stringify(invalid));}
 catch(e){assert.match(String(e),/empty worker result/);}
 const good=await run(s.job(densityWebp,'webp',309,241,0,'#191919',6));
 assert.equal(good.analysis.inks.length,2);assert.equal(good.analysis.formCountsUnconfirmed,undefined);assert.equal(good.analysis.status,'ok');
});
test('strict native WebP requires actual replay, independent opaque geometry and full placement; partial-only shade and raster noise stay unproved',async t=>{
 const s=setup(t),j=s.job(tinyOpaque,'webp',333,251,11,'#191919',6);
 const q=await s.direct(j);assert.equal(q.reason,'accepted',JSON.stringify(q));assert.equal(q.sourceHash,sha(tinyOpaque));
 const h=q.hypotheses[0];assert.deepEqual(h.palette.map(c=>c.join(',')).sort(),['16,226,114','168,72,211','227,162,49'].sort());
 assert.ok(h.inkWitnesses.every(v=>v.nativePurePixels>0&&v.proxyPurePixels>0&&v.proxyContributionMass>0));
 assert.ok(h.maxAlphaError<=1&&h.maxPremultipliedError<=5&&h.meanPremultipliedError<=2);
 assert.equal(q.canPrice,false);assert.equal(h.physicalInkCountCertified,false);
 const clip=s.job(tinyOpaque,'webp',333,251,11);clip.plan.x0+=10;assert.equal((await s.direct(clip)).reason,'clip-or-crop');
 const wrong=s.job(tinyOpaque,'webp',334,251,11);assert.equal((await s.direct(wrong)).reason,'dimension-mismatch');
 for(const [b,w,h] of [[rasterNoise,381,249],[fractionalOnly,326,227]] as const){
  const p=await s.direct(s.job(b,'webp',w,h,0));assert.equal(p.reason,'no-native-proof',JSON.stringify(p));assert.equal(p.hypotheses.length,0);
 }
 const limited=await inspectScreenV4NativeGroup(j.product,j.project,j.plan,j.uploadsDir,{alphaFamilyOnly:true,maxNativeWork:1,maxPixels:524288});
 assert.notEqual(limited.reason,'accepted');
 assert.deepEqual(fs.readFileSync(path.join(s.dir,j.project.layers[0].file!)),tinyOpaque);
});
test('exact WebP density witness is invalidated when the source changes during async decoding/replay',async t=>{
 const s=setup(t),j=s.job(tinyOpaque,'webp',333,251,11),pending=s.direct(j);
 fs.writeFileSync(path.join(s.dir,j.project.layers[0].file!),densityWebp);
 const q=await pending;assert.equal(q.reason,'source-changed',JSON.stringify(q));assert.equal(q.hypotheses.length,0);
});
test('actual worker retains tiny opaque WebP spot, shared white and press cap without changing the proxy or source bytes',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const s=setup(t),run=actualRun(t);
 for(const cap of [2,6,12]){
  const j=s.job(tinyOpaque,'webp',333,251,11,'#191919',cap),proxy=()=>renderScreenProxy(j.product,j.project,j.plan,j.uploadsDir,undefined,512,{imageSmoothingEnabled:true});
  const before=await proxy(),a=await run(j),after=await proxy();
  assert.equal(sha(Buffer.from(before.rgba)),sha(Buffer.from(after.rgba)));
  assert.equal(a.analysis.formCountsUnconfirmed,undefined,JSON.stringify(a.analysis));
  assert.deepEqual(screenSourceInks(a.analysis.inks).map(c=>c.sourceHex).sort(),['#10e272','#a848d3','#e3a231'].sort());
  assert.equal(a.analysis.inks.length,4);assert.equal(a.analysis.status,cap<4?'manual':'ok');
  assert.equal(!!a.analysis.reviewCodes?.includes('form-limit'),cap<4);
  assert.deepEqual(fs.readFileSync(path.join(s.dir,j.project.layers[0].file!)),tinyOpaque);
 }
});
test('flat WebP density retains the buffered whole-frame witness, identical composition and ink visibility',async t=>{
 const s=setup(t),j=s.job(tinyOpaque,'webp',333,251,11,'#191919'),flat=structuredClone(j);flat.product.productMode='flat';
 const proxy=(q:ScreenJob)=>renderScreenProxy(q.product,q.project,q.plan,q.uploadsDir,undefined,512,{imageSmoothingEnabled:true});
 assert.ok(screenGroupCrop(flat.product,flat.project,flat.plan));
 assert.ok(screenGroupIsUnclippedForProof(flat.product,flat.project,flat.plan));
 assert.deepEqual(await proxy(j),await proxy(flat));
 const q=await s.direct(flat);assert.equal(q.reason,'accepted',JSON.stringify(q));
 assert.ok(q.hypotheses[0].inkWitnesses.every(v=>v.nativePurePixels>0&&v.proxyPurePixels>0&&v.proxyContributionMass>0));
 if(process.env.SCREEN_SEPARATION_V2!=='0'){
  const run=actualRun(t);assert.deepEqual(signature((await run(j)).analysis),signature((await run(flat)).analysis));
 }
 for(const offset of [0,.1,-10]){
  const cut=structuredClone(flat),l=cut.project.layers[0];l.rotation=0;l.cx=5+l.width/2+offset;Object.assign(cut.plan,layerExtent(l));
  assert.equal(screenGroupIsUnclippedForProof(cut.product,cut.project,cut.plan),false);
  assert.equal((await s.direct(cut)).reason,'clip-or-crop');
 }
 const notch=structuredClone(flat);notch.product.pieces[0].contour=[[0,0],[400,0],[400,400],[223,400],[223,160],[177,160],[177,400],[0,400]];
 assert.equal((await s.direct(notch)).reason,'clip-or-crop');
 const hole=structuredClone(flat);hole.product.pieces[0].contour=[[0,0],[400,0],[400,400],[0,400],[0,0],[170,170],[170,230],[230,230],[230,170],[170,170],[0,0]];
 assert.equal(screenGroupCrop(hole.product,hole.project,hole.plan)?.inner.length,2);
 assert.equal((await s.direct(hole)).reason,'clip-or-crop');
 const occluded=structuredClone(flat);occluded.project.layers.push({...occluded.project.layers[0],id:'cover'});assert.equal((await s.direct(occluded)).reason,'multi-layer');
 const clipped=structuredClone(flat);clipped.plan.x1-=1;assert.equal((await s.direct(clipped)).reason,'clip-or-crop');
});
test('actual upload and price use the same confirmed native density in PNG and fractional VP8L without changing originals',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 // Hooks run in registration order. Release SQLite before setup removes its directory on Windows.
 let close: (()=>void)|undefined;
 t.after(()=>close?.());
 const s=setup(t),adminToken='webp-density-api-test-token',app=createApp({dataDir:s.dir,adminToken});
 const server=app.app.listen(0,'127.0.0.1');
 close=()=>{server.close();app.close();};
 await once(server,'listening');
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=book;settings.maxForms=6;await send('/api/admin/screen-printing',{settings},'PUT',true);
 const j=s.job(densityWebp,'webp',309,241,0,'#191919');
 const product={...j.product,id:crypto.randomUUID(),status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 const flatProduct={...product,id:crypto.randomUUID(),productMode:'flat' as const,sizeMode:'fixed' as const,baseSize:FIXED_SIZE,sizes:[{name:FIXED_SIZE,scale:1}],printMarginMm:5};app.db.insertProduct(flatProduct);const flatPub=app.db.publishProduct(flatProduct,flatProduct.createdAt);
 const results:PriceResponse[]=[];
 for(const p of [pub,flatPub])for(const [b,kind] of [[densityPng,'png'],[densityWebp,'webp']] as const){
  const form=new FormData();form.set('file',new Blob([new Uint8Array(b)],{type:'image/'+kind}),'art.'+kind);
  const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.kind,kind);assert.equal(u.trimmed,false);assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),b);
  const l={...j.project.layers[0],file:u.file,id:crypto.randomUUID(),application:{technique:'screen',technology:'plastisol'}};
  const d={productId:p.id,productVersion:p.version,size:p.baseSize,quantity:55,color:'#191919',technique:SCREEN_NAME,layers:[l]};
  const quote=await send<PriceResponse>('/api/price',d);assert.ok(quote.price,JSON.stringify(quote));assert.equal(quote.screenGroups?.[0]?.forms,2);assert.ok(quote.screenGroups?.[0].analysis);
  assert.deepEqual(screenSourceInks(quote.screenGroups![0].analysis!.inks).map(c=>c.sourceHex),['#cf4b88']);
  results.push(quote);
 }
 for(const q of results.slice(1)){assert.equal(q.price?.total,results[0].price?.total);assert.deepEqual(signature(q.screenGroups![0].analysis!),signature(results[0].screenGroups![0].analysis!));}
});
