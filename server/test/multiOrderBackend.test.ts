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
import {Db} from '../lib/db';
import {mugGlb} from './universalFixtures';
import type {MultiOrderDraftResponse,MultiOrderSnapshot,Product,Project} from '../../shared/types';
import {FIXED_SIZE} from '../../shared/productMode';
import {isMultiOrderSnapshot} from '../../shared/multiOrder';

const TOKEN='test-multi-order-123456';
const headers={'x-admin-token':TOKEN,'content-type':'application/json'};
const admin={'x-admin-token':TOKEN};
async function instance(t:import('node:test').TestContext) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-multi-order-'));
  const serverContext=createApp({dataDir,adminToken:TOKEN});
  const server=serverContext.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();serverContext.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const get=(url:string,options:RequestInit={})=>fetch(base+url,options);
  const send=(url:string,body:unknown,method='POST',isAdmin=false)=>get(url,{method,headers:isAdmin?headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  async function json<T=any>(response:Response,status=200):Promise<T> {
    const payload=await response.json();
    assert.equal(response.status,status,JSON.stringify(payload));
    return payload;
  }
  async function product(name:string,printPricing:'dtf'|'quote'='dtf') {
    const draft=await json<Product>(await send('/api/admin/products',{name,blank:true,productMode:'volume',
      sizeMode:'fixed',printPricing,printTechnique:'Сублимация',printMarginMm:5},'POST',true),201);
    const url='/api/admin/products/'+draft.id;
    const zoned=await json<Product>(await send(url+'/pieces',{name:'Развёртка',widthMm:200,heightMm:85},'POST',true),201);
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(mugGlb())],{type:'model/gltf-binary'}),'fixture.glb');
    const {url:glbUrl}=await json<{url:string}>(await get('/api/uploads/glb',{method:'POST',headers:admin,body:form}));
    await json(await send(url,{glbUrl,garmentRates:[100,90,80,70],
      glbBindings:[{mesh:'mug_print',role:'print',pieceId:zoned.pieces[0].id},{mesh:'mug_body',role:'fabric'}]},'PUT',true));
    return await json<Product>(await send(url+'/publish',{},'POST',true));
  }
  async function image() {
    const canvas=createCanvas(16,16);
    const ctx=canvas.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,16,16);
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'test.png');
    return await json<{file:string}>(await get('/api/uploads',{method:'POST',body:form}));
  }
  return {...serverContext,dataDir,get,send,json,product,image};
}

const endpoint='/api/order-drafts';
const customer={name:'Тест',phone:'+7 900 123-45-67'};
const state=(p:Product,quantity=1)=>({productId:p.id,productVersion:p.version,size:FIXED_SIZE,quantity,
  color:'#ffffff',layers:[{id:'text',pieceId:p.pieces[0].id,type:'text',text:'Merch',cx:80,cy:40,width:50,height:25}]});
const payload=(d:MultiOrderDraftResponse)=>({revision:d.revision,items:d.items.map(({id,project})=>({id,project}))});
const margins=(d:MultiOrderDraftResponse)=>Object.fromEntries(d.items.map(({id,project})=>[id,project.safeMarginMm]));

