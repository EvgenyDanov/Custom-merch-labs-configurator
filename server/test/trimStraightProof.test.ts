import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {trimPrint} from '../lib/trimPrint';
import {tryExactStraightCrop} from '../lib/trimStraightProof';
import {decodeScreenV4NativePng} from '../lib/screenV4NativePng';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import type {Product,PriceResponse,Layer} from '../../shared/types';

// Pure synthetic, independently authored two-pigment density artwork.
// A Canvas premultiply/round trip must not create different source inks.
const colors=['#2378a5','#d9441f'],w=439,h=361;
function chunk(type:string,data=Buffer.alloc(0)){
 const t=Buffer.from(type,'ascii'),b=Buffer.alloc(12+data.length);b.writeUInt32BE(data.length);t.copy(b,4);data.copy(b,8);
 let crc=0xffffffff;for(const byte of Buffer.concat([t,data])){crc^=byte;for(let i=0;i<8;i++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1;}
 b.writeUInt32BE((crc^0xffffffff)>>>0,8+data.length);return b;
}
function encode(data:Buffer,width:number,height:number,extra:Buffer[]=[]) {
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const scan=Buffer.alloc(height*(width*4+1));for(let y=0;y<height;y++)data.copy(scan,y*(width*4+1)+1,y*width*4,(y+1)*width*4);
 return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),...extra,chunk('IDAT',deflateSync(scan)),chunk('IEND')]);
}
function artwork(width=w,height=h){
 const d=Buffer.alloc(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const u=x/(width-1),v=y/(height-1),r=((u-.5)/.47)**2+((v-.5)/.46)**2,idx=(y*width+x)*4;
  d.set(u<.5?[35,120,165]:[217,68,31],idx);d[idx+3]=r<1?[51,102,153,204,255][Math.min(4,Math.floor(v*5))]:0;
 }
 // Make the exact native bounding box deterministic without adding pigments.
 for(const [x,y,sx,sy] of [[0,Math.floor(height/2),Math.floor(width/15),Math.floor(height/2)],[width-1,Math.floor(height/2),width-Math.floor(width/15)-1,Math.floor(height/2)],[Math.floor(width/2),0,Math.floor(width/2),Math.floor(height/15)],[Math.floor(width/2),height-1,Math.floor(width/2),height-Math.floor(height/15)-1]]){
  d.copy(d,(y*width+x)*4,(sy*width+sx)*4,(sy*width+sx)*4+4);d[(y*width+x)*4+3]=255;
 }
 return d;
}
function padded(data:Buffer,width=w,height=h,left=37,top=18,right=11,bottom=26){
 const W=width+left+right,H=height+top+bottom,d=Buffer.alloc(W*H*4);for(let i=0;i<d.length;i+=4)d.set([53,229,97,0],i);
 for(let y=0;y<height;y++)data.copy(d,((y+top)*W+left)*4,y*width*4,(y+1)*width*4);
 return {d,W,H,crop:{left,top,width,height,sourceWidth:W,sourceHeight:H}};
}
function native(bytes:Buffer){const v=decodeScreenV4NativePng(bytes,{cropVisibleAlpha:true});assert.ok(v.ok);return v;}
function visible(data:Uint8Array){const b=Buffer.from(data);for(let i=0;i<b.length;i+=4)if(!b[i+3])b.fill(0,i,i+3);return b;}
async function legacy(bytes:Buffer,crop:ReturnType<typeof padded>['crop']){const c=createCanvas(crop.width,crop.height);c.getContext('2d').drawImage(await loadImage(bytes),crop.left,crop.top,crop.width,crop.height,0,0,crop.width,crop.height);return c.toBuffer('image/png');}

