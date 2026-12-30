import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createCanvas} from '@napi-rs/canvas';
import {createApp} from '../app';
import {ScreenQuoteEngine,type ScreenJob,type ScreenJobResult} from '../lib/screenQuote';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {MultiOrderDraftResponse,PriceResponse,Product,Project,Layer} from '../../shared/types';

// Deterministically simulate just the queue/worker's existing null result.
// The successful retry uses the unchanged real worker, source upload,
// geometric proof, production finalizer and authoritative HTTP /api/price.
test('transient worker failure followed by exact selected singleton retry updates quote and palette consistently; individual preview cannot rescue a failed overlapping group',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-recover-')),adminToken='screen-recover-admin-token';
 const proto=ScreenQuoteEngine.prototype as unknown as {enqueue:(key:string,input:ScreenJob,cache:boolean)=>Promise<ScreenJobResult|null>};
 const original=proto.enqueue;let inject=false,seen:ScreenJob[]=[];
 proto.enqueue=function(key,input,cache){
  if(inject){inject=false;seen.push(input);return Promise.resolve(null);}
  seen.push(input);return original.call(this,key,input,cache);
 };
 t.after(()=>{proto.enqueue=original;});
 const app=createApp({dataDir,adminToken});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.close();app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{
  const r=await fetch(base+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
  const d=await r.json();assert.equal(r.status,method==='POST'&&(target==='/api/projects'||target==='/api/order-drafts')?201:200,JSON.stringify(d));return d;
 }
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=['#ff0000','#00ff00','#0000ff'].map((hex,i)=>({name:'Test '+i,hex}));
 async function cap(n:number){await send('/api/admin/screen-printing',{settings:{...settings,maxForms:n}},'PUT',true);}
 const piece='front',now='2026-01-01',p:Product={id:randomUUID(),name:'Тест',status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,
  productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
  pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:320,height:300,contour:[[0,0],[320,0],[320,300],[0,300]]}],sizes:[{name:FIXED_SIZE,scale:1}],
  colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Тёмный',hex:'#191919',dark:true}],fabric:app.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 app.db.insertProduct(p);const published=app.db.publishProduct(p,now);
 async function layer(fills:string[],cx=120){
  const c=createCanvas(160,100),ctx=c.getContext('2d');fills.forEach((v,i)=>{ctx.fillStyle=v;ctx.fillRect(i*160/fills.length,0,160/fills.length,100);});
  const bytes=c.toBuffer('image/png'),form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'source.png');
  const r=await fetch(base+'/api/uploads',{method:'POST',body:form}),u=await r.json();assert.equal(r.status,200,JSON.stringify(u));assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,u.file)),bytes);
  return {id:randomUUID(),type:'image',file:u.file,pieceId:piece,cx,cy:145,width:120,height:75,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
 }
 const quote=(layers:unknown[])=>send<PriceResponse>('/api/price',{productId:p.id,productVersion:published.version,size:FIXED_SIZE,quantity:55,color:'#191919',technique:SCREEN_NAME,layers});
 await cap(6);
 const regular=await quote([await layer(['#ff0000','#00ff00'])]);assert.ok(regular.price);assert.equal(regular.screenGroups?.[0].forms,3);
 const recoveredLayer=await layer(['#ff0000','#00ff00']);seen=[];inject=true;
 const recovered=await quote([recoveredLayer]);assert.ok(recovered.price,JSON.stringify(recovered));
 assert.equal(recovered.price.total,regular.price.total);assert.equal(recovered.screenGroups?.[0].forms,3);assert.equal(recovered.screenGroups?.[0].hasVisibleArtwork,true);
 assert.deepEqual(recovered.screenGroups?.[0].analysis,recovered.screenPalettes?.[0].analysis);
 assert.equal(seen.length,2,'retry uses existing palette job only');assert.equal(seen[0].geometryKey,seen[1].geometryKey);assert.deepEqual(seen[0].project,seen[1].project);const geometry=(j:ScreenJob)=>{const {analysis:_,...plan}=j.plan;return plan;};assert.deepEqual(geometry(seen[0]),geometry(seen[1]));
 await cap(2);
 const overflowLayer=await layer(['#ff0000','#00ff00']);seen=[];inject=true;
 const overflow=await quote([overflowLayer]);assert.equal(overflow.price,null);
 assert.equal(overflow.screenGroups?.[0].formLimit?.estimatedForms,3);assert.equal(overflow.screenGroups?.[0].formLimit?.maxForms,2);
 assert.deepEqual(overflow.screenGroups?.[0].analysis,overflow.screenPalettes?.[0].analysis);assert.equal(seen.length,2);
 await cap(6);const left=await layer(['#ff0000'],120),right=await layer(['#00ff00'],150);seen=[];inject=true;
 const overlap=await quote([left,right]);assert.equal(overlap.price,null,JSON.stringify(overlap));assert.equal(overlap.screenGroups?.length,1);assert.equal(overlap.screenGroups?.[0].layerIds.length,2);
 assert.equal(overlap.screenGroups?.[0].hasVisibleArtwork,undefined);assert.equal(overlap.screenGroups?.[0].analysis?.status,'manual');
 assert.equal(overlap.screenGroups?.[0].analysis?.workerUnavailable,true);assert.match(overlap.screenGroups![0].analysis!.reason!,/Повторите анализ/);
 assert.equal(overlap.screenGroups?.[0].formLimit,undefined);assert.equal(overlap.screenGroups?.[0].forms,undefined);
 assert.equal(overlap.screenPalettes?.length,2);assert.ok(overlap.screenPalettes?.every(x=>x.analysis.status==='ok'));
 assert.equal(seen.length,3,'overlapping physical group must not be rescued by two single-layer previews');
 // Explicit retry runs the actual missing composition again, not a guessed
 // union of the two preview palettes. Server save/retry path keeps original
 // image references, physical geometry, application, and saved capability.
 const input={productId:p.id,productVersion:published.version,size:FIXED_SIZE,quantity:55,color:'#191919',technique:SCREEN_NAME,layers:[left,right]};
 const uploadsBefore=fs.readdirSync(app.db.uploadsDir).sort();
 inject=true;
 const saved=await send<{project:Project}&PriceResponse>('/api/projects',input);
 assert.equal(saved.price,null);assert.equal(saved.screenGroups?.[0].analysis?.workerUnavailable,true);
 assert.equal(saved.screenGroups?.[0].hasVisibleArtwork,undefined);
 const retry=await send<{project:Project}&PriceResponse>('/api/projects/'+saved.project.id,input,'PUT');
 assert.ok(retry.price,JSON.stringify(retry));assert.equal(retry.screenGroups?.[0].analysis?.workerUnavailable,undefined);
 assert.equal(retry.screenGroups?.[0].forms,3);assert.equal(retry.screenGroups?.[0].hasVisibleArtwork,true);
 assert.equal(retry.project.id,saved.project.id);assert.deepEqual(retry.project.layers,saved.project.layers);
 assert.deepEqual(fs.readdirSync(app.db.uploadsDir).sort(),uploadsBefore);
 // The ordinary revision-aware retry path for a multi-order draft also
 // recalculates the entire saved group without creating a new draft.
 const lineId=randomUUID();inject=true;
 const draft=await send<MultiOrderDraftResponse>('/api/order-drafts',{items:[{id:lineId,project:input}]});
 assert.equal(draft.items[0].price.price,null);assert.equal(draft.items[0].price.screenGroups?.[0].analysis?.workerUnavailable,true);
 const recoveredDraft=await send<MultiOrderDraftResponse>('/api/order-drafts/'+draft.id,{revision:draft.revision,items:[{id:lineId,project:input}]},'PUT');
 assert.equal(recoveredDraft.id,draft.id);assert.equal(recoveredDraft.revision,draft.revision);
 assert.equal(recoveredDraft.items[0].id,lineId);assert.deepEqual(recoveredDraft.items[0].project.layers,draft.items[0].project.layers);
 assert.ok(recoveredDraft.items[0].price.price);assert.equal(recoveredDraft.items[0].price.screenGroups?.[0].analysis?.workerUnavailable,undefined);
 assert.equal(recoveredDraft.items[0].price.screenGroups?.[0].forms,3);
 assert.deepEqual(fs.readdirSync(app.db.uploadsDir).sort(),uploadsBefore);

 // Shared-run recalculation must include the recovered item exactly once
 // and reallocate preparation/quantity from the ordinary order calculator.
 const engine=new ScreenQuoteEngine(app.db);t.after(()=>engine.close());
 const shared=await layer(['#ff0000','#00ff00']);
 const design=(id:string,l:any):Project=>({id,productId:p.id,productVersion:published.version,size:FIXED_SIZE,quantity:55,color:'#191919',technique:SCREEN_NAME,screenPrinting:{},createdAt:now,updatedAt:now,safeMarginMm:5,layers:[{...l,id:id+'-layer',srcWidthPx:160,srcHeightPx:100} as Layer]});
 const items=['a','b'].map(id=>({id,product:published,project:design(id,shared)}));
 seen=[];inject=true;
 const bundled=await engine.prices(items,app.db.getPricing(),settings,true);
 for(const id of ['a','b']){const result=bundled.get(id)!;assert.ok(result.price,JSON.stringify(result));assert.equal(result.screenGroups?.[0].sharedRunQty,110);assert.equal(result.screenGroups?.[0].forms,3);}
 const expected=await engine.prices(items,app.db.getPricing(),settings,true);
 for(const id of ['a','b'])assert.deepEqual(bundled.get(id)?.price,expected.get(id)?.price);
 // The order/snapshot calculation that opts out of palettes must not
 // introduce an extra job or manufacture a result when the worker fails.
 const fresh=await layer(['#0000ff']);seen=[];inject=true;
 const without=await engine.price(published,design('no-preview',fresh),app.db.getPricing(),settings,false);
 assert.equal(without.price,null);assert.equal(without.screenPalettes,undefined);assert.equal(seen.length,1);
});