test('Набор: миграция старой ссылки, копия позиции, закрепление версии и защита ревизии без изменения одиночного проекта',async t=>{
  const a=await instance(t);
  const first=await a.product('Старое изделие');
  const legacy=await a.json<{project:Project}>(await a.send('/api/projects',state(first,3)),201);
  const old=a.db.getProject(legacy.project.id)!;
  await a.json(await a.send('/api/admin/products/'+first.id,{name:'Новое изделие',printMarginMm:9},'PUT',true));
  const latest=await a.json<Product>(await a.send('/api/admin/products/'+first.id+'/publish',{},'POST',true));
  assert.equal(latest.version,first.version+1);
  // Новая позиция не может молча переключиться с открытой в редакторе старой версии.
  assert.equal((await a.send(endpoint,{items:[{id:randomUUID(),project:state(first,1)}]})).status,409);
  const one=randomUUID(),two=randomUUID(),three=randomUUID();
  const draft=await a.json<MultiOrderDraftResponse>(await a.send(endpoint,{items:[
    // Ссылка на следующую позицию разрешена в том же запросе.
    {id:two,sourceLineId:one,project:{productId:first.id,productVersion:first.version}},
    {id:one,sourceProjectId:legacy.project.id,project:legacy.project},
    {id:three,project:state(latest,1)},
  ]}),201);
  assert.equal(draft.revision,1);
  assert.deepEqual(draft.items.map(item=>item.id),[two,one,three]);
  assert.deepEqual(draft.items.map(item=>item.product.version),[first.version,first.version,latest.version]);
  assert.deepEqual(draft.items.map(item=>item.project.safeMarginMm),[5,5,9]);
  assert.deepEqual(draft.items.map(item=>item.project.quantity),[3,3,1]);
  assert.equal(new Set(draft.items.map(item=>item.project.id)).size,3);
  assert.ok(draft.items.every(item=>item.project.id!==legacy.project.id));
  assert.deepEqual(a.db.getProject(legacy.project.id),old);
  assert.equal(draft.totals.quantity,7);
  const url=endpoint+'/'+draft.id;
  const unchanged=await a.json<MultiOrderDraftResponse>(await a.send(url,payload(draft),'PUT'));
  assert.equal(unchanged.revision,1);
  const withoutLayerIds={revision:unchanged.revision,items:unchanged.items.map(({id,project})=>({id,project:{...project,layers:project.layers.map(({id:_,...layer})=>layer)}}))};
  const replay=await a.json<MultiOrderDraftResponse>(await a.send(url,withoutLayerIds,'PUT'));
  assert.equal(replay.revision,1);
  assert.deepEqual(replay.items.map(item=>item.project.layers.map(layer=>layer.id)),unchanged.items.map(item=>item.project.layers.map(layer=>layer.id)));
  const copy=await a.json<MultiOrderDraftResponse>(await a.send(endpoint,{items:[{id:randomUUID(),sourceProjectId:legacy.project.id,
    project:{productId:first.id,productVersion:first.version,quantity:2}}]}),201);
  assert.equal(copy.items[0].project.quantity,2);
  assert.deepEqual(copy.items[0].project.sizeQuantities,{[FIXED_SIZE]:2});
  const changed=payload(replay);
  changed.items[0].project={...changed.items[0].project,layers:changed.items[0].project.layers.map(layer=>({...layer,text:'Edited'}))};
  const edited=await a.json<MultiOrderDraftResponse>(await a.send(url,changed,'PUT'));
  assert.equal(edited.revision,2);
  assert.equal(edited.items[0].project.layers[0].text,'Edited');
  assert.equal(edited.items[1].project.layers[0].text,'Merch'); // копия независима
  assert.equal((await a.send(url,payload(draft),'PUT')).status,409);
  const wrongVersion=payload(edited);
  wrongVersion.items[0].project={...wrongVersion.items[0].project,productVersion:latest.version};
  assert.equal((await a.send(url,wrongVersion,'PUT')).status,409);
  const restored=await a.json<MultiOrderDraftResponse>(await a.get(url));
  assert.equal(restored.revision,2);
  assert.equal(restored.items[0].product.version,first.version);
  assert.deepEqual(a.db.getProject(legacy.project.id),old);
  const reopened=new Db(a.dataDir);
  try{assert.deepEqual(reopened.getOrderDraft(draft.id)?.items.map(x=>x.project.productVersion),[first.version,first.version,latest.version]);}
  finally{reopened.close();}
});

