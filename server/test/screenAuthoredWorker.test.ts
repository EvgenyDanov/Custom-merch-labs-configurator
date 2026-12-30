import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {DEFAULT_TYPOGRAPHY} from '../../shared/textTypography';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {analyzeScreenRgbaV2} from '../../shared/screenAnalysisV2';
import {renderScreenProxy} from '../lib/export';
import type {Layer,Product,Project} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';

const file='12345678-4321-1234-4321-123456789abc.svg';
const text=(id:string,color:string,cx:number,cy:number,rotation=17):Layer=>({id,pieceId:'front',type:'text',text:'ПЕЧАТЬ',color,cx,cy,width:55,height:16,rotation,visible:true,typography:{...DEFAULT_TYPOGRAPHY}});
const colors=['#7f4617','#804718','#ffffff','#235578'];
const book=colors.map((hex,i)=>({name:'Test '+i,hex}));
const inkKeys=(a:ScreenJobResult['analysis'])=>screenSourceInks(a.inks).map(x=>x.sourceHex.toLowerCase()).sort();
for(const clockJump of [undefined,'svg','text'] as const)test('actual worker recognizes verified authored sources without double white underbase and preserves existing confirmed keys'+(clockJump?' (elapsed-clock jump: '+clockJump+')':''),async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-authored-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const worker=new Worker(new URL(clockJump?'./helpers/screenAuthoredClockProbe.ts':'../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],workerData:clockJump,resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});
 t.after(()=>worker.terminate());
 if(clockJump)await new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('clock probe not ready')),12000);worker.once('message',r=>{clearTimeout(timeout);r==='ready'?resolve():reject(Error('unexpected clock probe response'));});worker.once('error',e=>{clearTimeout(timeout);reject(e);});});
 async function run(layers:Layer[],fabricHex:string,maxForms=6){
   const b=layers.map(layerExtent),project:Project={id:'o',productId:'p',productVersion:1,color:fabricHex,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers};
   const x0=Math.min(...b.map(x=>x.x0)),x1=Math.max(...b.map(x=>x.x1)),y0=Math.min(...b.map(x=>x.y0)),y1=Math.max(...b.map(x=>x.y1));
   const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:layers.map((_,i)=>i),layerIds:layers.map(l=>l.id),x0,x1,y0,y1,format:'А4',quantity:55,widthMm:x1-x0,heightMm:y1-y0,technology:'plastisol',effects:[],members:[]};
   const options:ScreenJob['options']={technology:'plastisol',fabricHex,maxForms,book};
   const input:ScreenJob={dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test',options};
   const result=await new Promise<ScreenJobResult>((resolve,reject)=>{
     const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);
     const error=(e:Error)=>{clearTimeout(timeout);reject(e);};
     worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});
     worker.once('error',error);worker.postMessage(input);
   });
   const proxy=await renderScreenProxy(product,project,plan,dir);
   return {result,baseline:analyzeScreenRgbaV2(proxy.rgba,proxy.width,proxy.height,options)};
 }
 const textLayers=[text('a',colors[0],48,40),text('b',colors[1],68,60),text('c',colors[2],60,84)];
 const a=await run(textLayers,'#191919'),b=await run(textLayers,'#ffffff');
 for(const {result} of [a,b]){assert.deepEqual(inkKeys(result.analysis),colors.slice(0,3).sort(),JSON.stringify(result));assert.equal(result.analysis.inks.length,3);assert.equal(result.analysis.formCountsUnconfirmed,undefined);}
 assert.equal(a.result.analysis.inks[0].whiteArtwork?.sourceHex,'#ffffff');
 assert.ok(b.result.analysis.inks.some(x=>x.role==='ink'&&x.sourceHex==='#ffffff'));
 const source='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160"><rect x="8" y="10" width="145" height="140" fill="#7f4617"/><rect x="162" y="10" width="145" height="140" fill="#ffffff"/><path d="M 153 25 L 160 25 L 160 145 L 153 145 Z" fill="#804718"/></svg>';
 fs.writeFileSync(path.join(dir,file),source);
 const layer:Layer={id:'svg',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:40,rotation:17,visible:true,srcWidthPx:320,srcHeightPx:160};
 const c=await run([layer],'#191919',2);
 assert.deepEqual(inkKeys(c.result.analysis),[colors[0],colors[2],colors[1]].sort(),JSON.stringify(c.result));
 assert.equal(c.result.analysis.inks.length,3);assert.ok(c.result.analysis.reviewCodes?.includes('form-limit'));
 assert.equal(c.result.analysis.inks[0].whiteArtwork?.sourceHex,'#ffffff');assert.equal(fs.readFileSync(path.join(dir,file),'utf8'),source);
 // At least one real authored source needs the source proof; existing exact
 // palettes are kept unchanged (including effect source IDs).
 const exact=await run([text('exact','#ffffff',60,60)],'#191919');
 assert.deepEqual(exact.result.analysis,exact.baseline);
 const pairs=[a,b,c,exact];
 for(const p of pairs)if(!p.baseline.formCountsUnconfirmed&&p.baseline.status!=='empty'&&inkKeys(p.baseline).join()===inkKeys(p.result.analysis).join()&&p.baseline.inks.length===p.result.analysis.inks.length)
   assert.deepEqual(p.result.analysis,p.baseline);
 assert.ok([a,b].some(p=>p.result.analysis.reason?.includes('авторскими элементами')),JSON.stringify([a,b]));
 assert.ok(c.result.analysis.reason?.includes('авторскими элементами'),JSON.stringify(c));
 const unsupported='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160"><defs><linearGradient id="g"><stop offset="0" stop-color="#7f4617"/><stop offset="0.5" stop-color="#514e48"/><stop offset="1" stop-color="#235578"/></linearGradient></defs><rect width="320" height="160" fill="url(#g)"/></svg>';
 fs.writeFileSync(path.join(dir,file),unsupported);
 const rejected=await run([layer],'#191919');
 assert.deepEqual(rejected.result.analysis,rejected.baseline);
 assert.ok(!rejected.result.analysis.reason?.includes('авторскими элементами'));
});
