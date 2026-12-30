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
import {defaultScreenSettings} from '../../shared/screenSettings';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {inspectScreenV5StraightGroup} from '../lib/screenV5StraightGroup';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
// Authored synthetic lossless fixtures: three fields, a thin 2px band,
// and an off-chord 4×5 accent. The second includes binary-alpha holes.
// Independently encoded VP8L; no external image or encoder at test time.
const opaque=Buffer.from('UklGRsIAAABXRUJQVlA4TLUAAAAvFUOYACdAmG0EMP/PKOZzIKdCmG1kMYYhTOj8HydApG2jYULHJursFuc/9jVAUt+BQSRJTv4BA1jAwhsgnH9h5NwR/Z+A4P8v9XbbI6JJm97zH//xH//xH//xH//xH//xH//xH//xH//xH/+dKx3/8R//8R//8R//8R//8R///Qgr5aNt5vzHf/zHf/zHf/z3nbfh/Md//Md//Md//Md//Md//Md//Md//Md//Md/Fwr/f6ACAA==','base64');
const transparent=Buffer.from('UklGRnABAABXRUJQVlA4TGQBAAAvKoOBEC9AFmCyf/5PFPkEkgpZgMkoxhBCQvkfCRAJkHCBoTZH2bw4/wHYN5VWE98BcgC2cRt88G83uDboDBmAH+w/je0IvZATEf2fANT/D+f16xN4+/j1Aby8/vr1X/1X/9V/9V/9V//Vf884EdsXBOLoZQBnnfgR5w4fFk7wiLWxI1aHjlgfOcIxcbCcvMF00gbbyRp9kDUYT9LohKTBenJGL+QM5pMyuiFlsJ+M0Q/XfPie+eJNBW4p+LACJRIfVui2gjcVulTwG/CKT34TMtopZHKbmNFMMZPXBI1WCpqcJmo0UtTkM2GTyyht8hjljRYKnGigyInLFDpxkWInrRglTzyb9gdOOs8ofxIP6XjoJHGHzrrx9Rm31fVf/Vf/1X/1X/1X/9V/9V/9d3fqdHqsZ1//1X/1X/1X/9V/d4R++fqv/qv/6r/6r/6r/+q/+q/+q//qv/qv/qv/ngio/x/FAw==','base64');
const chord=Buffer.from('UklGRmAAAABXRUJQVlA4TFQAAAAv+oHeABdwCrdTuJ3Cbf4D76CQkSRpeY7nDvFHHYCriP5PQAX3kTtfbuM//uM//uM//uM//uM//uM//uM//uM//uM//uM//uM//uM//uM//uO/Dxo=','base64');
const partial=Buffer.from('UklGRiYBAABXRUJQVlA4TBoBAAAvhIP8EC9AJm1zl/p/pmCeJmY2CAJILFJpkuXGXIAggIQhmEB2GWqzNQgkbWw+nvyx7wmk6vcaCziIbVup0ABWgQRE4AXAfv88isOK6P8EhB04478nKPNraYYQ6mJp8p8GtW/t+I//+I//+I//bguWIv/xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//tAM3If/zHf/zHf/zHf/zHf/zHf/zHf/zHf/zHf/zHf/z3XCeP+mcZX8t//Md//Md//Md//Md//Md//Md//Md//LfkliX/8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//8R//XRVtqvz3rAI=','base64');
const keys=['#ce2749','#2b75b9','#f3dba8','#41802d','#69309a'];
const book=[...keys,'#ffffff','#141414','#828282','#f0f0f0'].map((hex,i)=>({name:'Test '+i,hex}));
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
 const direct=(j:ScreenJob)=>inspectScreenV5StraightGroup(j.product,j.project,j.plan,j.uploadsDir,{maxSide:512,maxColors:8,maxPixels:1048576});
 return {dir,job,direct};
}
async function asPng(b:Buffer){const i=await loadImage(b),c=createCanvas(i.width,i.height),ctx=c.getContext('2d');ctx.drawImage(i,0,0);return {png:c.toBuffer('image/png'),w:i.width,h:i.height};}
const signature=(a:ScreenJobResult['analysis'])=>({status:a.status,unconfirmed:!!a.formCountsUnconfirmed,inks:a.inks.length,keys:screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),codes:a.reviewCodes??[],roles:a.inks.map(c=>c.role).sort()});
test('equivalent static binary lossless WebP and PNG preserve thin native spot inks, cap and white-base semantics in actual worker',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const s=setup(t),worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const run=(j:ScreenJob)=>new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(j);});
 for(const [b,rotation,fabric,cap] of [[opaque,0,'#ffffff',6],[transparent,11,'#191919',5],[transparent,27,'#191919',12]] as const){
  const {png,w,h}=await asPng(b),wJob=s.job(b,'webp',w,h,rotation,fabric,cap),pJob=s.job(png,'png',w,h,rotation,fabric,cap);
  const exact=await s.direct(wJob);assert.equal(exact.reason,'accepted',JSON.stringify(exact));assert.equal(exact.sourceHash,sha(b));assert.equal(exact.witnesses.length,5);
  const wr=await run(wJob),pr=await run(pJob);assert.deepEqual(signature(wr.analysis),signature(pr.analysis));
  assert.deepEqual(screenSourceInks(wr.analysis.inks).map(c=>c.sourceHex).sort(),[...keys].sort());
  assert.equal(wr.analysis.formCountsUnconfirmed,undefined);assert.equal(wr.analysis.inks.length,fabric==='#ffffff'?5:6);
  assert.equal(wr.analysis.status,cap===5?'manual':'ok');
  assert.deepEqual(fs.readFileSync(path.join(s.dir,wJob.project.layers[0].file!)),b);assert.deepEqual(fs.readFileSync(path.join(s.dir,pJob.project.layers[0].file!)),png);
 }
});
function addChunk(b:Buffer,type:string,payload:Buffer){
 const out=Buffer.alloc(b.length+8+payload.length+(payload.length&1));out.set(b);out.writeUInt32LE(out.length-8,4);out.write(type,b.length,4,'ascii');out.writeUInt32LE(payload.length,b.length+4);out.set(payload,b.length+8);return out;
}
test('lossy, fractional native alpha, profile and malformed WebP cannot obtain a literal witness; existing chord veto stays intact',async t=>{
 const s=setup(t),{w,h}=await asPng(opaque),cv=createCanvas(w,h),ctx=cv.getContext('2d');ctx.drawImage(await loadImage(opaque),0,0);
 const lossy=cv.toBuffer('image/webp',85),negative=[lossy,addChunk(opaque,'ICCP',Buffer.of(1,2,3)),addChunk(opaque,'EXIF',Buffer.of(1,2,3)),addChunk(opaque,'ANIM',Buffer.alloc(6)),opaque.subarray(0,opaque.length-1),Buffer.from(await asPng(opaque).then(x=>x.png))];
 for(const b of negative){const q=await s.direct(s.job(b,'webp',w,h,0));assert.equal(q.reason,'unsupported-native',JSON.stringify(q));assert.equal(q.renderPasses,0);}
 const p=await asPng(partial),r=await s.direct(s.job(partial,'webp',p.w,p.h,0));assert.equal(r.reason,'unsupported-native');assert.equal(r.renderPasses,0);
 const c=await asPng(chord),q=await s.direct(s.job(chord,'webp',c.w,c.h,0));assert.equal(q.reason,'ambiguous-edge-color');
 const clipped=s.job(opaque,'webp',w,h,11);clipped.plan.x0+=10;assert.equal((await s.direct(clipped)).reason,'clip-or-crop');
 const wrong=s.job(opaque,'webp',w+1,h,0);assert.equal((await s.direct(wrong)).reason,'dimension-mismatch');
});
test('exact WebP witness invalidated if source changes during async renderer read',async t=>{
 const s=setup(t),{w,h}=await asPng(opaque),j=s.job(opaque,'webp',w,h,0),pending=s.direct(j);
 fs.writeFileSync(path.join(s.dir,j.project.layers[0].file!),transparent);
 const q=await pending;assert.equal(q.reason,'source-changed',JSON.stringify(q));assert.equal(q.witnesses.length,0);
});