test('Набор: все позиции валидируются атомарно, безопасные зоны, отдельная цена и повтор отправки одной ревизии',async t=>{
  const a=await instance(t);
  const dtf=await a.product('ДТФ');
  const quote=await a.product('Сублимация','quote');
  const ids=[randomUUID(),randomUUID(),randomUUID()];
  const items=[{id:ids[0],project:state(dtf,1)},{id:ids[1],project:state(dtf,10)},{id:ids[2],project:state(quote,2)}];
  const draft=await a.json<MultiOrderDraftResponse>(await a.send(endpoint,{items}),201);
  assert.deepEqual(draft.items.map(line=>line.price.price?.printTotal??null),[210,1950,null]);
  assert.equal(draft.totals.knownPrintTotal,2160);
  assert.equal(draft.totals.total,null);
  assert.equal(draft.totals.quantity,13);
  assert.equal(draft.totals.unpricedItems,1);
  const url=endpoint+'/'+draft.id,orderUrl=url+'/order';
  for(const safeMargins of [undefined,{[ids[0]]:5,[ids[1]]:5,[ids[2]]:'5'}]) {
    const rejected=await a.send(orderUrl,{...customer,revision:draft.revision,safeMargins});
    assert.equal(rejected.status,400);
  }
  assert.equal((await a.send(orderUrl,{...customer,revision:draft.revision,safeMargins:{...margins(draft),[ids[2]]:6}})).status,409);
  assert.equal(a.db.listOrders().length,0);
  const empty=payload(draft);
  empty.items[1].project={...empty.items[1].project,quantity:0,sizeQuantities:{[FIXED_SIZE]:0}};
  const incomplete=await a.json<MultiOrderDraftResponse>(await a.send(url,empty,'PUT'));
  const emptyOrder=await a.send(orderUrl,{...customer,revision:incomplete.revision,safeMargins:margins(incomplete)});
  assert.equal(emptyOrder.status,400);
  assert.match(JSON.stringify(await emptyOrder.json()),/Позиция 2/);
  const hidden=payload(incomplete);
  hidden.items[1].project={...hidden.items[1].project,quantity:10,sizeQuantities:{[FIXED_SIZE]:10},
    layers:hidden.items[1].project.layers.map(l=>({...l,visible:false}))};
  const invalid=await a.json<MultiOrderDraftResponse>(await a.send(url,hidden,'PUT'));
  const hiddenOrder=await a.send(orderUrl,{...customer,revision:invalid.revision,safeMargins:margins(invalid)});
  assert.equal(hiddenOrder.status,422);
  assert.match(JSON.stringify(await hiddenOrder.json()),/Позиция 2/);
  assert.equal(a.db.listOrders().length,0);
  const fixed=payload(invalid);
  fixed.items[1].project={...fixed.items[1].project,layers:fixed.items[1].project.layers.map(l=>({...l,visible:true}))};
  const ready=await a.json<MultiOrderDraftResponse>(await a.send(url,fixed,'PUT'));
  const receipt=await a.json<{orderId:number;totals:MultiOrderDraftResponse['totals']}>(await a.send(orderUrl,{...customer,revision:ready.revision,safeMargins:margins(ready)}),201);
  assert.deepEqual(receipt.totals,ready.totals);
  const stored=a.db.getStoredOrderSnapshot(receipt.orderId)!;
  assert.ok(isMultiOrderSnapshot(stored));
  assert.equal(stored.items.length,3);
  assert.ok(stored.items.every(item=>item.project.orderedAt));
  assert.ok(a.db.getOrderDraft(draft.id)!.items.every(item=>!item.project.orderedAt));
  const order=a.db.getOrder(receipt.orderId)!;
  assert.equal(order.price,null);
  assert.equal(order.quantity,13);
  assert.equal(order.color,'');
  assert.equal(order.items?.length,3);
  assert.deepEqual(order.multiTotals,receipt.totals);
  assert.equal(a.db.getOrderSnapshot(receipt.orderId),null);
  const again=await a.json<MultiOrderDraftResponse>(await a.send(url,payload(ready),'PUT'));
  assert.equal(again.revision,ready.revision);
  const retried=await a.json<{orderId:number}>(await a.send(orderUrl,{...customer,revision:again.revision}));
  assert.equal(retried.orderId,receipt.orderId);
  const otherBuyer=await a.send(orderUrl,{...customer,phone:'+7 900 222-33-44',revision:again.revision});
  assert.equal(otherBuyer.status,409);
  assert.doesNotMatch(JSON.stringify(await otherBuyer.json()),/orderId|123-45-67/);
  assert.equal((await a.send(orderUrl,{revision:again.revision})).status,400);
  const next=payload(again);
  next.items.pop();
  await a.json(await a.send(url,next,'PUT'));
  const older=await a.json<{orderId:number}>(await a.send(orderUrl,{...customer,revision:again.revision}));
  assert.equal(older.orderId,receipt.orderId);
  assert.equal(a.db.listOrders().length,1);
  assert.deepEqual(a.db.getStoredOrderSnapshot(receipt.orderId),stored);
  // После удаления последней позиции из живого черновика её изделие и снимок
  // заявки всё равно не могут исчезнуть из каталога.
  assert.ok('error' in a.db.deleteProduct(quote.id,true));
  a.db.db.prepare('UPDATE order_drafts SET updated_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',draft.id);
  a.db.purgeProjects('2020-01-01T00:00:00.000Z');
  assert.ok(a.db.getOrderDraft(draft.id));
});

