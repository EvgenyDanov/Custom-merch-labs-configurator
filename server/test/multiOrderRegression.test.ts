import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createCanvas} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {createApp} from '../app';
import {Db} from '../lib/db';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {Product,Layer,MultiOrderDraftResponse} from '../../shared/types';
import {toteGlb,mugGlb} from './universalFixtures';

test('multi order regression: pinned versions, independent tiers, revision and retry, retention, legacy ZIP', async t=>{
  const token='test-multi-order-regression-123';
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-multi-regression-'));
  const a=createApp({dataDir,adminToken:token});
  const server=a.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();a.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const admin={'x-admin-token':token};
  const get=(url:string,options:RequestInit={})=>fetch(base+url,options);
  const send=(url:string,body:unknown,method='POST',asAdmin=false)=>get(url,{method,headers:{'content-type':'application/json',...(asAdmin?admin:{})},body:JSON.stringify(body)});
  async function json<T=any>(response:Response,status=200):Promise<T> {
    const payload=await response.json();
    assert.equal(response.status,status,JSON.stringify(payload));
    return payload;
  }
  async function archive(orderId:number) {
    const r=await get('/api/admin/orders/'+orderId+'/export',{headers:admin});
    assert.equal(r.status,200,r.status===200?undefined:await r.text());
    return JSZip.loadAsync(await r.arrayBuffer());
  }
  const createdAt='2020-01-01T00:00:00.000Z';
  function seedProduct(name:string,quote:boolean):Product {
    const model=randomUUID()+'.glb',pieceId=randomUUID();
    fs.writeFileSync(path.join(a.db.uploadsDir,model),quote?mugGlb():toteGlb());
    const [width,height]=quote?[200,85]:[300,360];
    const draft:Product={id:randomUUID(),name,status:'draft',version:0,patternId:'',
      createdAt,updatedAt:createdAt,pieces:[{id:pieceId,name:'Front',side:'front',glbKey:'front',width,height,
        contour:[[0,0],[width,0],[width,height],[0,height]],centerlineX:width/2,necklineY:0}],
      sizes:[{name:quote?FIXED_SIZE:'M',scale:1}],baseSize:quote?FIXED_SIZE:'M',
      colors:[{name:'White',hex:'#ffffff',dark:false}],fabric:a.db.getPricing().fabrics[0].name,
      techniques:[quote?'Sublimation':DTF_NAME],garmentRates:quote?undefined:[500,450,400,350],
      glbUrl:'/uploads/'+model,glbBindings:[{mesh:quote?'mug_print':'tote_front',role:'print',pieceId}],
      ...(quote?{productMode:'volume',sizeMode:'fixed',printPricing:'quote',printTechnique:'Sublimation',printMarginMm:5}:{})};
    a.db.insertProduct(draft);
    return a.db.publishProduct(draft,createdAt);
  }
  const shirt=seedProduct('Old shirt',false),mug=seedProduct('Old mug',true);
  const layer:Layer={id:'layer',type:'text',text:'Merch',pieceId:shirt.pieces[0].id,cx:100,cy:100,width:40,height:30,rotation:0,visible:true};
  const shirt1={productId:shirt.id,size:'M',quantity:1,color:'#ffffff',layers:[layer]};
  const shirt10={...shirt1,quantity:10,layers:[{...layer,text:'Separate design'}]};
  const customer={name:'Fixture',phone:'+7 900 123-45-67',comment:'Synthetic order only'};
  const single=await json(await send('/api/projects',shirt1),201);
  const legacy=await json(await send('/api/projects/'+single.project.id+'/order',customer),201);
  const legacySnapshot=a.db.getOrderSnapshot(legacy.orderId);
  assert.ok(legacySnapshot);
  const originalZip=await archive(legacy.orderId);
  const originalFile=Object.keys(originalZip.files).find(x=>x.startsWith('prints/')&&x.endsWith('.png'))!;
  assert.ok(originalFile);
  const originalPng=await originalZip.file(originalFile)!.async('nodebuffer');

  // The image exists ONLY in the last position of the multi-order, not in a legacy project.
  const canvas=createCanvas(80,60); const ctx=canvas.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,80,60);
  const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'fixture.png');
  const upload=await json(await get('/api/uploads',{method:'POST',body:form}),200);
  const imageFile=upload.file as string;
  assert.ok(imageFile && fs.existsSync(path.join(a.db.uploadsDir,imageFile)));
  const mugLayer:Layer={id:'image',type:'image',file:imageFile,pieceId:mug.pieces[0].id,cx:50,cy:40,width:40,height:20,rotation:0,visible:true};
  const mug1={productId:mug.id,size:FIXED_SIZE,quantity:1,color:'#ffffff',layers:[mugLayer]};
  const ids=[randomUUID(),randomUUID(),randomUUID()];
  const items=[{id:ids[0],sourceProjectId:single.project.id,project:shirt1},{id:ids[1],project:shirt10},{id:ids[2],project:mug1}];
  let draft=await json<MultiOrderDraftResponse>(await send('/api/order-drafts',{items}),201);
  assert.equal(draft.revision,1);
  assert.equal(draft.items.length,3);
  assert.equal(draft.items[0].price.price?.printTotal,210);
  assert.equal(draft.items[1].price.price?.printTotal,1950);
  assert.equal(draft.items[2].price.price,null);
  assert.deepEqual(draft.totals,{quantity:12,knownTotal:7660,knownPrintTotal:2160,knownGarmentTotal:5500,total:null,unpricedItems:1});
  assert.ok(a.db.referencedUploads().has(imageFile),'non-first draft line upload must be referenced');

  // Two saves at one revision cannot both commit; the loser must not overwrite the winner.
  const url='/api/order-drafts/'+draft.id;
  const orderUrl=url+'/order';
  function edits(q1:number) {
    return draft.items.map((line,i)=>({id:line.id,project:i===0?{...line.project,quantity:q1,sizeQuantities:{M:q1}}:line.project}));
  }
  const staleRevision=draft.revision;
  const competing=await Promise.all([send(url,{revision:staleRevision,items:edits(2)},'PUT'),send(url,{revision:staleRevision,items:edits(3)},'PUT')]);
  assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
  draft=await json<MultiOrderDraftResponse>(await get(url));
  assert.equal(draft.revision,staleRevision+1);
  const qty=draft.items[0].project.quantity;
  assert.ok(qty===2||qty===3);
  const submittedCount=a.db.listOrders().length;
  assert.equal((await send(orderUrl,{...customer,revision:staleRevision})).status,409);
  assert.equal(a.db.listOrders().length,submittedCount);

  // Hidden-only item cannot sneak into a whole order or silently disappear.
  const hidden=draft.items.map((line,i)=>({id:line.id,project:i===2?{...line.project,layers:[{...mugLayer,visible:false}]}:line.project}));
  draft=await json<MultiOrderDraftResponse>(await send(url,{revision:draft.revision,items:hidden},'PUT'));
  const rejected=await send(orderUrl,{...customer,revision:draft.revision,safeMargins:Object.fromEntries(draft.items.map(item=>[item.id,item.project.safeMarginMm]))});
  assert.equal(rejected.status,422,JSON.stringify(await rejected.json()));
  assert.equal(a.db.listOrders().length,submittedCount);

  const repaired=draft.items.map((line,i)=>({id:line.id,project:i===2?{...line.project,layers:[mugLayer]}:line.project}));
  draft=await json<MultiOrderDraftResponse>(await send(url,{revision:draft.revision,items:repaired},'PUT'));
  // Republishing a model does not mutate an existing draft's pinned product version.
  a.db.publishProduct({...mug,name:'Changed mug',printTechnique:'New technology',printMarginMm:10},new Date().toISOString());
  const wrongVersion=await send('/api/order-drafts',{items:[{id:randomUUID(),project:{...mug1,productVersion:mug.version}}]});
  assert.equal(wrongVersion.status,409,'new position must not silently adopt new published geometry');
  const loaded=await json<MultiOrderDraftResponse>(await get(url));
  assert.equal(loaded.items[2].product.version,mug.version);
  assert.equal(loaded.items[2].product.name,'Old mug');
  assert.equal(loaded.items[2].project.technique,'Sublimation');
  await json(await send('/api/admin/products/'+mug.id+'/unpublish',{},'POST',true));
  assert.equal((await get('/api/admin/products/'+mug.id,{method:'DELETE',headers:admin})).status,409,'unpublished product is referenced by last draft line');

  // Double click/concurrent same revision must create exactly one order with one receipt.
  const checkout={...customer,revision:loaded.revision,safeMargins:Object.fromEntries(loaded.items.map(item=>[item.id,item.project.safeMarginMm]))};
  assert.equal((await send(orderUrl,{...customer,revision:loaded.revision})).status,400,'new checkout requires all safe margins');
  const parallel=await Promise.all([send(orderUrl,checkout),send(orderUrl,checkout)]);
  assert.deepEqual(parallel.map(r=>r.status).sort(),[200,201]);
  const receipts=await Promise.all(parallel.map(r=>r.json()));
  assert.equal(receipts[0].orderId,receipts[1].orderId);
  const orderId=receipts[0].orderId;
  assert.equal(a.db.listOrders().length,submittedCount+1);
  // A no-op save (e.g. reopening and pressing save) must not create another submission revision.
  const unchanged=await json<MultiOrderDraftResponse>(await send(url,{revision:loaded.revision,items:loaded.items.map(line=>({id:line.id,project:line.project}))},'PUT'));
  assert.equal(unchanged.revision,loaded.revision);
  const retry=await json(await send(orderUrl,{...customer,revision:unchanged.revision}));
  assert.equal(retry.orderId,orderId);
  assert.equal(a.db.listOrders().length,submittedCount+1);
  const stored=a.db.getStoredOrderSnapshot(orderId)!;
  assert.equal('kind' in stored&&stored.kind,'multi');
  if(!('kind' in stored)) assert.fail('multi snapshot missing');
  assert.equal(stored.items.length,3);
  assert.equal(stored.items[2].product.name,'Old mug');
  assert.equal(stored.items[2].project.safeMarginMm,5);
  assert.equal(a.db.getOrderSnapshot(orderId),null,'legacy snapshot helper must not miscast multi');
  assert.equal((await get('/api/admin/products/'+mug.id+'?includeProjects=true',{method:'DELETE',headers:admin})).status,409);

  a.db.purgeProjects('2100-01-01T00:00:00.000Z');
  assert.ok(a.db.referencedUploads().has(imageFile),'non-first ordered line upload must survive purge');
  assert.deepEqual(a.db.getStoredOrderSnapshot(orderId),stored);
  assert.deepEqual(a.db.getOrderSnapshot(legacy.orderId),legacySnapshot);
  const newZip=await archive(legacy.orderId);
  assert.deepEqual(await newZip.file(originalFile)!.async('nodebuffer'),originalPng,'legacy output changed after multi order');
  const multiZip=await archive(orderId);
  const files=Object.keys(multiZip.files);
  assert.ok(files.filter(name=>name.endsWith('.png')&&!multiZip.files[name].dir).length>=3,'all positions must retain manufacturing outputs');
  assert.ok(files.some(name=>name.endsWith('/'+imageFile)),'last-position original file missing');
});


