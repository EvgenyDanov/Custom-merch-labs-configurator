import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {deflateSync} from 'node:zlib';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,Project} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
const colors=[[204,83,49],[27,78,188]] as const,levels=[255,225,199,171,141,100],file='12345678-4321-1234-4321-123456789abc.png',w=256,h=192;
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Uint8Array){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;}
function png(accent=false){
 const scan=Buffer.alloc(h*(1+w*4)),header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=levels[(Math.floor(x/4)+2*Math.floor(y/4))%6],c=colors[x<w/2?0:1],t=1-.85*(1-a/255);
  const i=y*(1+w*4)+1+4*x;scan.set(accent&&x>=25&&x<33&&y>=23&&y<113?[26,230,30,15]:[...c.map(v=>Math.round(t*v)),a],i);
 }
 return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('IDAT',deflateSync(scan)),chunk('IEND',new Uint8Array(0))]);
}
test('actual worker can recover two-ink alpha family from original PNG after rotated group sampling',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-density-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:65,height:65*h/w,rotation:17,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А4',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
 const bytes=png();fs.writeFileSync(path.join(dir,file),bytes);
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const book=colors.map((c,i)=>({name:'Test '+i,hex:'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('')}));
 async function run(maxForms:number){
  const job:ScreenJob={dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test',options:{technology:'plastisol',fabricHex:'#191919',maxForms,book}},start=performance.now();
  const result=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);});
  t.diagnostic('worker '+Math.round(performance.now()-start)+'ms');return result.analysis;
 }
 for(const cap of [2,6,12]){
  const a=await run(cap);assert.equal(a.formCountsUnconfirmed,undefined,JSON.stringify(a));assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),['#1b4ebc','#cc5331']);assert.equal(a.inks.length,3);if(cap===2)assert.ok(a.reviewCodes?.includes('form-limit'));else assert.equal(a.status,'ok');
 }
 assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
 fs.writeFileSync(path.join(dir,file),png(true));const negative=await run(6);
 assert.ok(negative.formCountsUnconfirmed||screenSourceInks(negative.inks).length!==2||!negative.reason?.includes('проверены по оригинальному PNG'));
});
