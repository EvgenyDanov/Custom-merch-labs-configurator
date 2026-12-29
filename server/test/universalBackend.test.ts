import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';
import {createApp} from '../app';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE,productMode,sizeMode,printPricingMode} from '../../shared/productMode';
import {fixedOptionColor,optionMenuColor,stockColors} from '../../shared/productOptions';
import type {Product, PriceResponse, Project} from '../../shared/types';
import {mugGlb,toteGlb} from './universalFixtures';

const TOKEN='test-universal-products-123';
const headers={'x-admin-token':TOKEN,'content-type':'application/json'};
const admin={'x-admin-token':TOKEN};
async function instance(t:import('node:test').TestContext) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-universal-'));
  const serverContext=createApp({dataDir,adminToken:TOKEN});
  const server=serverContext.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();serverContext.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const get=(url:string,options:RequestInit={})=>fetch(base+url,options);
  const send=(url:string,body:unknown,method='POST',isAdmin=true)=>get(url,{method,headers:isAdmin?headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  async function json<T=any>(response:Response,status=200):Promise<T> {
    const payload=await response.json();
    assert.equal(response.status,status,JSON.stringify(payload));
    return payload;
  }
  async function uploadGlb(bytes:Buffer):Promise<string> {
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(bytes)],{type:'model/gltf-binary'}),'fixture.glb');
    return (await json<{url:string}>(await get('/api/uploads/glb',{method:'POST',headers:admin,body:form}))).url;
  }
  return {...serverContext,base,get,send,json,uploadGlb};
}

// Изменяем только описание синтетического GLB, оставляя исходные буферы.
function rewriteGlbJson(buffer:Buffer,edit:(json:any)=>void):Buffer {
  const size=buffer.readUInt32LE(12);
  const json=JSON.parse(buffer.toString('utf8',20,20+size).trimEnd());
  edit(json);
  const next=Buffer.from(JSON.stringify(json));
  const chunk=Buffer.concat([next,Buffer.alloc((4-next.length%4)%4,0x20)]);
  const header=Buffer.from(buffer.subarray(0,20));
  const rest=buffer.subarray(20+size);
  header.writeUInt32LE(header.length+chunk.length+rest.length,8);
  header.writeUInt32LE(chunk.length,12);
  return Buffer.concat([header,chunk,rest]);
}