test('database v3 migration preserves a real legacy project and order snapshot', t=>{
  // Recreate the exact pre-multi schema by removing only the empty tables/indexes
  // introduced in migration 4, then reopen with the new Db constructor.
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-multi-migration-'));
  let db:Db|undefined;
  t.after(()=>{db?.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  db=new Db(dataDir);
  const createdAt='2020-01-01T00:00:00.000Z';
  const product:Product={id:randomUUID(),name:'Legacy product',status:'draft',version:0,patternId:'',
    pieces:[{id:'piece',name:'Front',glbKey:'front',side:'front',width:200,height:200,contour:[[0,0],[200,0],[200,200],[0,200]]}],
    colors:[{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',scale:1}],techniques:[DTF_NAME],fabric:'',
    createdAt,updatedAt:createdAt};
  db.insertProduct(product);
  const pub=db.publishProduct(product,createdAt);
  const project={id:randomUUID(),productId:pub.id,productVersion:pub.version,color:'#ffffff',size:'M',
    technique:DTF_NAME,quantity:1,layers:[],createdAt,updatedAt:createdAt};
  db.insertProject(project);
  const snapshot={product:pub,project,price:{price:null,problems:[],warnings:[]}};
  const id=db.insertOrder(project.id,{name:'Fixture',phone:'+79001234567',email:'',comment:''},snapshot,createdAt);
  const orderBefore=db.getOrder(id);
  db.db.exec('DROP TABLE eskiz_intake_deliveries; DROP TABLE order_download_links; ALTER TABLE orders DROP COLUMN telegram_progress; DROP TABLE upload_opacity_proofs; DROP TABLE order_draft_submissions; DROP TABLE order_drafts; DROP INDEX orders_project_id; PRAGMA user_version=3;');
  db.close();db=undefined;
  db=new Db(dataDir);
  assert.equal(db.db.pragma('user_version',{simple:true}),8);
  assert.deepEqual(db.getProject(project.id),project);
  assert.deepEqual(db.getOrderSnapshot(id),snapshot);
  assert.deepEqual(db.getOrder(id),orderBefore);
  assert.ok(db.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='order_drafts'").get());
  assert.ok(db.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='order_draft_submissions'").get());
});