test('safe exact trim preserves source RGB, including fractional-alpha samples, and discards hidden pixels as before',async()=>{
 const original=artwork(),a=padded(original),source=encode(a.d,a.W,a.H),copy=Buffer.from(source),old=await legacy(source,a.crop);
 const t=await trimPrint(await loadImage(source),source,'png');assert.ok(t.bytes);assert.equal(t.image.width,w);assert.equal(t.image.height,h);
 assert.notDeepEqual(visible(native(old).data),visible(original));assert.deepEqual(Buffer.from(native(t.bytes).data),visible(original));assert.deepEqual(source,copy);
 const read=async(b:Buffer)=>{const c=createCanvas(w,h),ctx=c.getContext('2d');ctx.drawImage(await loadImage(b),0,0);return Buffer.from(ctx.getImageData(0,0,w,h).data);};
 assert.deepEqual(await read(t.bytes),await read(old));assert.deepEqual(await read(t.bytes),await read(encode(original,w,h)));
 // Legacy output is already sBIT=[8,8,8,8] + sRGB intent 0.
 // Admit the same exact legal source tags without changing any geometry,
 // alpha, sample bytes, or decoded renderer appearance.
 const sb=chunk('sBIT',Buffer.of(8,8,8,8)),sr=chunk('sRGB',Buffer.of(0));
 for(const meta of [[sr],[sb],[sb,sr],[sr,sb]]){
  const tagged=encode(a.d,a.W,a.H,meta),taggedOld=await legacy(tagged,a.crop),actual=await trimPrint(await loadImage(tagged),tagged,'png');
  assert.ok(actual.bytes);assert.deepEqual(Buffer.from(native(actual.bytes).data),visible(original));assert.deepEqual(await read(actual.bytes),await read(taggedOld));
 }
 for(const meta of [[chunk('sRGB',Buffer.of(1))],[chunk('sBIT',Buffer.of(7,8,8,8))],[sb,sr,chunk('gAMA',Buffer.of(0,0,177,143))],[sb,sr,chunk('tEXt',Buffer.from('Comment\0synthetic'))],[sb,sr,chunk('eXIf',Buffer.from('49492a0008000000010012010300010000000100000000000000','hex'))]]){
  const tagged=encode(a.d,a.W,a.H,meta);const taggedOld=await legacy(tagged,a.crop);const actual=await trimPrint(await loadImage(tagged),tagged,'png');assert.deepEqual(actual.bytes,taggedOld);
 }
 for(const meta of [[sb,sb,sr],[sb,sr,sr]]){
  const malformed=encode(a.d,a.W,a.H,meta);assert.equal(await tryExactStraightCrop(malformed,'png',a.crop,old),undefined);
 }
 const tagged=encode(a.d,a.W,a.H,[sb,sr]);
 const corrupt=Buffer.from(tagged);corrupt[41]^=1;assert.equal(await tryExactStraightCrop(corrupt,'png',a.crop,old),undefined);
 const misplaced=Buffer.concat([source.subarray(0,-12),sr,source.subarray(-12)]);assert.equal(await tryExactStraightCrop(misplaced,'png',a.crop,old),undefined);
 assert.equal(await tryExactStraightCrop(source,'webp',a.crop,old),undefined);
 assert.equal(await tryExactStraightCrop(source,'png',{...a.crop,left:a.crop.left+1},old),undefined);
 for(const [W,H] of [[520,480],[1030,100]]){const large=padded(artwork(W,H),W,H,8,8,8,8),b=encode(large.d,large.W,large.H);assert.equal(await tryExactStraightCrop(b,'png',large.crop,Buffer.alloc(0)),undefined);}
});