test('actual upload and price endpoint quote identical PNG and VP8L without changing source files',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 // Hooks run in registration order. Release SQLite before setup removes its directory on Windows.
 let close: (()=>void)|undefined;
 t.after(()=>close?.());
 const s=setup(t),adminToken='webp-literal-api-test-token',app=createApp({dataDir:s.dir,adminToken});
 const server=app.app.listen(0,'127.0.0.1');
 close=()=>{server.close();app.close();};
 await once(server,'listening');
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=book;settings.maxForms=6;await send('/api/admin/screen-printing',{settings},'PUT',true);
 const {png,w,h}=await asPng(opaque),j=s.job(opaque,'webp',w,h,0);
 const product={...j.product,id:crypto.randomUUID(),status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 const results:PriceResponse[]=[];
 for(const [b,kind] of [[png,'png'],[opaque,'webp']] as const){
  const form=new FormData();form.set('file',new Blob([new Uint8Array(b)],{type:'image/'+kind}),'art.'+kind);
  const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.kind,kind);assert.equal(u.trimmed,false);assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),b);
  const l={...j.project.layers[0],file:u.file,id:crypto.randomUUID(),application:{technique:'screen',technology:'plastisol'}};
  const d={productId:product.id,productVersion:pub.version,size:'M',quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[l]};
  const quote=await send<PriceResponse>('/api/price',d);assert.ok(quote.price,JSON.stringify(quote));assert.equal(quote.screenGroups?.[0]?.forms,5);assert.ok(quote.screenGroups?.[0].analysis);
  results.push(quote);
 }
 assert.equal(results[0].price?.total,results[1].price?.total);
 assert.deepEqual(signature(results[0].screenGroups![0].analysis!),signature(results[1].screenGroups![0].analysis!));
});
