import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {DTF_NAME} from '../../shared/dtf';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {inspectV5DisjointRectInventory} from '../lib/screenV5VectorDocument';
import {inspectScreenV5DisjointRectGroup,inspectV5NormalizedDisjointRectInventory} from '../lib/screenV5Vector';
import {renderScreenProxy,type ScreenDecodedSourceInfo} from '../lib/export';
import {layerExtent} from '../../shared/prints';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import {loadImage} from '@napi-rs/canvas';
import {trimPrint} from '../lib/trimPrint';
import {normalizedScreenCropEnvelope,normalizedScreenVectorCropEnvelope} from '../lib/screenEmbeddedPng';
function setup(t:TestContext){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-disjoint-rect-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 function job(bytes:Buffer,w=1024,h=640,fabric='#ffffff'){
  const file=crypto.randomUUID()+'.svg';fs.writeFileSync(path.join(dir,file),bytes);
  const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:220,height:220*h/w,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
  const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
  const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
  return {product,project,plan,file:path.join(dir,file),hash:crypto.createHash('sha256').update(bytes).digest('hex')};
 }
 return {dir,job};
}
const colors=['#597796','#5b7998','#a4d025'];
const original=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="1024" viewBox="0 0 384 256"><rect x="64" y="64" width="96" height="128" fill="#597796"/><rect x="224" y="64" width="96" height="128" fill="#5b7998"/><rect x="190" y="124" width="4" height="4" fill="#a4d025"/></svg>');
function envelope(inner:Buffer,left=256,top=256,w=1024,h=512,sw=1536,sh=1024){return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="'+left+' '+top+' '+w+' '+h+'"><svg width="'+sw+'" height="'+sh+'">'+inner.toString()+'</svg></svg>');}
test('exact vector trim envelope preserves original canonical grid and fits opaque bounds; no wider PNG or arbitrary nested grammar',async()=>{
 const originalProof=inspectV5DisjointRectInventory(original)!;
 assert.equal(originalProof.canonicalWidth,384);assert.equal(originalProof.canonicalHeight,256);
 const stored=envelope(original),env=normalizedScreenVectorCropEnvelope(stored);assert.ok(env);assert.equal(normalizedScreenCropEnvelope(stored),undefined,'raster envelope remains limited to original 262k pixels');
 const q=inspectV5NormalizedDisjointRectInventory(stored)!;assert.ok(q);assert.deepEqual(q.documentSource,original);assert.deepEqual([q.originalWidth,q.originalHeight],[1536,1024]);
 assert.deepEqual([q.proof.width,q.proof.height,q.proof.canonicalWidth,q.proof.canonicalHeight],[1024,512,256,128]);
 assert.deepEqual(q.proof.rects,originalProof.rects.map(r=>({...r,x:r.x-64,y:r.y-64})));
 assert.deepEqual(q.proof.paints,colors);
 const norm=await trimPrint(await loadImage(original),original,'svg');assert.deepEqual(norm.bytes,stored);
 for(const bad of [
  envelope(original,256,256,1020,512),envelope(original,252,252,1032,520),envelope(original,257,256,1023,512),
  envelope(Buffer.concat([Buffer.from('<?xml version="1.0"?>'),original])),
  envelope(Buffer.from(original.toString().replace('</svg>','<!--comment--></svg>'))),
  envelope(stored,0,0,1020,512,1024,512),envelope(original,256,256,1024,512,1535,1024),
  envelope(Buffer.from(original.toString().replace('fill="#5b7998"','fill="#5b7998" opacity=".9"'))),
  envelope(Buffer.from(original.toString().replace('fill="#5b7998"','fill="#5b7998" transform="translate(1)"'))),
  envelope(Buffer.from(original.toString().replace('fill="#5b7998"','fill="#5b7998" stroke="#ffffff"'))),
  envelope(Buffer.from(original.toString().replace('x="224"','x="151"'))),
  envelope(Buffer.from(original.toString().replace('x="190"','x="191"').replace('width="4"','width="3"'))),
  envelope(Buffer.from(original.toString().replace('</svg>','<image href="https://example.invalid/a.png"/></svg>'))),
  Buffer.from(stored.toString().replace('<svg width="1536"','<svg style="opacity:1" width="1536"'))
 ])assert.equal(inspectV5NormalizedDisjointRectInventory(bad),undefined);
});
test('cropped large vector proof replays all actual proxy labels, refuses source mutation, forged crop and geometry contact',async t=>{
 const s=setup(t),raw=envelope(original),j=s.job(raw,1024,512,'#191919'),meta=new Map<string,ScreenDecodedSourceInfo>();
 const proxy=await renderScreenProxy(j.product,j.project,j.plan,s.dir,undefined,512,{decodedSources:meta});
 const q=await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,proxy,meta,j.hash);
 assert.deepEqual(q?.paints.map(p=>p.sourceHex),colors);assert.ok(q?.paints.every(p=>p.composed.purePairedPixels>0));assert.equal(q?.replay.maxPremultipliedError,0);
 const shifted=structuredClone(j);shifted.project.layers[0].cx=115;Object.assign(shifted.plan,layerExtent(shifted.project.layers[0]));
 assert.equal(await inspectScreenV5DisjointRectGroup(shifted.product,shifted.project,shifted.plan,s.dir,proxy,meta,j.hash),undefined);
 const occlusion=structuredClone(j);occlusion.project.layers.push({...occlusion.project.layers[0],id:'cover'});
 assert.equal(await inspectScreenV5DisjointRectGroup(occlusion.product,occlusion.project,occlusion.plan,s.dir,proxy,meta,j.hash),undefined);
 const badMeta=new Map(meta);badMeta.set(j.file,{width:1536,height:1024});
 assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,proxy,badMeta,j.hash),undefined);
 const incorrect={...proxy,rgba:proxy.rgba.slice()};incorrect.rgba.set([12,99,247,255],0);
 assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,incorrect,meta,j.hash),undefined);
 fs.writeFileSync(j.file,envelope(original,256,256,1020,512));
 assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,proxy,meta,j.hash),undefined);
});
test('actual upload and price for exact cropped close-color and genuine tiny vector roles',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 // Hooks run in registration order. Release SQLite before setup removes its directory on Windows.
 let close: (()=>void)|undefined;
 t.after(()=>close?.());
 const s=setup(t),adminToken='strict-crop-rect-proof-token',app=createApp({dataDir:s.dir,adminToken});
 const server=app.app.listen(0,'127.0.0.1');
 close=()=>{server.close();app.close();};
 await once(server,'listening');
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=[...colors,'#ffffff','#191919'].map((hex,i)=>({name:'Test '+i,hex}));settings.maxForms=6;await send('/api/admin/screen-printing',{settings},'PUT',true);
 const source=s.job(original,1536,1024),product={...source.product,id:crypto.randomUUID(),status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(original)],{type:'image/svg+xml'}),'art.svg');
 const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.trimmed,true);assert.deepEqual([u.widthPx,u.heightPx],[1024,512]);
 const pathStored=path.join(app.db.uploadsDir,u.file),stored=fs.readFileSync(pathStored);assert.deepEqual(stored,envelope(original));
 for(const color of ['#ffffff','#191919']){
  const l={...source.project.layers[0],file:u.file,id:crypto.randomUUID(),srcWidthPx:u.widthPx,srcHeightPx:u.heightPx,width:220,height:110,rotation:0,application:{technique:'screen',technology:'plastisol'}};
  const d={productId:product.id,productVersion:pub.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[l]};
  const quote=await send<PriceResponse>('/api/price',d),g=quote.screenGroups?.[0];
  assert.ok(quote.price&&g?.analysis,JSON.stringify(quote));assert.deepEqual(screenSourceInks(g.analysis.inks).map(c=>c.sourceHex).sort(),colors.slice().sort());
  assert.equal(g.forms,colors.length+Number(color!=='#ffffff'));assert.deepEqual(fs.readFileSync(pathStored),stored);
 }
});