test('actual upload and price preserve two-pigment density quotes after trimming asymmetric transparent margins',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-straight-crop-')),token=randomUUID(),ctx=createApp({dataDir,adminToken:token});
 const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const send=async(url:string,body:unknown,method='POST',admin=false)=>{const r=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.ok(r.ok,JSON.stringify(d));return d;};
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[...colors,'#ffffff','#000000'].map((hex,i)=>({name:'Test '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const piece='front',now='2026-01-01',p:Product={id:randomUUID(),name:'Тест',status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,productMode:'apparel',baseSize:'M',sizeMode:'apparel',printPricing:'dtf',screenPrinting:{enabled:true},pieces:[{id:piece,name:'Перед',side:'front',glbKey:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Тёмный',hex:'#191919',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,now),original=artwork();
 const upload=async(bytes:Buffer)=>{const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'density.png');const r=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(r.ok,await r.clone().text());return await r.json();};
 const old=await upload(encode(original,w,h));assert.equal(old.trimmed,false);const prices=new Map<string,number>();
 const quote=async(u:typeof old,color:string):Promise<PriceResponse>=>{
  const l:Layer={id:randomUUID(),type:'image',file:u.file,pieceId:piece,cx:200,cy:200,width:180,height:180*h/w,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
  return await send('/api/price',{productId:p.id,productVersion:product.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[l]});
 };
 const sb=chunk('sBIT',Buffer.of(8,8,8,8)),sr=chunk('sRGB',Buffer.of(0));
 const cases:[readonly [number,number,number,number]|null,Buffer[]][]=[[null,[]],[[1,2,0,3],[]],[[37,18,11,26],[]],[[37,18,11,26],[sb,sr]],[[37,18,11,26],[sr]],[[37,18,11,26],[sb]],[[37,18,11,26],[sr,sb]]];
 for(const [margin,meta] of cases){
  const pad=margin?padded(original,w,h,...margin):undefined,u=pad?await upload(encode(pad.d,pad.W,pad.H,meta)):old;
  assert.equal(u.trimmed,!!pad);assert.equal(u.widthPx,w);assert.equal(u.heightPx,h);assert.deepEqual(u.palette,old.palette);
  assert.deepEqual(visible(native(fs.readFileSync(path.join(ctx.db.uploadsDir,u.file))).data),visible(original));
  for(const color of ['#191919','#ffffff']){const r=await quote(u,color),g=r.screenGroups?.[0];assert.ok(r.price?.printTotal,JSON.stringify(r));assert.equal(g?.forms,color==='#191919'?3:2);assert.ok(g?.analysis);assert.deepEqual(screenSourceInks(g.analysis.inks).map(x=>x.sourceHex).sort(),[...colors].sort());assert.equal(g.analysis.formCountsUnconfirmed,undefined);if(!prices.has(color))prices.set(color,r.price.printTotal);else assert.equal(r.price.printTotal,prices.get(color));}
 }
});

// Indexed PNG stores exact RGB8 palette entries and an alpha8 per entry,
// including equal RGB values at distinct authored opacity levels.
function encodeIndexed(data:Buffer,width:number,height:number,depth:4|8,tags:Buffer[]=[]){
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=depth;header[9]=3;
 const palette:number[][]=[],map=new Map<number,number>(),row=Math.ceil(width*depth/8),scan=Buffer.alloc(height*(row+1));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const p=(y*width+x)*4,k=data.readUInt32BE(p);let i=map.get(k);if(i===undefined){i=palette.length;map.set(k,i);palette.push([...data.subarray(p,p+4)]);}
  assert.ok(i<2**depth);const o=x*depth;scan[y*(row+1)+1+Math.floor(o/8)]|=i<<(8-depth-(o%8));
 }
 return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),...tags,chunk('PLTE',Buffer.from(palette.flatMap(p=>p.slice(0,3)))),chunk('tRNS',Buffer.from(palette.map(p=>p[3]))),chunk('IDAT',deflateSync(scan)),chunk('IEND')]);
}
function grayRibbons(){
 const W=466,H=376,d=Buffer.alloc(W*H*4),alpha=[19,47,83,119,155,191,227,255];
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const u=(x-233)/233,v=(y-188)/188,r0=((u+.24)/.71)**2+(v/.88)**2,r1=((u-.24)/.71)**2+(v/.88)**2,k=r1<1&&r0>.35?177:49,a=(r0<1&&r0>.14)||(r1<1&&r1>.14)?alpha[(Math.floor(y/32)+Math.floor(x/37))%8]:0;d.set([k,k,k,a],(y*W+x)*4);}
 for(const [x,y,k] of [[W/2,0,49],[W/2,H-1,177],[0,H/2,49],[W-1,H/2,177]])d.set([k,k,k,255],(y*W+x)*4);
 return {W,H,d};
}
function wovenCells(){
 const W=387,H=425,d=Buffer.alloc(W*H*4),inks=[[39,146,83],[193,139,62]],alpha=[25,76,127,178,229,255];
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const k=(Math.floor(x/83)+Math.floor(y/71))%2,a=x%37<27&&y%43<34?alpha[(Math.floor(x/37)+2*Math.floor(y/43))%6]:0;d.set([...inks[k],a],(y*W+x)*4);}
 for(const [x,y,k] of [[Math.floor(W/2),0,0],[Math.floor(W/2),H-1,1],[0,Math.floor(H/2),0],[W-1,Math.floor(H/2),1]])d.set([...inks[k],255],(y*W+x)*4);
 return {W,H,d};
}

