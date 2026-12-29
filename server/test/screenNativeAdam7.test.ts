import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {renderScreenProxy} from '../lib/export';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import {layerExtent} from '../../shared/prints';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,Project} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob,ScreenJobResult} from '../lib/screenQuote';
import {decodeScreenV4NativePng} from '../lib/screenV4NativePng';

const sig=Buffer.from([137,80,78,71,13,10,26,10]);
// Independent encoder uses the published repeating pass-order map rather
// than the decoder's origin/step iteration.
const passMap=[
 [1,6,4,6,2,6,4,6],
 [7,7,7,7,7,7,7,7],
 [5,6,5,6,5,6,5,6],
 [7,7,7,7,7,7,7,7],
 [3,6,4,6,3,6,4,6],
 [7,7,7,7,7,7,7,7],
 [5,6,5,6,5,6,5,6],
 [7,7,7,7,7,7,7,7],
];
function chunk(name:string,data=Buffer.alloc(0)){
 const t=Buffer.from(name,'ascii'),buf=Buffer.alloc(12+data.length);buf.writeUInt32BE(data.length);t.copy(buf,4);data.copy(buf,8);
 let c=0xffffffff;
 for(const byte of Buffer.concat([t,data])){c^=byte;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}
 buf.writeUInt32BE((c^0xffffffff)>>>0,8+data.length);return buf;
}
function header(w:number,h:number,kind=6,depth=8,interlace=1){
 const d=Buffer.alloc(13);d.writeUInt32BE(w);d.writeUInt32BE(h,4);d[8]=depth;d[9]=kind;d[12]=interlace;return chunk('IHDR',d);
}
function native(w:number,h:number,scan:Buffer,extra:Buffer[]=[],kind=6,depth=8,interlace=1,compressed=deflateSync(scan)){
 return Buffer.concat([sig,header(w,h,kind,depth,interlace),...extra,chunk('IDAT',compressed),chunk('IEND')]);
}
function predict(f:number,a:number,b:number,c:number){
 if(f===0)return 0;if(f===1)return a;if(f===2)return b;if(f===3)return (a+b)>>1;
 const distances=[Math.abs(b-c),Math.abs(a-c),Math.abs(a+b-2*c)];
 return [a,b,c][distances.indexOf(Math.min(...distances))];
}
function encoded(w:number,h:number,kind:number,depth:number,alphaOverride?:number){
 const n=kind===3?Math.min(19,2**depth):0,channels=kind===6?4:kind===2?3:kind===4?2:1;
 const palette=Buffer.from(Array.from({length:3*n},(_,i)=>(i*31+29)%256)),alpha=Buffer.from(Array.from({length:Math.max(n-1,0)},(_,i)=>alphaOverride??[0,1,128,255][i%4]));
 const samples=new Uint8Array(w*h*channels),expected=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=y*w+x,a=alphaOverride??[0,1,15,127,254,255][(x+y)%6],r=(x*91+y*111)%256,g=(x*57+y*19)%256,b=(y*133+x*73)%256;
  if(kind===3){const k=(x*3+y*5)%n;samples[p]=k;expected.set([palette[3*k],palette[3*k+1],palette[3*k+2],alpha[k]??255],4*p);}
  else if(kind===0||kind===4){samples[p*channels]=r;if(kind===4)samples[p*channels+1]=a;expected.set([r,r,r,kind===4?a:255],4*p);}
  else{samples.set(kind===6?[r,g,b,a]:[r,g,b],p*channels);expected.set([r,g,b,kind===6?a:255],4*p);}
 }
 return {scan:encodeScan(samples,w,h,kind,depth),expected,extra:kind===3?[chunk('PLTE',palette),chunk('tRNS',alpha)]:[]};
}
function encodeScan(samples:Uint8Array,w:number,h:number,kind:number,depth:number,interlace=true){
 const channels=kind===6?4:kind===2?3:kind===4?2:1;
 const all:Buffer[]=[];
 for(let pass=1;pass<=(interlace?7:1);pass++){
  let previous:Buffer|undefined,pr=0;
  for(let y=0;y<h;y++){
   const pixels:number[]=[];
   for(let x=0;x<w;x++)if(!interlace||passMap[y%8][x%8]===pass)pixels.push(...samples.subarray(channels*(y*w+x),channels*(y*w+x+1)));
   if(!pixels.length)continue;
   const raw=kind===3&&depth!==8?Buffer.alloc(Math.ceil(pixels.length*depth/8),255):Buffer.from(pixels);
   if(kind===3&&depth!==8)for(let i=0;i<pixels.length;i++){const pos=Math.floor(i*depth/8),shift=8-depth-(i*depth%8),mask=((1<<depth)-1)<<shift;raw[pos]=(raw[pos]&~mask)|(pixels[i]<<shift);}
   const filter=(pass+pr++)%5,row=Buffer.alloc(raw.length+1);row[0]=filter;
   for(let x=0;x<raw.length;x++){const left=x>=channels?raw[x-channels]:0,up=previous?.[x]??0,corner=x>=channels?previous?.[x-channels]??0:0;row[1+x]=(raw[x]-predict(filter,left,up,corner))&255;}
   previous=raw;all.push(row);
  }
 }
 return Buffer.concat(all);
}
const opts={allowAdam7:true};
test('opt-in Adam7 decodes exact straight bytes for all previously supported kinds, depths and tiny dimensions',()=>{
 const kinds=[[6,8],[2,8],[0,8],[4,8],[3,1],[3,2],[3,4],[3,8]];
 for(const [kind,depth] of kinds)for(const [w,h] of [[1,1],[1,11],[11,1],[2,3],[5,7],[19,13],[25,39]]){
  const e=encoded(w,h,kind,depth),f=native(w,h,e.scan,e.extra,kind,depth),before=Buffer.from(f);
  assert.deepEqual(decodeScreenV4NativePng(f),{ok:false,reason:'unsupported-interlace'});
  const r=decodeScreenV4NativePng(f,opts);assert.ok(r.ok,JSON.stringify({kind,depth,w,h,r}));assert.deepEqual(r.data,e.expected);assert.deepEqual(f,before);
 }
});
test('Adam7 alpha crop is exact after coordinate scatter, including hidden RGB and empty art',()=>{
 const {scan,expected}=encoded(19,13,6,8),f=native(19,13,scan);
 const r=decodeScreenV4NativePng(f,{...opts,cropVisibleAlpha:true});assert.ok(r.ok);
 // Outside visible artwork determined independently from original RGBA.
 const xs:number[]=[],ys:number[]=[];for(let y=0;y<13;y++)for(let x=0;x<19;x++)if(expected[4*(y*19+x)+3]){xs.push(x);ys.push(y);}
 const x=Math.min(...xs),y=Math.min(...ys),width=Math.max(...xs)-x+1,height=Math.max(...ys)-y+1;
 assert.deepEqual(r.crop,{x,y,width,height});assert.deepEqual(r.data,Uint8Array.from(Array.from({length:height},(_,j)=>[...expected.subarray(4*((y+j)*19+x),4*((y+j)*19+x+width))]).flat()));
 const empty=encoded(9,7,6,8,0),e=decodeScreenV4NativePng(native(9,7,empty.scan),{...opts,cropVisibleAlpha:true});assert.ok(e.ok);assert.equal(e.emptyVisible,true);assert.deepEqual(e.data,empty.expected);
 // A nontrivial crop spans multiple Adam7 passes, including hidden RGB.
 const sparse=new Uint8Array(19*13*4);for(let i=0;i<19*13;i++)sparse.set([i%256,100,27,0],4*i);
 sparse.set([22,32,42,1],4*(3*19+5));sparse.set([182,122,123,255],4*(9*19+12));
 const cropped=decodeScreenV4NativePng(native(19,13,encodeScan(sparse,19,13,6,8)),{...opts,cropVisibleAlpha:true});
 assert.ok(cropped.ok);assert.deepEqual(cropped.crop,{x:5,y:3,width:8,height:7});
 assert.deepEqual(cropped.data,Uint8Array.from(Array.from({length:7},(_,i)=>[...sparse.subarray(4*((i+3)*19+5),4*((i+3)*19+13))]).flat()));
});
test('Adam7 opt-in retains fail-closed length, filters, CRC, resource, palette and metadata checks',()=>{
 const {scan}=encoded(19,13,6,8),f=native(19,13,scan);
 const err=(v:Buffer,reason:string)=>{const r=decodeScreenV4NativePng(v,opts);assert.equal(r.ok,false);if(!r.ok)assert.equal(r.reason,reason);};
 err(native(19,13,scan.subarray(0,-1)),'scanline-length');
 err(native(19,13,Buffer.concat([scan,Buffer.of(0)])),'zlib');
 const badFilter=Buffer.from(scan);badFilter[0]=5;err(native(19,13,badFilter),'filter');
 const bad=Buffer.from(f);bad[42]^=1;err(bad,'crc');
 err(f.subarray(0,-1),'chunk-bounds');
 err(native(19,13,scan,[],6,8,2),'unsupported-interlace');
 err(native(19,13,scan,[],6,16),'unsupported-format');
 err(native(19,13,scan,[],6,8,1,Buffer.concat([deflateSync(scan),deflateSync(scan)])),'zlib');
 err(native(19,13,scan,[],6,8,1,deflateSync(scan).subarray(0,-2)),'zlib');
 err(native(19,13,scan,[chunk('acTL',Buffer.alloc(8))]),'unsupported-animation');
 err(native(19,13,scan,[chunk('gAMA',Buffer.alloc(3))]),'metadata');
 err(native(8192,8192,scan),'resource-limit');
 const pal=chunk('PLTE',Buffer.of(20,30,40));err(native(1,1,Buffer.of(0,0x80),[pal],3,1),'unsupported-format');
 const gamma=Buffer.alloc(4);gamma.writeUInt32BE(100000);
 const r=decodeScreenV4NativePng(native(19,13,scan,[chunk('gAMA',gamma)]),opts);assert.ok(r.ok);assert.equal(r.profileUncalibrated,true);
 assert.deepEqual(decodeScreenV4NativePng(f,{allowAdam7:'yes' as any}),{ok:false,reason:'invalid-input'});
});

