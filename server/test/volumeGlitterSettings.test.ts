import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {fixedOptionColor,optionMenuColor,stockColors,validOptionVisual} from '../../shared/productOptions';
import type {Product,ProductOption,ProductOptionVisual,Project} from '../../shared/types';
import {mugGlb} from './universalFixtures';

const token='volume-glitter-settings-test-123';
const admin={'x-admin-token':token};
const base={properties:[],colors:[{name:'Белый',hex:'#ffffff',dark:false}],rates:[510,450,400,350]};
const body:ProductOption={...base,id:'body',name:'Золотая',visual:{fixedColor:'#BC9340',meshColors:[{meshKey:'mug_rim',color:'#ffffff'}],
  glitter:{meshKeys:['mug_body','mug_print','mug_rim'],color:'#BC9340'},menuColorMeshKey:'mug_print'}};
const accent:ProductOption={...base,id:'accent',name:'Хамелеон с блёстками',visual:{
  fixedColor:'#ffffff',meshColors:[{meshKey:'mug_handle',color:'#120054'}],
  glitter:{meshKeys:['mug_handle','mug_inner'],color:'#27B4AA'},menuColorMeshKey:'mug_handle',
  heatReveal:{meshKeys:['mug_print','mug_body'],coldColor:'#1a1a1a',hotColor:'#ffffff'}
}};
const flexible:ProductOption={...base,id:'flex',name:'Ручка с блёстками',visual:{
  glitter:{meshKeys:['mug_handle'],color:'#9F6A34'},menuColorMeshKey:'mug_handle'
}};

async function instance(t:import('node:test').TestContext){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-volume-glitter-'));
  const ctx=createApp({dataDir,adminToken:token});
  const server=ctx.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const root='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const get=(url:string,options:RequestInit={})=>fetch(root+url,options);
  async function send<T=Product>(url:string,body:unknown,method='POST',status=200,isAdmin=true){
    const response=await get(url,{method,headers:{...(isAdmin?admin:{}),'content-type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result as T;
  }
  async function upload(bytes:Buffer){
    const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)]),'mug.glb');
    const r=await get('/api/uploads/glb',{method:'POST',headers:admin,body:form});assert.equal(r.status,200,await r.clone().text());
    return (await r.json()).url as string;
  }
  return {...ctx,get,send,upload};
}

function withoutSceneNode(bytes:Buffer,name:string){
  const len=bytes.readUInt32LE(12),start=20,json=JSON.parse(bytes.toString('utf8',start,start+len));
  const idx=json.nodes.findIndex((n:any)=>n.name===name);assert.ok(idx>=0);
  json.scenes[0].nodes=json.scenes[0].nodes.filter((n:number)=>n!==idx);
  const raw=Buffer.from(JSON.stringify(json)),chunk=Buffer.concat([raw,Buffer.alloc((4-raw.length%4)%4,0x20)]);
  const rest=bytes.subarray(start+len),header=Buffer.from(bytes.subarray(0,start));header.writeUInt32LE(header.length+chunk.length+rest.length,8);header.writeUInt32LE(chunk.length,12);
  return Buffer.concat([header,chunk,rest]);
}

const structurallyInvalid:unknown[]=[
  {glitter:null},
  {glitter:{meshKeys:[],color:'#ffffff'}},
  {glitter:{meshKeys:['mug_handle','mug_handle'],color:'#ffffff'}},
  {glitter:{meshKeys:[' mug_handle'],color:'#ffffff'}},
  {glitter:{meshKeys:['mug_handle'],color:'#zzzzzz'}},
  {glitter:{meshKeys:['mug_handle'],color:'#123456',extra:true}},
  {glitter:{meshKeys:Array.from({length:101},(_,i)=>'part'+i),color:'#ffffff'}},
  {glitter:{meshKeys:['mug_handle'],color:'#ffffff'},menuColorMeshKey:'mug_inner'},
  {fixedColor:'#ffffff',glitter:{meshKeys:['mug_print'],color:'#ffffff'},
    heatReveal:{meshKeys:['mug_print'],coldColor:'#222222',hotColor:'#ffffff'}}
];

test('Volume glitter schema: independent named mesh finish, overlap priority and display-only swatch',()=>{
  for(const visual of structurallyInvalid)assert.equal(validOptionVisual(visual),false);
  for(const option of [body,accent,flexible])assert.equal(validOptionVisual(option.visual),true);
  const p={productMode:'volume',options:[body,accent,flexible],colors:base.colors} as Product;
  assert.deepEqual(optionMenuColor(p,'body'),{hex:'#bc9340',name:'Золотая'});
  assert.deepEqual(optionMenuColor(p,'accent'),{hex:'#27b4aa',name:accent.name});
  assert.equal(fixedOptionColor(p,'accent'),'#ffffff');
  assert.deepEqual(stockColors(p,'accent'),base.colors);
  assert.deepEqual(optionMenuColor(p,'flex'),{hex:'#9f6a34',name:flexible.name});
  assert.equal(fixedOptionColor(p,'flex'),undefined);
  assert.equal(optionMenuColor({...p,productMode:'flat'},'body'),undefined);
  const cold=structuredClone(p);delete cold.options![1].visual!.menuColorMeshKey;
  assert.equal(optionMenuColor(cold,'accent')?.hex,'#1a1a1a');
});

