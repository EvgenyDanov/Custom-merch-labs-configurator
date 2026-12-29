import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {deflateSync} from 'node:zlib';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks,type ScreenAnalysis} from '../../shared/screenAnalysis';
import {diagnoseScreenRgbaV2} from '../../shared/screenAnalysisV2';
import type {Layer,Product,Project} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';

// Independent generic synthetic warm/neutral tone, dark typography and
// literal-gray controls. No customer raster or expected plate masks.
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Uint8Array){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;}
function png(rgba:Uint8ClampedArray,w:number,h:number,mul:number){
 const W=w*mul,H=h*mul,scan=Buffer.alloc(H*(1+W*4)),header=Buffer.alloc(13);header.writeUInt32BE(W);header.writeUInt32BE(H,4);header[8]=8;header[9]=6;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){let q=(Math.floor(y/mul)*w+Math.floor(x/mul))*4;scan.set(rgba.subarray(q,q+4),y*(1+W*4)+1+4*x);}
 return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('IDAT',deflateSync(scan)),chunk('IEND',new Uint8Array(0))]);
}
const hash=(x:number,y:number)=>((Math.imul(x+123,15485863)^Math.imul(y+57,32452843))>>>0)%997/997;
function scene(kind:string,w=384,h=256){
 const rgba=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const n=hash(x,y),n2=hash(x+301,y+217);
  let a=255,v:number[],base=kind.includes('muted')?[239,235,229]:kind.includes('cream')?[240,229,205]:[255,255,255];
  if(kind==='two-gray'){v=x<w/2?[104,104,104]:[123,123,123];}
  else if(kind==='close-gray'){v=x<w/2?[110,110,110]:[111,111,111];}
  else{
   const paperNoise=kind.includes('cream')||kind.includes('muted')?Math.round((n-.5)*7):0;
   v=base.map(q=>q+paperNoise);
   const photo=(x>24&&x<w-24&&y>95&&y<205);
   if(photo){
    const floor=kind.includes('grayonly')?105:65;
    let q=Math.round(floor+(190-floor)*(.50+.29*Math.sin(x*.038)*Math.cos(y*.071)+.19*(n-.5)));
    if(kind.includes('muted'))v=[q+3,q+1,q-3];else if(kind.includes('cream'))v=[q+5,q+2,q-3];else v=[q,q,q];
   }
   const text=y>16&&y<78&&y%11<=1&&x>20&&x<w-20&&(x%21)<16;
   if(text&&!kind.includes('notext')){
    const q=kind.includes('grayonly')?108:kind.includes('darktext')?18:Math.round(9+n2*19);
    v=kind.includes('cream')||kind.includes('muted')?[q+2,q+1,q]:[q,q,q];
   }
   if(kind==='grayonly-tiny'&&x===30&&y===85)v=[0,0,0];
   if(kind==='grayonly-darkmark'&&x>=30&&x<34&&y>=85&&y<89)v=[0,0,0];
   if(kind.includes('transparent')&&!photo&&!text)a=0;
  }
  rgba.set([...v,a],(y*w+x)*4);
 }
 return {rgba,w,h};
}

const book=[{name:'black',hex:'#000000'},{name:'dark gray',hex:'#252525'},{name:'gray',hex:'#75726c'},{name:'light gray',hex:'#c0c0c0'},{name:'paper',hex:'#f0e5cd'},{name:'white',hex:'#ffffff'},{name:'paper-gray-beige',hex:'#ece8e2'},{name:'deep warm black',hex:'#141312'}];
const keys=(a:ScreenAnalysis)=>screenSourceInks(a.inks).map(c=>c.sourceHex).sort();
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
function assertDarkConflict(a:ScreenAnalysis,paper:'warm'|'white'|'transparent'){
 assert.equal(a.status,'manual',JSON.stringify(a));assert.equal(a.formCountsUnconfirmed,true,JSON.stringify(a));
 assert.ok(a.reviewCodes?.includes('complex'),JSON.stringify(a));
 const source=keys(a);
 assert.ok(source.some(c=>Math.max(...rgb(c))<=24),JSON.stringify(a));
 if(paper==='warm')assert.ok(source.some(c=>{const [r,g,b]=rgb(c);return b>=210&&r-g>=2&&g-b>=2;}),JSON.stringify(a));
 if(paper==='white')assert.ok(source.includes('#ffffff'),JSON.stringify(a));
 if(paper==='transparent')assert.ok(!source.includes('#ffffff'),JSON.stringify(a));
}
test('neutral endpoint reachability: source dark typography must not be priced by a light tonal anchor',()=>{
 const {rgba,w,h}=scene('muted-darktext');
 const a=diagnoseScreenRgbaV2(rgba,w,h,{fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book});
 assertDarkConflict(a.analysis,'warm');
 assert.equal(a.decision,'uncertain-review',JSON.stringify(a.analysis));
 // This is a safety veto, not forged positive reconstruction or a
 // forced target count.
 assert.equal(a.reconstruction?.accepted,false);
});
test('actual smooth canonical worker rejects unreachable dark tone under white plastisol, without merging literal grays',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-neutral-worker-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:620,height:800,contour:[[0,0],[620,0],[620,800],[0,800]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:62,lengthCm:80,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 async function ask(job:ScreenJob){
  return await new Promise<ScreenJobResult>((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);
   const error=(e:Error)=>{clearTimeout(timeout);reject(e);};
   worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);
  });
 }
 for(const [kind,mul,paper] of [['muted-darktext',2,'warm'],['muted-darktext',4,'warm'],['white-darktext',1,'white'],['transparent-darktext',1,'transparent'],['two-gray',1,'literal']] as const){
  const {rgba,w,h}=scene(kind),bytes=png(rgba,w,h,mul),W=w*mul,H=h*mul;
  const file=crypto.createHash('md5').update(kind+':'+mul).digest('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5')+'.png';
  fs.writeFileSync(path.join(dir,file),bytes);
  const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:310,cy:400,width:253,height:253*H/W,rotation:0,visible:true,srcWidthPx:W,srcHeightPx:H},b=layerExtent(l);
  const project:Project={id:'o',productId:'p',productVersion:1,color:'#ffffff',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
  const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А4',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
  const job=(maxForms:number):ScreenJob=>({dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'fixed-geometry',options:{technology:'plastisol',fabricHex:'#ffffff',maxForms,book}});
  const a=await ask(job(6));assert.equal(a.visible,true);
  if(paper==='literal'){
   assert.equal(a.analysis.status,'ok');assert.deepEqual(keys(a.analysis),['#686868','#7b7b7b']);
   for(const cap of [1,12]){
    const r=await ask(job(cap));assert.deepEqual(keys(r.analysis),keys(a.analysis));assert.equal(r.analysis.inks.length,2);
    if(cap===1)assert.ok(r.analysis.reviewCodes?.includes('form-limit'),JSON.stringify(r.analysis));
    else assert.equal(r.analysis.status,'ok');
   }
  }else{
   assertDarkConflict(a.analysis,paper);
   // Test both a lower and higher machine limit on one real false-gray
   // source. The observed role inventory/uncertainty must not depend on
   // capacity or permit a cheaper quote.
   if(kind==='muted-darktext'&&mul===2)for(const cap of [2,12]){
    const r=await ask(job(cap));assertDarkConflict(r.analysis,paper);assert.deepEqual(keys(r.analysis),keys(a.analysis));
   }
  }
  assert.deepEqual(fs.readFileSync(path.join(dir,file)),bytes);
 }
});
