import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createCanvas} from '@napi-rs/canvas';
import {Worker} from 'node:worker_threads';
import {inspectScreenV4NativeGroup,inspectDiscreteNativeDensity} from '../lib/screenV4NativeGroup';
import {proposeV4AlphaFamily} from '../../shared/screenV4AlphaFamily';
import {renderScreenProxy} from '../lib/export';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
import type {ScreenGroupPlan} from '../../shared/screenPricing';

import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import type {V2Rgb} from '../../shared/screenV2Regions';
import {layerExtent} from '../../shared/prints';

const inks:V2Rgb[]=[[204,83,49],[27,78,188],[47,178,65]];
function* fixtures(){
 for(const [j,p] of [[inks[0],inks[1],inks[2]],[[13,128,172],[219,175,69],[183,64,141]] as V2Rgb[]].entries()){
  const w=713+j*30,h=511+j*11,rgba=new Uint8ClampedArray(w*h*4),s=.68+j*.09,levels=[255,228,198,160,119,89,52];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   if(x<33||x>=w-27||y<21||y>=h-19)continue;
   if(x>=Math.floor(w*.55)&&x<Math.floor(w*.55)+3&&y>=221&&y<261){rgba.set([...p[2],255],4*(y*w+x));continue;}
   const a=levels[(Math.floor(x/9)+3*Math.floor(y/13)+j)%levels.length],c=p[x<w/2?0:1],t=1-s*(1-a/255);
   rgba.set([...c.map(v=>Math.round(t*v)),a],4*(y*w+x));
  }
  yield {id:'independent-ladder-'+j,category:'density',w,h,rgba,truth:p.map(rgb=>({rgb})),s};
 }
}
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
function fixture(t:TestContext,w:number,h:number,data:Uint8ClampedArray,placement:Partial<Layer>={},canvasEncoded=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v4-native-group-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const bytes=canvasEncoded?(()=>{const cv=createCanvas(w,h),ctx=cv.getContext('2d'),im=ctx.createImageData(w,h);im.data.set(data);ctx.putImageData(im,0,0);return cv.toBuffer('image/png');})():encode(w,h,data);fs.writeFileSync(path.join(dir,file),bytes);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:80*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h,...placement};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};
 return {dir,bytes,product,project,plan,l};
}

for(const x of fixtures())if(x.category==='density')test(`discrete native ${x.id}: source endpoints, actual composition, and immutable input`,async t=>{
 const rawBefore=Buffer.from(x.rgba),f=fixture(t,x.w,x.h,x.rgba,{rotation:17,width:65,height:65*x.h/x.w},x.id.endsWith('-1'));
 const memBefore=process.memoryUsage(),started=performance.now(),p=await inspectScreenV4NativeGroup(f.product,f.project,f.plan,f.dir,{alphaFamilyOnly:true,maxNativeWork:15_000_000,maxPixels:524288});
 const memAfter=process.memoryUsage();
 t.diagnostic(`native ${Math.round(performance.now()-started)}ms, peak RSS ${Math.round(process.resourceUsage().maxRSS/1024)} MiB, heap ${Math.round(memBefore.heapUsed/1048576)}→${Math.round(memAfter.heapUsed/1048576)} MiB, RSS ${Math.round(memBefore.rss/1048576)}→${Math.round(memAfter.rss/1048576)} MiB, external ${Math.round(memBefore.external/1048576)}→${Math.round(memAfter.external/1048576)} MiB`);
 assert.equal(p.reason,'accepted',JSON.stringify(p));
 const h=p.hypotheses[0];assert.deepEqual(h.palette.slice().sort(),x.truth.map(v=>v.rgb).sort());
 assert.ok(h.inkWitnesses.every(v=>v.nativePurePixels>0&&v.proxyPurePixels>0&&v.proxyContributionMass>0));assert.equal(p.sourceHash,createHash('sha256').update(f.bytes).digest('hex'));
 assert.equal(p.canPrice,false);assert.equal(h.physicalInkCountCertified,false);
 assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),f.bytes);assert.deepEqual(Buffer.from(x.rgba),rawBefore);
});
test('discrete density does not merge an independent coherent partial-alpha shade or foreign hue',()=>{
 const x=[...fixtures()].find(x=>x.category==='density')!;
 const source=new Uint8ClampedArray(x.rgba);const c=x.truth[0].rgb,a=160,t=1-x.s*(1-a/255),shade=[...c.map(v=>Math.round(t*v)),a];
 const altered=(color:number[],rect:[number,number,number,number])=>{const d=new Uint8ClampedArray(source);for(let y=rect[1];y<rect[3];y++)for(let x0=rect[0];x0<rect[2];x0++)d.set(color,4*(y*x.w+x0));return d;};
 const stored=(d:Uint8ClampedArray)=>{const a=new Uint8ClampedArray(d);for(let i=0;i<a.length;i+=4){if(!a[i+3])continue;for(let c=0;c<3;c++)a[i+c]=Math.round(Math.round(a[i+c]*a[i+3]/255)*255/a[i+3]);}return a;};
 assert.equal(inspectDiscreteNativeDensity(altered(shade,[110,90,120,190]),x.w,x.h),undefined,'long authored line on same RGB ladder');
 assert.equal(inspectDiscreteNativeDensity(stored(altered(shade,[110,90,120,190])),x.w,x.h),undefined,'same structure after compositor quantization');
 assert.ok(inspectDiscreteNativeDensity(stored(source),x.w,x.h),'complete roundtrip positive proof');
 assert.equal(inspectDiscreteNativeDensity(altered(shade,[110,90,154,134]),x.w,x.h),undefined,'coherent partial fill');
 assert.equal(inspectDiscreteNativeDensity(altered([12,240,201,133],[110,90,112,92]),x.w,x.h),undefined,'tiny foreign hue');
 assert.equal(inspectDiscreteNativeDensity(source,x.w,x.h,1),undefined,'bounded work');
 const withAccent=altered([254,45,238,255],[110,90,112,92]),result=inspectDiscreteNativeDensity(withAccent,x.w,x.h);
 assert.ok(result?.palette.some(c=>c.join(',')==='254,45,238'),'retain tiny opaque authored accent');
});