test('exact indexed PNG crop preserves source palette/alpha samples for both 4- and 8-bit indices with strict metadata and legacy canvas identity',async()=>{
 const sbit=chunk('sBIT',Buffer.of(8,8,8)),srgb=chunk('sRGB',Buffer.of(0));
 for(const [a,depth] of [[grayRibbons(),8],[wovenCells(),4],[wovenCells(),8]] as const){
  const p=padded(a.d,a.W,a.H,11,9,21,13);
  for(const meta of [[],[sbit,srgb],[srgb,sbit]]){const source=encodeIndexed(p.d,p.W,p.H,depth,meta),prior=await legacy(source,p.crop),out=await trimPrint(await loadImage(source),source,'png');assert.ok(out.bytes);assert.notDeepEqual(visible(native(prior).data),visible(a.d));assert.deepEqual(visible(native(out.bytes).data),visible(a.d));assert.deepEqual([out.image.width,out.image.height],[a.W,a.H]);
   for(const bg of [null,'#000000','#ffffff']){const c=createCanvas(a.W,a.H),ctx=c.getContext('2d');const read=async(b:Buffer)=>{ctx.clearRect(0,0,a.W,a.H);if(bg){ctx.fillStyle=bg;ctx.fillRect(0,0,a.W,a.H);}ctx.drawImage(await loadImage(b),0,0);return Buffer.from(ctx.getImageData(0,0,a.W,a.H).data);};assert.deepEqual(await read(out.bytes),await read(prior));}
  }
  for(const meta of [[chunk('sBIT',Buffer.of(7,8,8))],[chunk('sRGB',Buffer.of(1))],[sbit,srgb,chunk('gAMA',Buffer.of(0,0,177,143))],[srgb,chunk('tEXt',Buffer.from('Comment\0synthetic'))]]){const bad=encodeIndexed(p.d,p.W,p.H,depth,meta),prior=await legacy(bad,p.crop);assert.equal(await tryExactStraightCrop(bad,'png',p.crop,prior),undefined);}
  const dup=encodeIndexed(p.d,p.W,p.H,depth,[sbit,srgb,srgb]);assert.equal(await tryExactStraightCrop(dup,'png',p.crop,Buffer.alloc(0)),undefined);
 }
});

test('actual upload and price restore discrete gray and color density recipes after exact indexed PNG crop',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-indexed-crop-')),token=randomUUID(),ctx=createApp({dataDir,adminToken:token}),server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const send=async(url:string,body:unknown,method='POST',admin=false)=>{const r=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.ok(r.ok,JSON.stringify(d));return d;};
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=['#313131','#b1b1b1','#279253','#c18b3e','#ffffff','#000000'].map((hex,i)=>({name:'Test '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const piece='front',now='2026-01-01',p:Product={id:randomUUID(),name:'Тест',status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,productMode:'apparel',baseSize:'M',sizeMode:'apparel',printPricing:'dtf',screenPrinting:{enabled:true},pieces:[{id:piece,name:'Перед',side:'front',glbKey:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Тёмный',hex:'#191919',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,now);
 const upload=async(bytes:Buffer)=>{const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'density.png');const r=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(r.ok,await r.clone().text());return await r.json();};
 for(const [a,depth,keys] of [[grayRibbons(),8,['#313131','#b1b1b1']],[wovenCells(),4,['#279253','#c18b3e']]] as const){
  const pad=padded(a.d,a.W,a.H,11,9,21,13),raw=await upload(encode(a.d,a.W,a.H)),indexed=await upload(encodeIndexed(pad.d,pad.W,pad.H,depth,[chunk('sBIT',Buffer.of(8,8,8)),chunk('sRGB',Buffer.of(0))]));
  assert.equal(raw.trimmed,false);assert.equal(indexed.trimmed,true);assert.deepEqual([indexed.widthPx,indexed.heightPx],[a.W,a.H]);assert.deepEqual(raw.palette,indexed.palette);assert.deepEqual(visible(native(fs.readFileSync(path.join(ctx.db.uploadsDir,indexed.file))).data),visible(a.d));
  for(const [color,rotation] of [['#191919',0],['#ffffff',0],['#191919',19]] as const){const prices=[];
   for(const u of [raw,indexed]){const l:Layer={id:'fixed-layer',type:'image',file:u.file,pieceId:piece,cx:200,cy:200,width:180,height:180*a.H/a.W,rotation,visible:true,application:{technique:'screen',technology:'plastisol'}};const q:PriceResponse=await send('/api/price',{productId:p.id,productVersion:product.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[l]}),g=q.screenGroups?.[0];assert.ok(q.price?.printTotal,JSON.stringify(q));assert.equal(g?.forms,color==='#191919'?3:2);assert.ok(g?.analysis);assert.deepEqual(screenSourceInks(g.analysis.inks).map(x=>x.sourceHex).sort(),[...keys].sort());assert.equal(g.analysis.formCountsUnconfirmed,undefined);prices.push({price:q.price,analysis:g.analysis});}
   assert.deepEqual(prices[0],prices[1]);
  }
 }
});
