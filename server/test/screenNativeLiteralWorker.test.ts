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
