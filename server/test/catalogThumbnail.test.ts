import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import type { AddressInfo } from 'node:net';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {createApp} from '../app';
import {mugGlb,densePanelGlb} from './universalFixtures';
import {thumbnailGeometryAllowed} from '../lib/catalogThumbnailWorker';
import type {Product} from '../../shared/types';

const TOKEN='test-catalog-thumbnail-123';
const headers={'x-admin-token':TOKEN,'content-type':'application/json'};
const admin={'x-admin-token':TOKEN};
async function instance(t:import('node:test').TestContext) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-catalog-'));
  const serverContext=createApp({dataDir,adminToken:TOKEN});
  const server=serverContext.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();serverContext.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const get=(url:string,options:RequestInit={})=>fetch(base+url,options);
  const send=(url:string,body:unknown,method='POST')=>get(url,{method,headers,body:JSON.stringify(body)});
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
  async function draft() {
    const product=await json<Product>(await send('/api/admin/products',{name:'Кружка',blank:true,productMode:'volume',
      sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'}),201);
    const url='/api/admin/products/'+product.id;
    const zoned=await json<Product>(await send(url+'/pieces',{name:'Развёртка',widthMm:200,heightMm:85}),201);
    const glbUrl=await uploadGlb(mugGlb());
    return await json<Product>(await send(url,{glbUrl,glbBindings:[
      {mesh:'mug_print',role:'print',pieceId:zoned.pieces[0].id},{mesh:'mug_body',role:'fabric'},{mesh:'mug_handle',role:'static'}]},'PUT'));
  }
  return {...serverContext,base,get,send,json,uploadGlb,draft};
}
const thumb=(p:Product)=>'/api/products/'+p.id+'/thumbnail?v='+p.version;
async function expectPng(response:Response) {
  const raw=Buffer.from(await response.arrayBuffer());
  assert.equal(response.status,200,raw.toString('utf8',0,200));
  assert.equal(response.headers.get('content-type'),'image/png');
  assert.match(response.headers.get('cache-control')??'',/must-revalidate/);
  assert.deepEqual([...raw.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  const image=await loadImage(raw);
  assert.ok(image.width>8 && image.height>8 && Math.max(image.width,image.height)<=189);
  const canvas=createCanvas(image.width,image.height);
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  assert.ok(ctx.getImageData(0,0,image.width,image.height).data.some((value,i)=>i%4===3&&value));
  return raw;
}

test('Миниатюра каталога: только текущая публикация, PNG, LRU/ETag, цена за штуку без передачи глобального прайса',async t=>{
  const a=await instance(t);
  const draft=await a.draft();
  const url='/api/admin/products/'+draft.id;
  assert.equal((await a.get(thumb({...draft,version:1}))).status,404);
  assert.equal((await a.get(url+'/thumbnail')).status,401); // старый admin endpoint не открыт
  const p=await a.json<Product>(await a.send(url+'/publish',{}));
  assert.equal((await a.get('/api/products/'+p.id+'/thumbnail')).status,404);
  assert.equal((await a.get('/api/products/'+p.id+'/thumbnail?v=02')).status,404);
  assert.equal((await a.get('/api/products/'+p.id+'/thumbnail?v=2')).status,404);
  const pricing=a.db.getPricing();
  pricing.garments={...pricing.garments,[p.id]:[970,900,800,700,600,500,400]};
  a.db.setPricing(pricing);
  const list=await a.json<(Product&{catalogPriceRub:number|null})[]>(await a.get('/api/products'));
  assert.equal(list[0].catalogPriceRub,970);
  assert.equal(list[0].garmentRates,undefined);
  pricing.garments[p.id][0]=990;
  a.db.setPricing(pricing);
  const item=await a.json<Product&{catalogPriceRub:number|null}>(await a.get('/api/products/'+p.id));
  assert.equal(item.catalogPriceRub,990);
  assert.equal(item.garmentRates,undefined);
  assert.equal('catalogPriceRub' in a.db.getProductVersion(p.id,p.version)!,false);
  const first=await a.get(thumb(p));
  const tag=first.headers.get('etag')!;
  assert.ok(tag);
  const bytes=await expectPng(first);
  const modelPath=path.join(a.db.uploadsDir,path.basename(p.glbUrl!));
  const model=fs.readFileSync(modelPath);
  fs.rmSync(modelPath);
  // Повтор запрашивает уже готовую миниатюру, не перечитывает GLB.
  const second=await a.get(thumb(p));
  assert.deepEqual(await expectPng(second),bytes);
  assert.equal((await a.get(thumb(p),{headers:{'if-none-match':tag,'cache-control':'max-age=0'}})).status,304);
  fs.writeFileSync(modelPath,model);
  await a.json(await a.send(url,{name:'Кружка обновлена'},'PUT'));
  assert.deepEqual(await expectPng(await a.get(thumb(p))),bytes); // черновик не переключает версию
  const p2=await a.json<Product>(await a.send(url+'/publish',{}));
  assert.equal(p2.version,p.version+1);
  assert.equal((await a.get(thumb(p),{headers:{'if-none-match':tag}})).status,404);
  await expectPng(await a.get(thumb(p2)));
  await a.json(await a.send(url+'/unpublish',{}));
  assert.equal((await a.get(thumb(p2))).status,404);
});

test('Миниатюры: страница из 20 карточек, общий worker и отказ на повреждённую модель без блокировки очереди',async t=>{
  const a=await instance(t);
  const p=await a.draft();
  const base=await a.json<Product>(await a.send('/api/admin/products/'+p.id+'/publish',{}));
  const published=[base];
  for(let i=1;i<20;i++) {
    const copy={...base,id:randomUUID(),status:'draft' as const,version:0,name:'Модель '+i};
    a.db.insertProduct(copy);
    published.push(a.db.publishProduct(copy,new Date().toISOString()));
  }
  const invalidPath=path.join(a.db.uploadsDir,randomUUID()+'.glb');
  fs.writeFileSync(invalidPath,Buffer.alloc(24));
  const damaged={...base,id:randomUUID(),status:'draft' as const,version:0,glbUrl:'/uploads/'+path.basename(invalidPath)};
  a.db.insertProduct(damaged);
  const bad=a.db.publishProduct(damaged,new Date().toISOString());
  const start=Date.now();
  const requests=await Promise.all([a.get(thumb(bad)),...published.map(product=>a.get(thumb(product)))]);
  assert.equal(requests[0].status,404);
  for(const image of requests.slice(1))assert.equal(image.status,200,await (image.ok?Promise.resolve(''):image.text()));
  await expectPng(requests[1]);
  console.log('20 карточек каталога, один worker: '+(Date.now()-start)+' мс');
  // Отрицательный кэш не даёт повторять дорогое чтение повреждённого файла.
  fs.writeFileSync(invalidPath,mugGlb());
  assert.equal((await a.get(thumb(bad))).status,404);
  assert.equal((await a.get(thumb(published[19]))).status,200);
});

function oversizedAccessor(buffer:Buffer) {
  const old=buffer.readUInt32LE(12);
  const json=JSON.parse(buffer.toString('utf8',20,20+old).trimEnd());
  const a=json.meshes[0].primitives[0].attributes.POSITION;
  json.accessors[a].count=70_000_000;
  const bytes=Buffer.from(JSON.stringify(json));
  const chunk=Buffer.concat([bytes,Buffer.alloc((4-bytes.length%4)%4,0x20)]);
  const header=Buffer.from(buffer.subarray(0,20));
  const rest=buffer.subarray(20+old);
  header.writeUInt32LE(header.length+chunk.length+rest.length,8);
  header.writeUInt32LE(chunk.length,12);
  return Buffer.concat([header,chunk,rest]);
}
test('Миниатюра реальной модели CLO с ограничениями публичного worker',async t=>{
  const fixture=process.env.CLO_GLB ?? path.join(import.meta.dirname,'..','..','examples','test-tshirt-clo.glb');
  if(!fixture||!fs.existsSync(fixture)){t.skip('Тестовая модель CLO отсутствует');return;}
  const a=await instance(t);
  const draft=await a.draft();
  const glbUrl=await a.uploadGlb(fs.readFileSync(fixture));
  // Фикстура CLO реально содержит 14.9 МБ и более 100 тыс. треугольников.
  // Публикуем тестовый снимок напрямую: здесь проверяем рендер, а не сопоставление лекал.
  const clo={...draft,productMode:'apparel' as const,sizeMode:'apparel' as const,glbUrl,glbBindings:undefined};
  const p=a.db.publishProduct(clo,new Date().toISOString());
  const before=Date.now();
  await expectPng(await a.get(thumb(p)));
  console.log('Миниатюра CLO: '+(Date.now()-before)+' мс');
});

test('Миниатюра плотной модели одежды с 460 800 треугольниками',async t=>{
  const a=await instance(t);
  const bytes=densePanelGlb();
  assert.equal(thumbnailGeometryAllowed(bytes),true);
  const draft=await a.draft();
  const glbUrl=await a.uploadGlb(bytes);
  const dense={...draft,productMode:'apparel' as const,sizeMode:'apparel' as const,glbUrl,glbBindings:undefined};
  const p=a.db.publishProduct(dense,new Date().toISOString());
  const start=Date.now();
  const image=await expectPng(await a.get(thumb(p)));
  assert.ok(image.length<256*1024);
  console.log('Миниатюра сетки 460 800 треугольников: '+(Date.now()-start)+' мс');
});

test('Публичный рендер отбрасывает гигантские accessor до чтения геометрии',()=>{
  assert.equal(thumbnailGeometryAllowed(mugGlb()),true);
  assert.equal(thumbnailGeometryAllowed(oversizedAccessor(mugGlb())),false);
  const fixture=process.env.CLO_GLB ?? path.join(import.meta.dirname,'..','..','examples','test-tshirt-clo.glb');
  if(fixture&&fs.existsSync(fixture))
    assert.equal(thumbnailGeometryAllowed(fs.readFileSync(fixture)),true);
});