test('combined RGB8 color-key and Adam7 keeps exact key semantics and needs both opt-ins',()=>{
 const w=19,h=13,key=[1,3,7],samples=new Uint8Array(w*h*3),expected=new Uint8Array(w*h*4);
 for(let i=0;i<w*h;i++){
  const rgb=i%5===0?key:i%5===1?[1,3,8]:i%5===2?[1,4,7]:i%5===3?[2,3,7]:[255,0,254];
  samples.set(rgb,3*i);expected.set([...rgb,i%5===0?0:255],4*i);
 }
 const f=native(w,h,encodeScan(samples,w,h,2,8),[chunk('tRNS',Buffer.of(0,1,0,3,0,7))],2,8,1);
 assert.equal(decodeScreenV4NativePng(f,{allowAdam7:true}).ok,false);
 assert.equal(decodeScreenV4NativePng(f,{allowRgbColorKey:true}).ok,false);
 const decoded=decodeScreenV4NativePng(f,{allowAdam7:true,allowRgbColorKey:true});
 assert.ok(decoded.ok);assert.deepEqual(decoded.data,expected);
});

test('actual worker and source bytes agree for opaque and indexed-alpha Adam7 vs noninterlaced source',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-adam7-worker-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const worker=new Worker(new URL('../lib/screenWorker.ts',import.meta.url),{execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}});t.after(()=>worker.terminate());
 const w=143,h=111,colors=[[17,40,75],[18,41,76],[203,125,31],[255,255,255]],keys=colors.map(c=>'#'+Buffer.from(c).toString('hex'));
 let serial=0;
 for(const transparent of [false,true]){
  const index=new Uint8Array(w*h),rgba=new Uint8Array(w*h*4),rgb=new Uint8Array(w*h*3);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const k=x>=7&&x<=62&&y>=8&&y<=102?0:x>=78&&x<=134&&y>=12&&y<=100?1:x>=68&&x<=70&&y>=28&&y<=82?2:3;
   index[y*w+x]=k;rgba.set([...colors[k],transparent&&k===3?0:255],4*(y*w+x));rgb.set(colors[k],3*(y*w+x));
  }
  const palette=chunk('PLTE',Buffer.from(colors.flat())),alpha=chunk('tRNS',Buffer.of(255,255,255,transparent?0:255));
  const results:ScreenJobResult[]=[],proxies:string[]=[];
  for(const [kind,depth,interlace] of [[6,8,0],[6,8,1],[3,2,1],[2,8,1]]){
   const extra=kind===3?[palette,alpha]:kind===2&&transparent?[chunk('tRNS',Buffer.of(0,255,0,255,0,255))]:[];
   const f=native(w,h,encodeScan(kind===6?rgba:kind===2?rgb:index,w,h,kind,depth,!!interlace),extra,kind,depth,interlace);
   const name='12345678-4321-1234-4321-'+(++serial).toString().padStart(12,'0')+'.png';fs.writeFileSync(path.join(dir,name),f);
   const l:Layer={id:'img',pieceId:'front',type:'image',file:name,cx:200,cy:200,width:220,height:220*h/w,rotation:17,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
   const fabric=transparent?'#191919':'#ffffff';
   const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
   const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
   const job:ScreenJob={dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test:'+name,options:{technology:'plastisol',fabricHex:fabric,maxForms:6,book:keys.map((hex,i)=>({name:'Test '+i,hex}))}};
   const proxy=await renderScreenProxy(product,project,plan,dir);proxies.push(createHash('sha256').update(proxy.rgba).digest('hex'));
   const r=await new Promise<ScreenJobResult>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('worker exceeded test budget')),12000);const error=(e:Error)=>{clearTimeout(timeout);reject(e);};worker.once('message',r=>{clearTimeout(timeout);worker.off('error',error);r?resolve(r):reject(Error('empty worker result'));});worker.once('error',error);worker.postMessage(job);});
   results.push(r);assert.deepEqual(fs.readFileSync(path.join(dir,name)),f);
  }
  assert.equal(new Set(proxies).size,1,'composition is byte-identical across PNG encodings');
  const expected=(transparent?keys.slice(0,3):keys).sort();
  for(const r of results){assert.equal(r.analysis.status,'ok');assert.equal(r.analysis.formCountsUnconfirmed,undefined);assert.equal(r.analysis.inks.length,4);assert.deepEqual(screenSourceInks(r.analysis.inks).map(c=>c.sourceHex).sort(),expected);}
 }
});
