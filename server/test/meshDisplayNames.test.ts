import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createHash} from 'node:crypto';
import {createApp} from '../app';
import {sanitizeBindings} from '../lib/sanitize';
import {meshDisplayName, MAX_MESH_LABEL_LENGTH, normalizedMeshLabel} from '../../shared/meshDisplayName';
import type {Product, GlbBinding} from '../../shared/types';
import {mugGlb} from './universalFixtures';

test('GLB captions: Russian defaults, custom labels, duplicate keys and unknown meshes',()=>{
  const defaults={print_wrap:'Печатная область',exterior_body:'Корпус',interior_rim:'Внутренняя часть и край',handle:'Ручка',handle_roots:'Крепления ручки',mug_inner:'Внутренняя часть',mug_bottom:'Дно'};
  for(const [key,label] of Object.entries(defaults))assert.equal(meshDisplayName({},key),label);
  assert.equal(meshDisplayName({},'handle#2'),'Ручка #2');
  assert.equal(meshDisplayName({},'part_from_CLO'),'part_from_CLO');
  assert.equal(meshDisplayName({},'__proto__'),'__proto__');
  const bindings=sanitizeBindings([{mesh:'handle',role:'static',label:'  Цветная ручка  '},
    {mesh:'handle#2',role:'fabric',label:'\u0000'}, {mesh:'exterior_body',role:'fabric',label:15},
    {mesh:'custom',role:'static',label:'x'.repeat(100)}],[]);
  assert.equal(bindings[0].mesh,'handle');
  assert.equal(bindings[0].role,'static');
  assert.equal(meshDisplayName({glbBindings:bindings},'handle'),'Цветная ручка');
  assert.equal(bindings[1].label,undefined);
  assert.equal(bindings[2].label,undefined);
  assert.equal(bindings[3].label?.length,MAX_MESH_LABEL_LENGTH);
  assert.equal(normalizedMeshLabel(' a\u0000b '),'a b');
});

const adminToken='test-mesh-captions-123';
const admin={'x-admin-token':adminToken};
async function instance(t:import('node:test').TestContext){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-mesh-captions-'));
  const ctx=createApp({dataDir,adminToken});
  const server=ctx.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const fetchApi=(url:string,options:RequestInit={})=>fetch(base+url,options);
  async function send<T=Product>(url:string,body:unknown,method='POST',status=200){
    const response=await fetchApi(url,{method,headers:{...admin,'content-type':'application/json'},body:JSON.stringify(body)});
    const payload=await response.json();assert.equal(response.status,status,JSON.stringify(payload));return payload as T;
  }
  return {...ctx,send,fetchApi};
}

test('GLB captions survive draft, publication, version snapshots, role change and transfer',async t=>{
  const a=await instance(t),b=await instance(t);
  const draft=await a.send('/api/admin/products',{name:'Кружка',blank:true,productMode:'volume',sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'},'POST',201);
  const url='/api/admin/products/'+draft.id;
  const zoned=await a.send(url+'/pieces',{name:'Развёртка',widthMm:200,heightMm:85},'POST',201);
  const uploaded=new FormData();uploaded.set('file',new Blob([new Uint8Array(mugGlb())]),'mug.glb');
  const response=await a.fetchApi('/api/uploads/glb',{method:'POST',headers:admin,body:uploaded});assert.equal(response.status,200);
  const {url:glbUrl}=await response.json();
  const bindings:GlbBinding[]=[{mesh:'mug_print',role:'print',pieceId:zoned.pieces[0].id,label:'Зона сублимации'},
    {mesh:'mug_handle',role:'static',label:'  Цветная ручка  '},{mesh:'mug_body',role:'fabric'},{mesh:'mug_inner',role:'static'},
    {mesh:'mug_rim',role:'static'},{mesh:'mug_bottom',role:'static'}];
  const dbDraft=await a.send(url,{glbUrl,glbBindings:bindings},'PUT');
  assert.equal(dbDraft.glbBindings?.[1].label,'Цветная ручка');
  assert.equal(dbDraft.glbBindings?.[1].mesh,'mug_handle');
  const first=await a.send(url+'/publish',{});
  assert.equal(meshDisplayName(first,'mug_handle'),'Цветная ручка');
  assert.equal(first.glbBindings?.[0].pieceId,zoned.pieces[0].id);
  const revised=structuredClone(first.glbBindings!);revised[1].role='fabric';revised[1].label='Другая ручка';
  await a.send(url,{glbBindings:revised},'PUT');
  assert.equal(meshDisplayName(a.db.getPublished(draft.id)!,'mug_handle'),'Цветная ручка');
  const next=await a.send(url+'/publish',{});
  assert.equal(next.version,first.version+1);assert.equal(meshDisplayName(next,'mug_handle'),'Другая ручка');
  assert.equal(next.glbBindings?.[1].role,'fabric');
  const archive=await a.fetchApi('/api/admin/transfer',{headers:admin});assert.equal(archive.status,200);
  const bytes=Buffer.from(await archive.arrayBuffer());
  // Rebuild an invalid .cmlabs archive with a valid checksum: imported
  // metadata must reject noncanonical label values even if the bytes match.
  const magicBytes=8, length=bytes.readUInt32LE(magicBytes),jsonStart=magicBytes+4;
  const catalog=JSON.parse(bytes.toString('utf8',jsonStart,jsonStart+length));
  catalog.products[0].working.glbBindings[1].label={unexpected:true};
  const json=Buffer.from(JSON.stringify(catalog));const header=Buffer.from(bytes.subarray(0,jsonStart));header.writeUInt32LE(json.length,magicBytes);
  const invalidBody=Buffer.concat([header,json,bytes.subarray(jsonStart+length,-32)]);
  const invalid=Buffer.concat([invalidBody,createHash('sha256').update(invalidBody).digest()]);
  const sendArchive=async (data:Buffer)=>{
    const form=new FormData();form.set('file',new Blob([new Uint8Array(data)]),'test.cmlabs');form.set('action','import');form.set('publish','true');
    return b.fetchApi('/api/admin/transfer',{method:'POST',headers:admin,body:form});
  };
  assert.equal((await sendArchive(invalid)).status,422);
  assert.equal(b.db.listProducts().length,0);
  const imported=await sendArchive(bytes);assert.equal(imported.status,200,await imported.text());
  const copy=b.db.listProducts()[0];assert.deepEqual(copy.glbBindings,next.glbBindings);
  assert.deepEqual(b.db.getPublished(copy.id)?.glbBindings,next.glbBindings);
});
