import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {contentKey,productModeProblem} from '../lib/sanitize';
import {quotePriceIncludesPrint} from '../../shared/productMode';
import type {Product} from '../../shared/types';
import {mugGlb} from './universalFixtures';

const token='test-includes-print-settings-123';
const admin={'x-admin-token':token};
async function instance(t:import('node:test').TestContext){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-includes-print-'));
  const ctx=createApp({dataDir,adminToken:token});
  const server=ctx.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const get=(url:string,options:RequestInit={})=>fetch(base+url,options);
  async function send<T=Product&{dirty:boolean}>(url:string,body:unknown,method='POST',status=200){
    const r=await get(url,{method,headers:{...admin,'content-type':'application/json'},body:JSON.stringify(body)});
    const result=await r.json();assert.equal(r.status,status,JSON.stringify(result));return result as T;
  }
  return {...ctx,get,send};
}

test('Цена с нанесением: только явное согласованное включение флага; старые записи эквивалентны выключенному',()=>{
  const base:Product={id:'legacy',name:'Legacy',status:'published',version:1,patternId:'',pieces:[],colors:[],sizes:[],techniques:[],fabric:'',createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  const volume:Product={...base,productMode:'volume'};
  assert.equal(quotePriceIncludesPrint(base),false);
  assert.equal(quotePriceIncludesPrint(volume),false);
  assert.equal(quotePriceIncludesPrint({...volume,quotePriceIncludesPrint:true}),true);
  assert.equal(quotePriceIncludesPrint({...volume,productMode:'flat',printPricing:'quote',quotePriceIncludesPrint:true}),true);
  assert.equal(quotePriceIncludesPrint({...volume,productMode:'flat',quotePriceIncludesPrint:true}),false);
  assert.equal(quotePriceIncludesPrint({...volume,printPricing:'dtf',quotePriceIncludesPrint:true}),false);
  assert.equal(quotePriceIncludesPrint({...base,printPricing:'quote',quotePriceIncludesPrint:true}),false);
  assert.equal(contentKey(volume),contentKey({...volume,quotePriceIncludesPrint:false}));
  assert.notEqual(contentKey(volume),contentKey({...volume,quotePriceIncludesPrint:true}));
  for(const raw of [null,1,'true',{},[]])assert.ok(productModeProblem({quotePriceIncludesPrint:raw}));
});

test('Цена с нанесением: API, публикации, неизменяемые версии, сброс режимов и перенос каталога',async t=>{
  const a=await instance(t), b=await instance(t);
  const endpoint='/api/admin/products';
  const mug={name:'Кружка 330 мл',blank:true,productMode:'volume',sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'};
  for(const patch of [
    {productMode:'apparel',quotePriceIncludesPrint:true},
    {productMode:'flat',printPricing:'dtf',quotePriceIncludesPrint:true},
    {printPricing:'dtf',quotePriceIncludesPrint:true},
    {quotePriceIncludesPrint:'true'}, {quotePriceIncludesPrint:null}, {quotePriceIncludesPrint:1}
  ]) await a.send(endpoint,{...mug,...patch},'POST',400);
  const draft=await a.send(endpoint,mug,'POST',201);
  assert.equal(draft.quotePriceIncludesPrint,undefined);
  const url=endpoint+'/'+draft.id;
  const zoned=await a.send(url+'/pieces',{name:'Развёртка',widthMm:205,heightMm:96},'POST',201);
  const upload=new FormData();upload.set('file',new Blob([new Uint8Array(mugGlb())]),'mug.glb');
  const response=await a.get('/api/uploads/glb',{method:'POST',headers:admin,body:upload});assert.equal(response.status,200);
  const {url:glbUrl}=await response.json();
  const glbBindings=[{mesh:'mug_print',role:'print',pieceId:zoned.pieces[0].id},{mesh:'mug_handle',role:'static'},{mesh:'mug_body',role:'fabric'}];
  await a.send(url,{glbUrl,glbBindings,garmentRates:[510,450,400,350]},'PUT');
  const old=await a.send(url+'/publish',{});assert.equal(old.version,1);
  assert.equal(quotePriceIncludesPrint(old),false);
  await a.send(url,{quotePriceIncludesPrint:'true'},'PUT',400);
  const on=await a.send(url,{quotePriceIncludesPrint:true},'PUT');
  assert.equal(on.quotePriceIncludesPrint,true);assert.equal(on.dirty,true);
  const publicBefore=await (await a.get('/api/products/'+draft.id)).json() as Product;
  assert.equal(quotePriceIncludesPrint(publicBefore),false);
  const published=await a.send(url+'/publish',{});assert.equal(published.version,2);assert.equal(quotePriceIncludesPrint(published),true);
  assert.equal(quotePriceIncludesPrint(a.db.getProductVersion(draft.id,1)!),false);
  const publicAfter=await (await a.get('/api/products/'+draft.id)).json() as Product;
  assert.equal(quotePriceIncludesPrint(publicAfter),true);
  const design={productId:draft.id,productVersion:2,quantity:3,color:'#ffffff',layers:[
    {id:'print',pieceId:zoned.pieces[0].id,type:'text',text:'CML',cx:80,cy:40,width:35,height:20}]};
  const empty=await a.send<any>('/api/projects',{...design,layers:[]},'POST',201);
  assert.equal(empty.price.total,1530);assert.equal(empty.price.includesPrint,true);
  assert.equal(empty.dtfGroups.length,0);assert.ok(empty.problems.length);
  const customer={name:'Тест',phone:'+7 900 123-45-67'};
  await a.send('/api/projects/'+empty.project.id+'/order',customer,'POST',422);
  const saved=await a.send<any>('/api/projects',design,'POST',201);
  assert.equal(saved.price.total,1530);assert.equal(saved.price.printTotal,0);assert.equal(saved.price.includesPrint,true);
  assert.equal(saved.dtfGroups.length,1);
  const order=await a.send<any>('/api/projects/'+saved.project.id+'/order',customer,'POST',201);
  assert.equal(order.price.total,1530);assert.equal(order.price.includesPrint,true);
  assert.equal(a.db.getOrderSnapshot(order.orderId)!.price.price?.includesPrint,true);

  // A PATCH-like flow keeps the choice unless explicitly reset or the mode changes.
  const retained=await a.send(url,{name:published.name},'PUT');assert.equal(retained.quotePriceIncludesPrint,true);assert.equal(retained.dirty,false);
  await a.send(url,{productMode:'apparel',quotePriceIncludesPrint:true},'PUT',400);
  await a.send(url,{printPricing:'dtf',quotePriceIncludesPrint:true},'PUT',400);
  assert.equal(a.db.getProduct(draft.id)?.quotePriceIncludesPrint,true);
  const incompatible=await a.send(url,{printPricing:'dtf'},'PUT');assert.equal(incompatible.quotePriceIncludesPrint,undefined);
  const restoredMode=await a.send(url,{printPricing:'quote'},'PUT');assert.equal(restoredMode.quotePriceIncludesPrint,undefined);
  assert.equal(a.db.getPublished(draft.id)?.quotePriceIncludesPrint,true);
  await a.send(url,{quotePriceIncludesPrint:true},'PUT');
  const explicitOff=await a.send(url,{quotePriceIncludesPrint:false},'PUT');assert.equal(explicitOff.quotePriceIncludesPrint,undefined);
  await a.send(url,{quotePriceIncludesPrint:true},'PUT');
  await a.send(url+'/publish',{});
  const archive=await a.get('/api/admin/transfer',{headers:admin});assert.equal(archive.status,200);
  const bytes=Buffer.from(await archive.arrayBuffer());
  const marker=8,start=marker+4,len=bytes.readUInt32LE(marker);
  const mutated=(mutate:(catalog:any)=>void)=>{
    const catalog=JSON.parse(bytes.toString('utf8',start,start+len));mutate(catalog);
    const json=Buffer.from(JSON.stringify(catalog)),header=Buffer.from(bytes.subarray(0,start));header.writeUInt32LE(json.length,marker);
    const body=Buffer.concat([header,json,bytes.subarray(start+len,-32)]);return Buffer.concat([body,createHash('sha256').update(body).digest()]);
  };
  const sendArchive=(data:Buffer)=>{
    const form=new FormData();form.set('file',new Blob([new Uint8Array(data)]),'included-print.cmlabs');form.set('action','import');form.set('publish','true');
    return b.get('/api/admin/transfer',{method:'POST',headers:admin,body:form});
  };
  assert.equal((await sendArchive(mutated(c=>c.products[0].working.quotePriceIncludesPrint='true'))).status,422);
  assert.equal((await sendArchive(mutated(c=>c.products[0].published.printPricing='dtf'))).status,422);
  assert.equal(b.db.listProducts().length,0);
  const imported=await sendArchive(bytes);assert.equal(imported.status,200,await imported.text());
  const copy=b.db.listProducts()[0];assert.equal(copy.quotePriceIncludesPrint,true);
  assert.equal(b.db.getPublished(copy.id)?.quotePriceIncludesPrint,true);
  const flat=await b.send(endpoint,{blank:true,name:'Плоское изделие',productMode:'flat',printPricing:'quote',quotePriceIncludesPrint:true},'POST',201);
  assert.equal(quotePriceIncludesPrint(flat),true);
  assert.equal(a.db.getOrderSnapshot(order.orderId)!.price.price?.total,1530);
});