test('Набор: лимиты и ошибочный состав не создают частичный черновик; уборка сохраняет загрузки всех позиций',async t=>{
  const a=await instance(t);
  const p=await a.product('Изделие');
  const q=await a.product('Другое изделие');
  const id=randomUUID();
  const draftCount=()=>Number((a.db.db.prepare('SELECT COUNT(*) n FROM order_drafts').get() as {n:number}).n);
  for(const body of [
    {items:[]},
    {items:[{id,project:state(p)},{id,project:state(q)}]},
    {items:Array.from({length:11},()=>({id:randomUUID(),project:state(p)}))},
    {items:[{id,project:state(p,60000)},{id:randomUUID(),project:state(q,60000)}]},
    {items:Array.from({length:4},()=>({id:randomUUID(),project:{...state(p),layers:Array.from({length:40},()=>state(p).layers[0])}}))},
  ])assert.equal((await a.send(endpoint,body)).status,400);
  assert.equal(draftCount(),0);
  const pic=await a.image();
  const design={...state(q),layers:[{id:'pic',pieceId:q.pieces[0].id,type:'image',file:pic.file,cx:50,cy:40,width:35,height:35}]};
  const draft=await a.json<MultiOrderDraftResponse>(await a.send(endpoint,{items:[{id,project:state(p)},{id:randomUUID(),project:design}]}),201);
  const stale=payload(draft);
  stale.items[1].project={...stale.items[1].project,layers:[{...stale.items[1].project.layers[0],file:randomUUID()+'.png'}]};
  assert.equal((await a.send(endpoint+'/'+draft.id,stale,'PUT')).status,400);
  assert.equal(a.db.getOrderDraft(draft.id)?.revision,draft.revision);
  assert.ok(a.db.referencedUploads().has(pic.file));
  assert.ok('error' in a.db.deleteProduct(q.id,false));
  a.db.db.prepare('UPDATE uploads SET created_at=? WHERE file=?').run('2000-01-01T00:00:00.000Z',pic.file);
  a.housekeeping();
  assert.ok(fs.existsSync(path.join(a.db.uploadsDir,pic.file)));
  a.db.db.prepare('UPDATE order_drafts SET updated_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',draft.id);
  a.housekeeping();
  assert.equal(a.db.getOrderDraft(draft.id),null);
  assert.equal(a.db.getUpload(pic.file),null);
  const other=await a.json<MultiOrderDraftResponse>(await a.send(endpoint,{items:[{id:randomUUID(),project:state(p)},{id:randomUUID(),project:state(q)}]}),201);
  assert.ok('ok' in a.db.deleteProduct(q.id,true));
  assert.equal(a.db.getOrderDraft(other.id),null); // явно подтверждено удаление сохранённых макетов
});