test('Универсальная карточка: строгие режимы, прямоугольные и SVG зоны, защита старого режима',async t=>{
  const a=await instance(t);
  const endpoint='/api/admin/products';
  const legacy=await a.json<Product>(await a.send(endpoint,{blank:true}),201);
  assert.equal(legacy.productMode,undefined);
  assert.equal(productMode(legacy),'apparel');
  assert.equal(sizeMode(legacy),'apparel');
  assert.deepEqual(legacy.sizes,[{name:'M',scale:1}]);
  assert.equal((await a.send(endpoint+'/'+legacy.id+'/pieces',{name:'Зона',widthMm:10,heightMm:20})).status,400);
  for (const patch of [{productMode:'invalid'},{sizeMode:'none'},{printPricing:'oops'},{printMarginMm:51},{printMarginMm:'0'},{printTechnique:42}]) {
    assert.equal((await a.send(endpoint,{blank:true,...patch})).status,400);
  }
  const flat=await a.json<Product>(await a.send(endpoint,{blank:true,name:'Шопер',productMode:'flat'}),201);
  assert.equal(sizeMode(flat),'dimensions');
  assert.equal(flat.sizes[0].name,flat.baseSize);
  assert.ok(flat.baseSize);
  const url=endpoint+'/'+flat.id;
  const incomplete=await a.json<Product>(await a.send(url,{sizes:[{name:'38 × 42',scale:1}],baseSize:'38 × 42'},'PUT'));
  assert.equal(incomplete.sizes[0].widthCm,undefined);
  assert.equal((await a.send(url,{sizes:[{name:'38 × 42',scale:1,widthCm:0}]},'PUT')).status,400);
  assert.equal((await a.get(url+'/pieces',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);
  for(const payload of [{name:'',widthMm:10,heightMm:20},{name:'X',widthMm:-1,heightMm:20},{name:'X',widthMm:3001,heightMm:20},{name:'X',widthMm:'20',heightMm:20},{name:'X',widthMm:20,heightMm:20,side:'top'}])
    assert.equal((await a.send(url+'/pieces',payload)).status,400);
  const withZone=await a.json<Product>(await a.send(url+'/pieces',{name:'Бирка',widthMm:20.5,heightMm:10.25}),201);
  const zone=withZone.pieces[0];
  assert.deepEqual(zone.contour,[[0,0],[20.5,0],[20.5,10.25],[0,10.25]]);
  assert.notEqual(zone.printable,false);
  assert.equal(zone.side,'other');
  const resized=await a.json<Product>(await a.send(url+'/pieces/'+zone.id+'/resize',{widthMm:80,heightMm:40}));
  assert.deepEqual(resized.pieces[0].contour,[[0,0],[80,0],[80,40],[0,40]]);
  assert.equal((await a.send(url+'/pieces/'+zone.id+'/resize',{widthMm:80})).status,400);
  const noZone=await a.json<Product>(await a.get(url+'/pieces/'+zone.id,{method:'DELETE',headers:admin}));
  assert.deepEqual(noZone.pieces,[]);
  const fd=new FormData();
  fd.set('file',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="20mm" viewBox="0 0 30 20"><path id="Sleeve" d="M 0 0 L 30 0 L 30 20 L 0 20 Z"/></svg>'],{type:'image/svg+xml'}),'small.svg');
  fd.set('mmPerUnit','1');
  const pattern=await a.json<{id:string}>(await a.get('/api/admin/patterns',{method:'POST',headers:admin,body:fd}),201);
  const imported=await a.json<Product>(await a.send(url,{patternId:pattern.id},'PUT'));
  assert.equal(imported.pieces.length,1);
  assert.equal(imported.pieces[0].side,'other');
  assert.equal(imported.pieces[0].width,30);
  assert.notEqual(imported.pieces[0].printable,false);
  const old=await a.json<Product>(await a.send(endpoint,{patternId:pattern.id},'POST'),201);
  assert.equal(old.pieces[0].printable,false);
});

test('Шопер: габариты изделия отдельно от зон, ДТФ и ручная GLB-привязка',async t=>{
  const a=await instance(t);
  const endpoint='/api/admin/products';
  const draft=await a.json<Product>(await a.send(endpoint,{blank:true,name:'Шопер',productMode:'flat',sizeMode:'dimensions',printPricing:'dtf',printMarginMm:0,
    baseSize:'38×42',sizes:[{name:'38×42',scale:1,widthCm:38,lengthCm:42},{name:'45×50',scale:1,widthCm:45,lengthCm:50}]}),201);
  const url=endpoint+'/'+draft.id;
  const front=await a.json<Product>(await a.send(url+'/pieces',{name:'Перед',widthMm:300,heightMm:360,side:'front'}),201);
  const both=await a.json<Product>(await a.send(url+'/pieces',{name:'Спинка',widthMm:300,heightMm:360,side:'back'}),201);
  const glbUrl=await a.uploadGlb(toteGlb());
  await a.json(await a.send(url,{glbUrl},'PUT'));
  assert.equal((await a.send(url+'/automatch',{glbUrl})).status,409);
  assert.equal((await a.send(url+'/publish',{})).status,422); // нет явной привязки
  const bindings=[{mesh:'tote_front',role:'print',pieceId:front.pieces[0].id},{mesh:'tote_back',role:'print',pieceId:both.pieces[1].id},
    {mesh:'tote_body',role:'fabric'},{mesh:'tote_handle_front',role:'static'},{mesh:'tote_handle_back',role:'static'}];
  await a.json(await a.send(url,{glbBindings:bindings},'PUT'));
  const published=await a.json<Product>(await a.send(url+'/publish',{}));
  assert.equal(published.version,1);
  assert.equal(published.pieces[0].necklineY,undefined); // горловина не требуется
  const product=await a.json<Product[]>(await a.get('/api/products'));
  assert.equal(product[0].techniques[0],DTF_NAME);
  const payload={productId:draft.id,size:'45×50',quantity:1,color:'#ffffff',
    layers:[{id:'p',pieceId:front.pieces[0].id,type:'text',text:'Merch',cx:340,cy:100,width:20,height:30}]};
  const priced=await a.json<PriceResponse>(await a.send('/api/price',payload,'POST',false));
  assert.equal(priced.price?.printTotal,210);
  assert.equal(priced.dtfGroups?.length,1);
  assert.equal(priced.dtfGroups?.[0].size,'45×50');
  assert.equal(priced.dtfGroups?.[0].x1,350);
  // При том же положении на меньшем размере рисунок не пересекается с зоной.
  const small=await a.json<PriceResponse>(await a.send('/api/price',{...payload,size:'38×42'},'POST',false));
  assert.equal(small.dtfGroups?.length,0);
  assert.equal(small.price,null);
  // Габариты обязательны именно при публикации.
  await a.json(await a.send(url,{sizes:[{name:'38×42',scale:1},{name:'45×50',scale:1,widthCm:45,lengthCm:50}],baseSize:'38×42'},'PUT'));
  assert.equal((await a.send(url+'/publish',{})).status,422);
  assert.equal(a.db.getPublished(draft.id)?.sizes[0].widthCm,38);
});

test('Кружка: фиксированный размер, цена по запросу, обрезка, заказ и перенос снимка',async t=>{
  const a=await instance(t), b=await instance(t);
  const draft=await a.json<Product>(await a.send('/api/admin/products',{name:'Кружка 330 мл',blank:true,productMode:'volume',
    sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация',printMarginMm:5}),201);
  assert.equal(sizeMode(draft),'fixed');
  assert.equal(printPricingMode(draft),'quote');
  assert.deepEqual(draft.sizes,[{name:FIXED_SIZE,scale:1}]);
  assert.deepEqual(draft.techniques,['Сублимация']);
  const url='/api/admin/products/'+draft.id;
  const zoned=await a.json<Product>(await a.send(url+'/pieces',{name:'Развёртка',widthMm:200,heightMm:85}),201);
  const pieceId=zoned.pieces[0].id;
  const glbUrl=await a.uploadGlb(mugGlb());
  await a.json(await a.send(url,{glbUrl,glbBindings:[{mesh:'nonexistent',role:'print',pieceId}]},'PUT'));
  assert.equal((await a.send(url+'/publish',{})).status,422);
  const bindings=[{mesh:'mug_print',role:'print',pieceId},{mesh:'mug_handle',role:'static'},{mesh:'mug_body',role:'fabric'}];
  const corrupt=await a.uploadGlb(rewriteGlbJson(mugGlb(),json=>{
    const mesh=json.meshes.find((m:any)=>m.name==='mug_print');
    const attr=mesh.primitives[0].attributes;
    json.accessors[attr.POSITION].count=70_000_000;
    json.accessors[attr.TEXCOORD_0].count=70_000_000;
  }));
  await a.json(await a.send(url,{glbUrl:corrupt,glbBindings:bindings},'PUT'));
  assert.equal((await a.send(url+'/publish',{})).status,422); // до чтения/выделения массивов
  await a.json(await a.send(url,{glbUrl,glbBindings:bindings,printMarginMm:50},'PUT'));
  const erased=await a.send(url+'/publish',{});
  assert.equal(erased.status,422);
  assert.match(JSON.stringify(await erased.json()),/перекрывает зону/);
  await a.json(await a.send(url,{printMarginMm:5},'PUT'));
  const pub=await a.json<Product>(await a.send(url+'/publish',{}));
  assert.equal(pub.productMode,'volume');
  const design={productId:draft.id,quantity:3,color:'#ffffff',layers:[{id:'print',pieceId,type:'text',text:'CML',cx:10,cy:40,width:40,height:20}]};
  const saved=await a.json<PriceResponse&{project:Project}>(await a.send('/api/projects',design,'POST',false),201);
  assert.equal(saved.project.size,FIXED_SIZE);
  assert.deepEqual(saved.project.sizeQuantities,{[FIXED_SIZE]:3});
  assert.equal(saved.project.technique,'Сублимация');
  assert.equal(saved.price,null);
  assert.equal(saved.dtfGroups?.length,1);
  assert.equal(saved.dtfGroups?.[0].format,undefined);
  assert.equal(saved.dtfGroups?.[0].x0,5);
  assert.equal(saved.dtfGroups?.[0].x1,30);
  const orderUrl='/api/projects/'+saved.project.id+'/order';
  const customer={name:'Тест',phone:'+7 900 123-45-67'};
  assert.equal((await a.send(orderUrl,{...customer,safeMarginMm:10},'POST',false)).status,409);
  const order=await a.json<{orderId:number;price:unknown}>(await a.send(orderUrl,{...customer,safeMarginMm:5},'POST',false),201);
  assert.equal(order.price,null);
  const snap=a.db.getOrderSnapshot(order.orderId)!;
  assert.equal(snap.project.safeMarginMm,5);
  assert.equal(snap.project.technique,'Сублимация');
  assert.equal(snap.product.productMode,'volume');
  assert.equal(snap.price.dtfGroups?.[0].x0,5);
  // У полностью обрезанного файла нет видимой зоны, даже если его центр формально внутри.
  const invisible={...design,layers:[{...design.layers[0],cx:1,cy:1,width:2,height:2}]};
  const empty=await a.json<PriceResponse&{project:Project}>(await a.send('/api/projects',invisible,'POST',false),201);
  assert.equal(empty.dtfGroups?.length,0);
  assert.equal((await a.send('/api/projects/'+empty.project.id+'/order',customer,'POST',false)).status,422);
  // Для универсальной зоны видимая часть важна даже при центре за границей.
  const cropped=await a.json<PriceResponse&{project:Project}>(await a.send('/api/projects',
    {...design,layers:[{...design.layers[0],cx:-10}]},'POST',false),201);
  assert.equal(cropped.dtfGroups?.[0].x0,5);
  assert.equal(cropped.dtfGroups?.[0].x1,10);
  await a.json(await a.send('/api/projects/'+cropped.project.id+'/order',customer,'POST',false),201);
  const deleted=await a.json<Product>(await a.get(url+'/pieces/'+pieceId,{method:'DELETE',headers:admin}));
  assert.deepEqual(deleted.pieces,[]);
  assert.equal(deleted.glbBindings?.some(x=>x.pieceId===pieceId),false);
  assert.equal(a.db.getPublished(draft.id)?.pieces.length,1);
  const restored=await a.json<{product:Product;project:Project}>(await a.get('/api/projects/'+saved.project.id));
  assert.equal(restored.product.pieces[0].id,pieceId);
  assert.equal(restored.project.technique,'Сублимация');
  const exported=await a.get('/api/admin/orders/'+order.orderId+'/export',{headers:admin});
  assert.equal(exported.status,200);
  const zip=await JSZip.loadAsync(await exported.arrayBuffer());
  assert.ok(Object.keys(zip.files).some(name=>name.startsWith('prints/') && name.endsWith('.png')));
  assert.ok(Object.keys(zip.files).some(name=>name.startsWith('originals/layers/') && name.endsWith('.png')));
  const archive=await a.get('/api/admin/transfer',{headers:admin});
  assert.equal(archive.status,200);
  const form=new FormData();
  form.set('file',new Blob([await archive.arrayBuffer()]),'fixture.cmlabs');
  form.set('action','import');
  form.set('publish','true');
  await b.json(await b.get('/api/admin/transfer',{method:'POST',headers:admin,body:form}));
  const copied=b.db.listProducts()[0];
  assert.notEqual(copied.id,draft.id);
  assert.deepEqual(copied.sizes,[{name:FIXED_SIZE,scale:1}]);
  assert.equal(copied.printTechnique,'Сублимация');
  assert.equal(copied.printMarginMm,5);
  assert.equal(copied.productMode,'volume');
  assert.equal(copied.pieces.length,0);
  assert.equal(b.db.getPublished(copied.id)?.pieces[0].id,pieceId);
});

test('Складские варианты объёмных изделий: цвета мешей, термохромное покрытие, цены и неизменяемые снимки',async t=>{
  const a=await instance(t), b=await instance(t);
  const draft=await a.json<Product>(await a.send('/api/admin/products',{name:'Кружка 330 мл',blank:true,productMode:'volume',
    sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'}),201);
  const url='/api/admin/products/'+draft.id;
  const zoned=await a.json<Product>(await a.send(url+'/pieces',{name:'Развёртка',widthMm:200,heightMm:85}),201);
  const pieceId=zoned.pieces[0].id;
  const glbUrl=await a.uploadGlb(mugGlb());
  const bindings=[{mesh:'mug_print',role:'print',pieceId},{mesh:'mug_handle',role:'static'},{mesh:'mug_body',role:'fabric'},
    {mesh:'mug_bottom',role:'static'},{mesh:'mug_rim',role:'static'},{mesh:'mug_inner',role:'static'}];
  const base={properties:[],colors:[{name:'Белый',hex:'#ffffff',dark:false}],rates:[100,90,80,70]};
  const options=[
    {...base,id:'white',name:'Белая',visual:{fixedColor:'#ffffff'}},
    {...base,id:'blue',name:'Синяя',rates:[170,150,130,110],visual:{fixedColor:'#FFFFFF',menuColorMeshKey:'mug_handle',meshColors:[
      {meshKey:'mug_handle',color:'#1133AA'},{meshKey:'mug_rim',color:'#113377'},{meshKey:'mug_inner',color:'#113377'}
    ]}},
    {...base,id:'heat',name:'Хамелеон',rates:[250,225,200,175],visual:{fixedColor:'#ffffff',meshColors:[{meshKey:'mug_handle',color:'#151515'}],
      heatReveal:{meshKeys:['mug_body','mug_print'],coldColor:'#1a1a1a',hotColor:'#ffffff'}}}
  ];
  const working=await a.json<Product>(await a.send(url,{glbUrl,glbBindings:bindings,options},'PUT'));
  assert.equal(working.options?.[1].visual?.fixedColor,'#ffffff');
  assert.equal(working.options?.[1].visual?.menuColorMeshKey,'mug_handle');
  assert.deepEqual(optionMenuColor(working,'blue'),{hex:'#1133aa',name:'Синяя'});
  assert.equal(fixedOptionColor(working,'blue'),'#ffffff');
  assert.deepEqual(stockColors(working,'blue'),base.colors);
  assert.deepEqual(optionMenuColor(working,'white'),{hex:'#ffffff',name:'Белый'});
  assert.equal(optionMenuColor(working,'heat')?.hex,'#1a1a1a');
  const flexible=structuredClone(working);
  delete flexible.options![1].visual!.fixedColor;
  assert.deepEqual(optionMenuColor(flexible,'blue'),{hex:'#1133aa',name:'Синяя'});
  assert.equal(fixedOptionColor(flexible,'blue'),undefined);
  assert.deepEqual(stockColors(flexible,'blue'),base.colors);
  delete flexible.options![1].visual!.menuColorMeshKey;
  assert.equal(optionMenuColor(flexible,'blue'),undefined);
  assert.equal(optionMenuColor({...working,productMode:'apparel'},'blue'),undefined);
  assert.deepEqual(working.options?.[2].visual,options[2].visual);
  for(const visual of [
    {fixedColor:'#zzzzzz'},
    {meshColors:[{meshKey:'mug_handle',color:'#111111'},{meshKey:'mug_handle',color:'#222222'}]},
    {fixedColor:'#ffffff',heatReveal:{meshKeys:[],coldColor:'#000000',hotColor:'#ffffff'}},
    {fixedColor:'#000000',heatReveal:{meshKeys:['mug_print'],coldColor:'#222222',hotColor:'#ffffff'}},
    {fixedColor:'#ffffff',heatReveal:{meshKeys:['mug_print'],coldColor:'#ffffff',hotColor:'#ffffff'}},
    {fixedColor:'#ffffff',meshColors:[{meshKey:'mug_body',color:'#000000'}],heatReveal:{meshKeys:['mug_body','mug_print'],coldColor:'#000000',hotColor:'#ffffff'}},
    {fixedColor:'#ffffff',menuColorMeshKey:'mug_handle'},
    {fixedColor:'#ffffff',menuColorMeshKey:'mug_inner',meshColors:[{meshKey:'mug_handle',color:'#113377'}]},
    {fixedColor:'#ffffff',menuColorMeshKey:' mug_handle',meshColors:[{meshKey:'mug_handle',color:'#113377'}]},
    {fixedColor:'#ffffff',menuColorMeshKey:null,meshColors:[{meshKey:'mug_handle',color:'#113377'}]},
    {fixedColor:'#ffffff',unexpected:true}
  ]) {
    assert.equal((await a.send(url,{options:[{...options[0],visual}]},'PUT')).status,400);
  }
  for(const visual of [
    {meshColors:[{meshKey:'unknown',color:'#111111'}]},
    {meshColors:[{meshKey:'mug_print',color:'#111111'}]},
    {fixedColor:'#ffffff',heatReveal:{meshKeys:['mug_body'],coldColor:'#000000',hotColor:'#ffffff'}}
  ]) {
    // Invalid bindings may be repaired while editing a draft; they cannot be published.
    await a.json(await a.send(url,{options:[{...options[0],visual}]},'PUT'));
    assert.equal((await a.send(url+'/publish',{})).status,422);
  }
  await a.json(await a.send(url,{options},'PUT'));
  const published=await a.json<Product>(await a.send(url+'/publish',{}));
  assert.equal(published.version,1);
  assert.equal(published.options?.[1].visual?.menuColorMeshKey,'mug_handle');
  assert.deepEqual(optionMenuColor(published,'blue'),{hex:'#1133aa',name:'Синяя'});
  assert.deepEqual(published.options?.[2].visual,options[2].visual);
  const design={productId:draft.id,optionId:'blue',quantity:30,color:'#f01010',layers:[
    {id:'print',pieceId,type:'text',text:'CML',cx:80,cy:40,width:35,height:20}]};
  const saved=await a.json<PriceResponse&{project:Project}>(await a.send('/api/projects',design,'POST',false),201);
  assert.equal(saved.project.color,'#ffffff'); // stock variant is server-authoritative
  assert.equal(saved.project.optionId,'blue');
  assert.equal(saved.price,null); // printing remains "price on request"
  assert.equal(saved.knownGarmentTotal,4500);
  const hot=await a.json<PriceResponse&{project:Project}>(await a.send('/api/projects',{...design,optionId:'heat'},'POST',false),201);
  assert.equal(hot.knownGarmentTotal,6750);
  assert.equal((await a.send('/api/projects',{...design,optionId:'heat',supplierColor:{paletteId:'fake'}},'POST',false)).status,400);
  // A later catalog revision or deletion cannot change the prior composition/prices.
  await a.json(await a.send(url,{options:[{...options[0],rates:[999,999,999,999]}]},'PUT'));
  await a.json(await a.send(url+'/publish',{}));
  const restored=await a.json<{product:Product;project:Project}>(await a.get('/api/projects/'+saved.project.id));
  assert.equal(restored.product.version,1);
  assert.deepEqual(restored.product.options?.[1].visual,working.options?.[1].visual);
  // Catalog transfer preserves draft and published visual settings.
  await a.json(await a.send(url,{options},'PUT'));
  await a.json(await a.send(url+'/publish',{}));
  const archive=await a.get('/api/admin/transfer',{headers:admin});
  assert.equal(archive.status,200);
  const form=new FormData();
  form.set('file',new Blob([await archive.arrayBuffer()]),'fixture.cmlabs');
  form.set('action','import');form.set('publish','true');
  await b.json(await b.get('/api/admin/transfer',{method:'POST',headers:admin,body:form}));
  const copied=b.db.listProducts()[0];
  assert.deepEqual(copied.options?.[1].visual,working.options?.[1].visual);
  assert.deepEqual(b.db.getPublished(copied.id)?.options?.[1].visual,working.options?.[1].visual);
  assert.deepEqual(copied.options?.[2].visual,options[2].visual);
  assert.deepEqual(b.db.getPublished(copied.id)?.options?.[2].visual,options[2].visual);
  const apparel=await a.json<Product>(await a.send('/api/admin/products',{name:'Одежда',blank:true}),201);
  assert.equal((await a.send('/api/admin/products/'+apparel.id,{options},'PUT')).status,400);
});

test('Тиражные диапазоны изделия: общие границы, независимые цены, версии и перенос',async t=>{
  const a=await instance(t),b=await instance(t);
  const draft=await a.json<Product>(await a.send('/api/admin/products',{name:'Кружка с тарифами',blank:true,productMode:'volume',
    sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'}),201);
  const url='/api/admin/products/'+draft.id;
  const zoned=await a.json<Product>(await a.send(url+'/pieces',{name:'Развёртка',widthMm:205,heightMm:96}),201);
  const pieceId=zoned.pieces[0].id;
  const glbUrl=await a.uploadGlb(mugGlb());
  const glbBindings=[{mesh:'mug_print',role:'print',pieceId},{mesh:'mug_handle',role:'static'},{mesh:'mug_body',role:'fabric'},
    {mesh:'mug_inner',role:'static'},{mesh:'mug_rim',role:'static'},{mesh:'mug_bottom',role:'static'}];
  const base={properties:[],colors:[{name:'Белый',hex:'#ffffff',dark:false}]};
  const options=[{...base,id:'white',name:'Белая',rates:[100,90,80,70]},{...base,id:'heat',name:'Хамелеон',rates:[200,180,160,140]}];
  await a.json(await a.send(url,{glbUrl,glbBindings,options,garmentRates:[100,90,80,70]},'PUT'));
  await a.json(await a.send(url+'/publish',{}));
  const design={productId:draft.id,optionId:'heat',quantity:10,color:'#ffffff',layers:[
    {id:'print',pieceId,type:'text',text:'CML',cx:80,cy:40,width:35,height:20}]};
  const old=await a.json<PriceResponse&{project:Project}>(await a.send('/api/projects',design,'POST',false),201);
  assert.equal(old.knownGarmentTotal,2000);
  const starts=[1,5,10,20,50,100,500]; // Explicit 7 columns must NOT trigger legacy tariff selection.
  const next=options.map((o,i)=>({...o,rates:i?[200,190,180,170,160,null,130]:[100,90,80,70,60,50,40]}));
  const rates=[100,90,80,70,60,50,40];
  for(const invalid of [[],[2,3],[1,1],[1,0],[1,2.5],[1,100001],[1,'5'],Array.from({length:13},(_,i)=>i+1)]){
    assert.equal((await a.send(url,{garmentTierStarts:invalid},'PUT')).status,400);
  }
  assert.equal((await a.send(url,{garmentTierStarts:starts},'PUT')).status,400);
  assert.equal((await a.send(url,{garmentTierStarts:starts,options:next},'PUT')).status,400);
  assert.equal((await a.send(url,{garmentTierStarts:starts,garmentRates:rates,options:[options[0]]},'PUT')).status,400);
  assert.equal(a.db.getProduct(draft.id)?.garmentTierStarts,undefined);
  const updated=await a.json<Product>(await a.send(url,{garmentTierStarts:starts,garmentRates:rates,options:next},'PUT'));
  assert.deepEqual(updated.garmentTierStarts,starts);
  assert.equal((updated as Product&{dirty:boolean}).dirty,true);
  assert.deepEqual(a.db.getPublished(draft.id)?.options?.map(o=>o.rates),options.map(o=>o.rates));
  await a.json(await a.send(url+'/publish',{}));
  for(const [quantity,rate] of [[1,200],[4,200],[5,190],[9,190],[10,180],[19,180],[20,170],[49,170],[50,160],[99,160],[500,130],[1000,130]]){
    const price=await a.json<PriceResponse>(await a.send('/api/price',{...design,quantity},'POST',false));
    assert.equal(price.price,null);
    assert.equal(price.knownGarmentTotal,rate*quantity);
  }
  const unknown=await a.json<PriceResponse>(await a.send('/api/price',{...design,quantity:100},'POST',false));
  assert.equal(unknown.knownGarmentTotal,undefined);
  const white=await a.json<PriceResponse>(await a.send('/api/price',{...design,optionId:'white',quantity:10},'POST',false));
  assert.equal(white.knownGarmentTotal,800);
  const restored=await a.json<{product:Product;project:Project}>(await a.get('/api/projects/'+old.project.id));
  assert.equal(restored.product.version,1);
  assert.equal(restored.product.garmentTierStarts,undefined);
  assert.equal(restored.product.options?.[1].rates[0],200);
  const archive=await a.get('/api/admin/transfer',{headers:admin});
  assert.equal(archive.status,200);
  const form=new FormData();
  form.set('file',new Blob([await archive.arrayBuffer()]),'tiers.cmlabs');
  form.set('action','import');form.set('publish','true');
  await b.json(await b.get('/api/admin/transfer',{method:'POST',headers:admin,body:form}));
  const copied=b.db.listProducts()[0];
  assert.deepEqual(copied.garmentTierStarts,starts);
  assert.deepEqual(b.db.getPublished(copied.id)?.options?.[1].rates,next[1].rates);
  // A return to the default grid must update all corresponding rows together.
  assert.equal((await a.send(url,{garmentTierStarts:null},'PUT')).status,400);
  await a.json(await a.send(url,{garmentTierStarts:null,garmentRates:[100,90,80,70],options},'PUT'));
  assert.equal(a.db.getProduct(draft.id)?.garmentTierStarts,undefined);
});