test('Volume glitter API: reject malformed, invisible, mismatched print and unreachable targets; version and transfer preserve settings',async t=>{
  const a=await instance(t), b=await instance(t);
  const draft=await a.send('/api/admin/products',{name:'Кружка с блёстками',blank:true,productMode:'volume',sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'},'POST',201);
  const url='/api/admin/products/'+draft.id;
  const zoned=await a.send(url+'/pieces',{name:'Развёртка',widthMm:205,heightMm:96},'POST',201);
  const original=await a.upload(mugGlb()),unreachable=await a.upload(withoutSceneNode(mugGlb(),'mug_inner'));
  const pieceId=zoned.pieces[0].id;
  const bindings=[{mesh:'mug_print',role:'print',pieceId},{mesh:'mug_body',role:'fabric'},{mesh:'mug_handle',role:'static'},
    {mesh:'mug_rim',role:'static'},{mesh:'mug_inner',role:'static'},{mesh:'mug_bottom',role:'hidden'}];
  await a.send(url,{glbUrl:original,glbBindings:bindings,options:[body,accent,flexible]},'PUT');
  for(const visual of structurallyInvalid)
    await a.send(url,{options:[{...body,visual}]},'PUT',400);
  const invalidPublished:ProductOptionVisual[]=[
    {glitter:{meshKeys:['unknown'],color:'#ffffff'}},
    {glitter:{meshKeys:['mug_bottom'],color:'#ffffff'}},
    {glitter:{meshKeys:['mug_print'],color:'#ffffff'}},
    {fixedColor:'#000000',glitter:{meshKeys:['mug_print'],color:'#ffffff'}}
  ];
  for(const visual of invalidPublished){
    await a.send(url,{options:[{...body,visual}]},'PUT');
    await a.send(url+'/publish',{},'POST',422);
  }
  await a.send(url,{glbUrl:unreachable,glbBindings:bindings,options:[accent]},'PUT');
  await a.send(url+'/publish',{},'POST',422);
  const working=await a.send(url,{glbUrl:original,glbBindings:bindings,options:[body,accent,flexible]},'PUT');
  assert.equal(working.options?.[0].visual?.glitter?.color,'#bc9340');
  assert.equal(working.options?.[1].visual?.glitter?.color,'#27b4aa');
  assert.equal(working.options?.[1].visual?.meshColors?.[0].color,'#120054');
  const published=await a.send(url+'/publish',{});
  assert.equal(published.version,1);assert.deepEqual(published.options?.map(o=>o.visual),working.options?.map(o=>o.visual));
  const saved=await a.send<{project:Project}>('/api/projects',{
    productId:draft.id,optionId:'body',quantity:1,color:'#ffffff',layers:[{id:'p',pieceId,type:'text',text:'CML',cx:80,cy:40,width:35,height:20}]
  },'POST',201,false);
  assert.equal(saved.project.color,'#bc9340');
  const next=structuredClone(working.options!);
  next[0].visual!.fixedColor='#b51777';next[0].visual!.glitter!.color='#b51777';
  await a.send(url,{options:next},'PUT');await a.send(url+'/publish',{});
  assert.equal(a.db.getProductVersion(draft.id,1)?.options?.[0].visual?.glitter?.color,'#bc9340');
  assert.equal(a.db.getPublished(draft.id)?.options?.[0].visual?.glitter?.color,'#b51777');
  const restored=await (await a.get('/api/projects/'+saved.project.id)).json();
  assert.equal(restored.product.options[0].visual.glitter.color,'#bc9340');
  const archive=await a.get('/api/admin/transfer',{headers:admin});assert.equal(archive.status,200);
  const bytes=Buffer.from(await archive.arrayBuffer()),start=12,len=bytes.readUInt32LE(8);
  const mutate=(edit:(catalog:any)=>void)=>{
    const catalog=JSON.parse(bytes.toString('utf8',start,start+len));edit(catalog);
    const raw=Buffer.from(JSON.stringify(catalog)),header=Buffer.from(bytes.subarray(0,start));header.writeUInt32LE(raw.length,8);
    const data=Buffer.concat([header,raw,bytes.subarray(start+len,-32)]);return Buffer.concat([data,createHash('sha256').update(data).digest()]);
  };
  const transfer=(data:Buffer)=>{
    const form=new FormData();form.set('file',new Blob([new Uint8Array(data)]),'glitter.cmlabs');form.set('action','import');form.set('publish','true');
    return b.get('/api/admin/transfer',{method:'POST',headers:admin,body:form});
  };
  assert.equal((await transfer(mutate(c=>c.products[0].working.options[0].visual.glitter.meshKeys=[]))).status,422);
  assert.equal((await transfer(mutate(c=>c.products[0].published.options[0].visual.glitter.color='#f5fbff'))).status,422);
  assert.equal(b.db.listProducts().length,0);
  const imported=await transfer(bytes);assert.equal(imported.status,200,await imported.text());
  const copy=b.db.listProducts()[0];assert.deepEqual(copy.options?.map(o=>o.visual),next.map(o=>o.visual));
  assert.deepEqual(b.db.getPublished(copy.id)?.options?.map(o=>o.visual),next.map(o=>o.visual));
});