test('Набор: цветовые исполнения одного тарифа независимы, копии и заявки сохраняют выбранную схему',async t=>{
  const a=await instance(t);
  const draft=await a.product('Кружка: цветовые исполнения','quote');
  const url='/api/admin/products/'+draft.id;
  const colors=[{name:'Белый',hex:'#ffffff',dark:false}];
  const v=(id:string,name:string,color:string)=>({id,name,visual:{fixedColor:'#ffffff',meshColors:[{meshKey:'mug_handle',color},{meshKey:'mug_inner',color}],menuColorMeshKey:'mug_handle'}});
  const opts=[{id:'color',name:'Цветная кружка',properties:[],colors,rates:[660,510,450,400],colorways:[v('blue','Голубая','#00a0d0'),v('red','Красная','#dd2020')],colorwaySettings:{locked:false,customTargets:{meshKeys:['mug_handle','mug_inner']}}},
    {id:'white',name:'Белая кружка',properties:[],colors,rates:[510,450,400,350],visual:{fixedColor:'#ffffff'}}];
  await a.json(await a.send(url,{quotePriceIncludesPrint:true,options:opts,glbBindings:[...draft.glbBindings!,{mesh:'mug_handle',role:'static'},{mesh:'mug_inner',role:'static'}]},'PUT',true));
  const p=await a.json<Product>(await a.send(url+'/publish',{},'POST',true));
  const blue={...state(p,2),optionId:'color',colorwayId:'blue',color:'#ffffff'};
  const red={...blue,colorwayId:'red'};
  const src=await a.json<{project:Project}>(await a.send('/api/projects',{...blue,colorwayCustomHex:'#55c421'}),201);
  assert.equal(src.project.color,'#ffffff');assert.equal(src.project.colorwayId,'blue');assert.equal(src.project.colorwayCustomHex,'#55c421');
  const ids=[randomUUID(),randomUUID(),randomUUID(),randomUUID()];
  const d=await a.json<MultiOrderDraftResponse>(await a.send(endpoint,{items:[
    {id:ids[0],sourceProjectId:src.project.id,project:{productId:p.id,productVersion:p.version}},
    {id:ids[1],sourceProjectId:src.project.id,project:{productId:p.id,productVersion:p.version,colorwayId:'red'}},
    {id:ids[2],sourceProjectId:src.project.id,project:{productId:p.id,productVersion:p.version,optionId:'white'}},
    {id:ids[3],project:red},
  ]}),201);
  assert.deepEqual(d.items.map(x=>[x.project.optionId,x.project.colorwayId,x.project.colorwayCustomHex,x.project.color]),[
    ['color','blue','#55c421','#ffffff'],['color','red',undefined,'#ffffff'],['white',undefined,undefined,'#ffffff'],['color','red',undefined,'#ffffff']]);
  assert.deepEqual(d.items.map(x=>x.price.price?.total),[1320,1320,1020,1320]);
  assert.equal(d.totals.total,4980);
  const receipt=await a.json<{orderId:number}>(await a.send(endpoint+'/'+d.id+'/order',{...customer,revision:d.revision,safeMargins:margins(d)}),201);
  const snap=a.db.getStoredOrderSnapshot(receipt.orderId)!;assert.ok(isMultiOrderSnapshot(snap));
  assert.deepEqual(snap.items.map(x=>[x.project.colorwayId,x.project.colorwayCustomHex]),[['blue','#55c421'],['red',undefined],[undefined,undefined],['red',undefined]]);
  const order=a.db.getOrder(receipt.orderId)!;assert.ok(order.items?.[0].optionLabel?.includes('Голубая'));assert.ok(order.items?.[1].optionLabel?.includes('Красная'));
  // New publication of another color cannot alter frozen order or old project.
  await a.json(await a.send(url,{options:[{...opts[0],colorways:[v('red','Красная','#ad2020')]},opts[1]]},'PUT',true));
  await a.json(await a.send(url+'/publish',{},'POST',true));
  assert.deepEqual(a.db.getStoredOrderSnapshot(receipt.orderId),snap);
  const old=await a.json<{project:Project;product:Product}>(await a.get('/api/projects/'+src.project.id));assert.equal(old.product.version,p.version);assert.equal(old.project.colorwayCustomHex,'#55c421');
});
