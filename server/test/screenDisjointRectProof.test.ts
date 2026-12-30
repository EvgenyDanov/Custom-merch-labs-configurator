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
import {inspectScreenV5DisjointRectGroup} from '../lib/screenV5Vector';
import {renderScreenProxy,type ScreenDecodedSourceInfo} from '../lib/export';
import {layerExtent} from '../../shared/prints';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
const colors=['#4b5364','#4d5566','#bfb7a8','#3d3027','#dd2339','#1190cc','#e8f4e3'];
const book=colors.map((hex,i)=>({name:'Test '+i,hex}));
const svg=(w=1024,h=640,n=2,variant='')=>Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 512 320">'+colors.slice(0,n).map((hex,i)=>'<rect x="'+(16+i*64)+'" y="32" width="48" height="240" fill="'+hex+'"'+(i===1?variant:'')+'/>').join('')+'</svg>');
function setup(t:TestContext){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-disjoint-rect-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 function job(bytes:Buffer,w=1024,h=640,fabric='#ffffff'){
  const file=crypto.randomUUID()+'.svg';fs.writeFileSync(path.join(dir,file),bytes);
  const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:200,cy:200,width:220,height:137.5,rotation:0,visible:true,srcWidthPx:w,srcHeightPx:h},b=layerExtent(l);
  const project:Project={id:'o',productId:'p',productVersion:1,color:fabric,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
  const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...b,format:'А3',quantity:55,widthMm:b.x1-b.x0,heightMm:b.y1-b.y0,technology:'plastisol',effects:[],members:[]};
  return {product,project,plan,file:path.join(dir,file),hash:crypto.createHash('sha256').update(bytes).digest('hex')};
 }
 return {dir,job};
}
test('exact geometry role inventory and strict real composition replay at 512, fail-closed at nonmatching 1024 or changed source',async t=>{
 const s=setup(t),raw=svg(),j=s.job(raw),meta=new Map<string,ScreenDecodedSourceInfo>();
 const proxy=await renderScreenProxy(j.product,j.project,j.plan,s.dir,undefined,512,{decodedSources:meta});
 const q=await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,proxy,meta,j.hash);
 assert.deepEqual(q?.paints.map(p=>p.sourceHex),colors.slice(0,2));assert.ok(q?.paints.every(p=>p.composed.purePairedPixels>0));
 assert.ok(q?.replay.maxPremultipliedError===0);
 const proof=inspectV5DisjointRectInventory(raw)!;assert.equal(proof.canonicalWidth,512);assert.equal(proof.canonicalHeight,320);
 assert.deepEqual(inspectV5DisjointRectInventory(svg(1536,960))?.paints,proof.paints);
 for(const neg of [svg(1024,640,2,' opacity=".9"'),svg(1024,640,2,' stroke="#252525"'),svg(1024,640,2,' transform="translate(1)"'),Buffer.from(raw.toString().replace('x="80"','x="30"')),Buffer.from(raw.toString().replace('width="48"','width="1"'))]){
  assert.equal(inspectV5DisjointRectInventory(neg),undefined);
 }
 const actual1024=await renderScreenProxy(j.product,j.project,j.plan,s.dir,undefined,1024,{decodedSources:meta}),at1024=await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,actual1024,meta,j.hash,undefined,1024);
 console.log('real 1024 replay:',at1024?.replay??'no safe replay, fall back');
 if(at1024)assert.deepEqual(at1024.paints.map(p=>p.sourceHex),colors.slice(0,2));
 const broken={...proxy,rgba:proxy.rgba.slice()};broken.rgba.set([12,99,247,255],0);
 assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,broken,meta,j.hash),undefined);
 for(const actual of [{...proxy,width:0},{...proxy,height:NaN},{...proxy,width:512.5},{...proxy,rgba:proxy.rgba.subarray(4)}, {...proxy,rgba:new Uint8Array(proxy.rgba) as any}]){
  assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,actual,meta,j.hash),undefined);
 }
 assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,{...j.plan,size:'L'},s.dir,proxy,meta,j.hash),undefined);
 const badMeta=new Map(meta);badMeta.set(j.file,{width:1023,height:640});
 assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,proxy,badMeta,j.hash),undefined);
 fs.writeFileSync(j.file,svg(1024,640,3));assert.equal(await inspectScreenV5DisjointRectGroup(j.product,j.project,j.plan,s.dir,proxy,meta,j.hash),undefined);
});
test('real upload /api/price range for 2/7 true inks on white/dark',async t=>{
 // Hooks run in registration order. Release SQLite before setup removes its directory on Windows.
 let close: (()=>void)|undefined;
 t.after(()=>close?.());
 const s=setup(t),adminToken='rect-proof-api-test-token',app=createApp({dataDir:s.dir,adminToken});
 const server=app.app.listen(0,'127.0.0.1');
 close=()=>{server.close();app.close();};
 await once(server,'listening');
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=book;settings.maxForms=6;await send('/api/admin/screen-printing',{settings},'PUT',true);
 for(const n of [2,7]){
  const b=Buffer.from(svg(1024,640,n).toString().replace('x="16" y="32"','x="0" y="0"').replace('x="'+(16+(n-1)*64)+'" y="32"','x="464" y="80"')),j=s.job(b);
  const product={...j.product,id:crypto.randomUUID(),status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
  app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
  const form=new FormData();form.set('file',new Blob([new Uint8Array(b)],{type:'image/svg+xml'}),'art.svg');
  const r=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.equal(u.kind,'svg');assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),b);
  for(const color of ['#ffffff','#191919']){
   const l={...j.project.layers[0],file:u.file,id:crypto.randomUUID(),application:{technique:'screen',technology:'plastisol'}};
   const d={productId:product.id,productVersion:pub.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[l]};
   const quote=await send<PriceResponse>('/api/price',d),g=quote.screenGroups?.[0];
   console.log('API',n,color,g?.forms,quote.price?.printTotal??null);
   assert.ok(g?.analysis);assert.deepEqual(screenSourceInks(g.analysis.inks).map(c=>c.sourceHex).sort(),colors.slice(0,n).sort());
   const total=n+(color==='#ffffff'?0:1);if(n===2)assert.equal(g.forms,total);else assert.deepEqual(g.formLimit,{estimatedForms:total,maxForms:6,atLeast:false});assert.equal(!!quote.price,n===2);assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),b);
  }
 }
 // Trimmed upload may rewrite viewport and wrap original geometry. The proof
 // does not inspect the original pre-upload bytes or guess source colors.
 const trimmedOriginal=svg(1536,960,7);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(trimmedOriginal)],{type:'image/svg+xml'}),'trimmed.svg');
 const rr=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await rr.json();assert.equal(rr.status,200,JSON.stringify(u));assert.equal(u.trimmed,true);
 const stored=fs.readFileSync(path.join(app.db.uploadsDir,u.file));assert.notDeepEqual(stored,trimmedOriginal);
 let inventory:ReturnType<typeof inspectV5DisjointRectInventory>;
 try{inventory=inspectV5DisjointRectInventory(stored);}catch{inventory=undefined;}
 assert.equal(inventory,undefined,'rewritten grouped trim is not the restricted direct-rectangle grammar');
 const j=s.job(trimmedOriginal,1536,960),actualLayer=j.project.layers[0];
 actualLayer.file=u.file;actualLayer.srcWidthPx=u.widthPx;actualLayer.srcHeightPx=u.heightPx;actualLayer.height=actualLayer.width*u.heightPx/u.widthPx;
 const product={...j.product,id:crypto.randomUUID(),status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 const l={...actualLayer,id:crypto.randomUUID(),application:{technique:'screen',technology:'plastisol'}};
 const quote=await send<PriceResponse>('/api/price',{productId:product.id,productVersion:pub.version,size:'M',quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[l]});
 console.log('trimmed upload normalized',u.widthPx,u.heightPx,quote.screenGroups?.[0]?.analysis?.reason);
 assert.ok(quote.screenGroups?.[0]?.analysis);
 assert.ok(!quote.screenGroups?.[0]?.analysis?.reason?.includes('Исходные цвета подтверждены авторскими элементами'));
 assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),stored);

});