test('large quantized PNG through the production worker recovers independent inks rather than one form per density',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const x=[...fixtures()][1],f=fixture(t,x.w,x.h,x.rgba,{},true);
 const plan:ScreenGroupPlan={...f.plan,quantity:55,technology:'plastisol',effects:[],members:[],widthMm:f.plan.x1-f.plan.x0,heightMm:f.plan.y1-f.plan.y0};
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const expected=x.truth.map(({rgb},i)=>({name:'Ink '+i,hex:'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('')}));
 for(const maxForms of [2,6,12]){
  const job:ScreenJob={dataDir:f.dir,uploadsDir:f.dir,fontManifest:null,product:f.product,project:f.project,plan,geometryKey:'large-quantized-test',options:{technology:'plastisol',fabricHex:'#191919',maxForms,book:expected}};
  const start=performance.now(),r=await new Promise<ScreenJobResult>((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};
   worker.once('message',result=>{clearTimeout(timeout);worker.off('error',error);result?resolve(result):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);
  });
  t.diagnostic(`worker ${Math.round(performance.now()-start)}ms cap=${maxForms}`);
  assert.equal(r.analysis.formCountsUnconfirmed,undefined,JSON.stringify(r.analysis));
  assert.deepEqual(screenSourceInks(r.analysis.inks).map(c=>c.sourceHex).sort(),expected.map(c=>c.hex).sort());
  assert.equal(r.analysis.inks.length,4);assert.equal(r.analysis.status,maxForms<4?'manual':'ok');
  assert.equal(!!r.analysis.reviewCodes?.includes('form-limit'),maxForms<4);
 }
 assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),f.bytes);
});

// Regression for the small-source fallback, after the independent frozen
// worker cohort. The geometry is rotated, and the same exact native witness
// must pass the unchanged group compositor/pure visibility verification.
test('small discrete density fallback replays actual rotated composition and refuses a coherent partial fill',async t=>{
 const w=425,h=238,rgb=[220,146,34] as V2Rgb,tile=11,s=.93,variant=6;
 const a=new Uint8ClampedArray(w*h*4),levels=[63,91,124,159,193,226];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  if(((x-w*.5)/(w*.47))**8+((y-h*.5)/(h*.45))**8>=1)continue;
  const tx=Math.floor((x+2)/tile),ty=Math.floor((y+1)/tile),mod=(tx*13+ty*17+2*variant)%11;
  const alpha=[2,5,8,10].includes(mod)?levels[(tx*11+ty*7+variant)%6]:255,t=1-s*(1-alpha/255);
  a.set([...rgb.map(v=>Math.round(t*v)),alpha],4*(y*w+x));
 }
 assert.equal(proposeV4AlphaFamily(a,w,h,{maxWork:15_000_000}).reason,'unexplained-visible','exercise fallback rather than the ordinary local proof');
 const original=Buffer.from(a),f=fixture(t,w,h,a,{rotation:17,width:65,height:65*h/w});
 const q=await inspectScreenV4NativeGroup(f.product,f.project,f.plan,f.dir,{alphaFamilyOnly:true,maxNativeWork:15_000_000,maxPixels:262144});
 assert.equal(q.reason,'accepted',JSON.stringify(q));assert.deepEqual(q.hypotheses[0].palette,[rgb]);
 assert.ok(q.hypotheses[0].inkWitnesses.every(v=>v.nativePurePixels>0&&v.proxyPurePixels>0&&v.proxyContributionMass>0));assert.equal(q.sourceHash,createHash('sha256').update(f.bytes).digest('hex'));
 assert.equal(q.canPrice,false);assert.equal(q.hypotheses[0].physicalInkCountCertified,false);
 assert.deepEqual(Buffer.from(a),original);assert.deepEqual(fs.readFileSync(path.join(f.dir,file)),f.bytes);
 const blockedBudget=await inspectScreenV4NativeGroup(f.product,f.project,f.plan,f.dir,{alphaFamilyOnly:true,maxNativeWork:1,maxPixels:262144});assert.notEqual(blockedBudget.reason,'accepted');
 const bad=new Uint8ClampedArray(a),alpha=124,tone=1-s*(1-alpha/255),shade=[...rgb.map(v=>Math.round(v*tone)),alpha];
 for(let y=75;y<132;y++)for(let x=92;x<137;x++)bad.set(shade,4*(y*w+x));
 const badFixture=fixture(t,w,h,bad,{rotation:17,width:65,height:65*h/w});
 const reject=await inspectScreenV4NativeGroup(badFixture.product,badFixture.project,badFixture.plan,badFixture.dir,{alphaFamilyOnly:true,maxNativeWork:15_000_000,maxPixels:262144});assert.notEqual(reject.reason,'accepted',JSON.stringify(reject));
});
