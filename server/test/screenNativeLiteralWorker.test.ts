import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {createCanvas} from '@napi-rs/canvas';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,Project} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';

test('native literal paint evidence preserves actual thin source colors, shared white, caps and original PNG',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-literal-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file='bb171717-3210-1234-3210-000000000001.png',w=790,h=610,canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
 const keys=['#d23c60','#257bab','#ffffff','#21360b'];
 for(let k=0;k<3;k++){ctx.fillStyle=keys[k];const x=Math.floor(w*k/3);ctx.fillRect(x,0,Math.floor(w*(k+1)/3)-x,h);}
 ctx.fillStyle=keys[3];ctx.fillRect(81,83,2,70);
 const bytes=canvas.toBuffer('image/png');fs.writeFileSync(path.join(dir,file),bytes);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:260,height:260*h/w,rotation:13,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const book=keys.map((hex,i)=>({name:'Test '+i,hex}));
 async function run(fabric:string,maxForms:number){
  const job:ScreenJob={dataDir:dir,uploadsDir:dir,fontManifest:null,product,project:{...project,color:fabric},plan,geometryKey:'test:'+fabric,options:{technology:'plastisol',fabricHex:fabric,maxForms,book}};
  return await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);});
 }
 for(const [fabric,cap] of [['#191919',2],['#191919',6],['#ffffff',12]] as const){
  const {analysis:a}=await run(fabric,cap);assert.equal(a.formCountsUnconfirmed,undefined,JSON.stringify(a));assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),[...keys].sort());assert.equal(a.inks.length,4);assert.equal(a.inks.filter(x=>x.role==='underbase').length,Number(fabric!=='#ffffff'));if(fabric!=='#ffffff')assert.equal(a.inks.find(x=>x.role==='underbase')?.whiteArtwork?.sourceHex,'#ffffff');if(cap===2)assert.ok(a.reviewCodes?.includes('form-limit'));else assert.equal(a.status,'ok');
 }
 assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
});

test('actual worker treats RGB8 color-key and equivalent RGBA8 literal placements identically',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-rgb-key-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const {deflateSync}=await import('node:zlib');
 const chunk=(type:string,data:Uint8Array)=>{const a=Buffer.alloc(data.length+12);a.writeUInt32BE(data.length);a.write(type,4,4,'ascii');a.set(data,8);let c=0xffffffff;
  for(let i=4;i<8+data.length;i++){c^=a[i];for(let j=0;j<8;j++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}a.writeUInt32BE((c^0xffffffff)>>>0,a.length-4);return a;};
 const w=137,h=103,key=[1,3,7],palette=[[19,89,52],[20,90,54],[178,46,74]];
 const keys=palette.map(p=>'#'+p.map(v=>v.toString(16).padStart(2,'0')).join(''));
 function encode(rgbKey:boolean){
  const n=rgbKey?3:4,scan=Buffer.alloc(h*(1+w*n)),header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=rgbKey?2:6;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const k=x>=7&&x<=66&&y>=7&&y<=93?0:x>=83&&x<=122&&y>=12&&y<=89?2:x>=67&&x<=69&&y>=34&&y<=67?1:-1;
   scan.set(rgbKey?(palette[k]??key):k<0?[0,0,0,0]:[...palette[k],255],y*(1+w*n)+1+n*x);
  }
  return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),...(rgbKey?[chunk('tRNS',Buffer.of(0,1,0,3,0,7))]:[]),chunk('IDAT',deflateSync(scan)),chunk('IEND',new Uint8Array())]);
 }
 const files=['cc171717-3210-1234-3210-000000000001.png','cc171717-3210-1234-3210-000000000002.png'],bytes=files.map((_,i)=>encode(!!i));files.forEach((f,i)=>fs.writeFileSync(path.join(dir,f),bytes[i]));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const book=keys.map((hex,i)=>({name:'Test '+i,hex}));
 const {renderScreenProxy}=await import('../lib/export');
 for(const cap of [3,6]){
  const outputs=[];for(const file of files){
   const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:220,height:220*h/w,rotation:17,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
   const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
   const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
   const job:ScreenJob={dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test',options:{technology:'plastisol',fabricHex:'#191919',maxForms:cap,book}};
   const r=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);});
   const proxy=await renderScreenProxy(product,project,plan,dir);outputs.push({analysis:r.analysis,rgba:proxy.rgba});
  }
  assert.deepEqual(outputs[0].rgba,outputs[1].rgba);
  for(const {analysis:a} of outputs){assert.equal(a.formCountsUnconfirmed,undefined,JSON.stringify(a));assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),keys.slice().sort());assert.equal(a.inks.length,4);if(cap===3)assert.ok(a.reviewCodes?.includes('form-limit'));else assert.equal(a.status,'ok');}
 }
 files.forEach((f,i)=>assert.deepEqual(fs.readFileSync(path.join(dir,f)),bytes[i]));
});
