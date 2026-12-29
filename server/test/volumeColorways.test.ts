import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {fixedOptionColor,optionMenuColor,stockColors,optionVisual,sewing,garmentPrice,optionLabel,selectedColorway,optionProblem,optionVisualProblems,colorwayCustomProblem} from '../../shared/productOptions';
import type {Product,ProductOption,ProductOptionVisual,Project} from '../../shared/types';
import {mugGlb} from './universalFixtures';

const token='volume-colorways-test-123';
const admin={'x-admin-token':token};
const base={properties:[],colors:[{name:'Белый',hex:'#ffffff',dark:false}],rates:[510,450,400,350]};
const colorways=[
  {id:'blue',name:' Голубая ',visual:{fixedColor:'#ffffff',meshColors:[{meshKey:'mug_handle',color:'#33AAFF'}],menuColorMeshKey:'mug_handle'}},
  {id:'blue-inner',name:'Голубая с красным внутри',visual:{fixedColor:'#FFFFFF',meshColors:[{meshKey:'mug_handle',color:'#33aaff'},{meshKey:'mug_inner',color:'#CC1234'}],menuColorMeshKey:'mug_handle'}}
];
const classic:ProductOption={...base,id:'classic',name:'Цветная',colorways,colorwaySettings:{locked:false,customTargets:{meshKeys:['mug_handle','mug_inner']}},sewingMinimum:10};
const locked:ProductOption={...base,id:'locked',name:'Белая',colorways:[{id:'one',name:'Обычная',visual:{fixedColor:'#ffffff'}}]};
const glitter:ProductOption={...base,id:'glitter',name:'Глиттер',colorways:[{id:'gold',name:'Золото',visual:{fixedColor:'#CCAA00',glitter:{meshKeys:['mug_print','mug_body'],color:'#CCAA00'},menuColorMeshKey:'mug_print'}}],colorwaySettings:{locked:false,customTargets:{glitter:true}}};
const heat:ProductOption={...base,id:'heat',name:'Хамелеон',colorways:[{id:'magic',name:'Чёрная',visual:{fixedColor:'#ffffff',heatReveal:{meshKeys:['mug_body','mug_print'],coldColor:'#1a1a1a',hotColor:'#ffffff'}}}],colorwaySettings:{locked:false,customTargets:{body:true}}};
const legacy:ProductOption={...base,id:'legacy',name:'Старая',visual:{fixedColor:'#aa0000'}};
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


test('Colorway helpers keep body, target swatch, identity and rate separate',()=>{
  const p={productMode:'volume',options:[classic,locked,heat,glitter,legacy],colors:base.colors,
    glbBindings:[{mesh:'mug_print',role:'print'},{mesh:'mug_body',role:'fabric'},{mesh:'mug_handle',role:'static'},{mesh:'mug_inner',role:'static'}]} as Product;
  assert.equal(selectedColorway(p,'classic')?.id,'blue');
  assert.equal(selectedColorway(p,'classic','missing'),undefined);
  assert.equal(optionMenuColor(p,'classic','blue-inner')?.name,colorways[1].name);
  assert.equal(optionMenuColor(p,'classic','blue')?.hex,optionMenuColor(p,'classic','blue-inner')?.hex);
  assert.equal(fixedOptionColor(p,'classic','blue-inner','#112233'),'#ffffff');
  assert.deepEqual(optionVisual(p,'classic','blue','#112233')?.meshColors,[{meshKey:'mug_handle',color:'#112233'},{meshKey:'mug_inner',color:'#112233'}]);
  assert.equal(optionVisual(p,'glitter','gold','#abcd12')?.glitter?.color,'#abcd12');
  assert.equal(fixedOptionColor(p,'glitter','gold','#abcd12'),'#abcd12');
  assert.equal(optionVisual(p,'heat','magic','#abcd12')?.heatReveal?.hotColor,'#abcd12');
  assert.ok(colorwayCustomProblem(p,'heat','magic','#1A1A1A'));
  assert.ok(colorwayCustomProblem(p,'locked','one','#abcdef'));
  assert.equal(optionLabel(p,'legacy'),'Старая');
  assert.ok(optionLabel(p,'classic','blue-inner')?.includes(colorways[1].name));
  const stock={optionId:'classic',colorwayId:'blue',color:'#ffffff',quantity:1};
  assert.ok(sewing(p,stock).stock);
  assert.equal(sewing(p,{...stock,colorwayCustomHex:'#112233'}).stock,undefined);
  assert.equal(sewing(p,{...stock,colorwayCustomHex:'#112233'}).minimum,10);
  assert.equal(garmentPrice(p,stock,26),450);
  assert.equal(stockColors(p,'classic','blue-inner')[0].name,colorways[1].name);
  assert.equal(optionProblem([classic,locked,glitter,heat,legacy]),undefined);
  assert.equal(optionVisualProblems(p).length,0);
});
test('Colorway API: strict identity, canonical custom color, independent lock, transfer and pinned snapshot',async t=>{
  const a=await instance(t), b=await instance(t);
  const draft=await a.send('/api/admin/products',{name:'Кружка',blank:true,productMode:'volume',sizeMode:'fixed',printPricing:'quote',printTechnique:'Сублимация'},'POST',201);
  const url='/api/admin/products/'+draft.id;
  const zoned=await a.send(url+'/pieces',{name:'Развёртка',widthMm:205,heightMm:96},'POST',201);
  const original=await a.upload(mugGlb()), unreachable=await a.upload(withoutSceneNode(mugGlb(),'mug_inner'));
  const pieceId=zoned.pieces[0].id;
  const bindings=[{mesh:'mug_print',role:'print',pieceId},{mesh:'mug_body',role:'fabric'},{mesh:'mug_handle',role:'static'},
    {mesh:'mug_rim',role:'static'},{mesh:'mug_inner',role:'static'},{mesh:'mug_bottom',role:'hidden'}];
  const options=[classic,locked,heat,glitter,legacy];
  const work=await a.send(url,{glbUrl:original,glbBindings:bindings,options},'PUT');
  assert.equal(work.options![0].colorways![0].name,'Голубая');
  assert.equal(work.options![0].colorways![0].visual.meshColors![0].color,'#33aaff');
  for(const invalid of [
    {...classic,visual:{fixedColor:'#ffffff'}},
    {...classic,colorways:[]},
    {...classic,colorways:[colorways[0],{...colorways[1],id:'blue'}]},
    {...classic,colorways:[colorways[0],{...colorways[1],name:'голубая'}]},
    {...classic,colorways:[{...colorways[0],visual:{}}]},
    {...classic,colorwaySettings:{locked:false,customTargets:{}}},
    {...classic,colorwaySettings:{locked:false,customTargets:{meshKeys:['mug_handle','mug_handle']}}},
    {...classic,colorwaySettings:{locked:false,customTargets:{glitter:true}}},
  ])await a.send(url,{options:[invalid]},'PUT',400);
  const hidden={...classic,colorwaySettings:{locked:false,customTargets:{meshKeys:['mug_bottom']}}};
  await a.send(url,{options:[hidden]},'PUT');await a.send(url+'/publish',{},'POST',422);
  await a.send(url,{glbUrl:unreachable,glbBindings:bindings,options},'PUT');await a.send(url+'/publish',{},'POST',422);
  await a.send(url,{glbUrl:original,glbBindings:bindings,options},'PUT');await a.send(url+'/publish',{});
  const body={productId:draft.id,optionId:'classic',quantity:26,color:'#000000',layers:[{id:'p',pieceId,type:'text',text:'CML',cx:80,cy:40,width:35,height:20}]};
  const save=(extra:any,status=201)=>a.send<{project:Project}>('/api/projects',{...body,...extra},'POST',status,false);
  const first=(await save({})).project;
  assert.equal(first.colorwayId,'blue');assert.equal(first.color,'#ffffff');
  const second=(await save({colorwayId:'blue-inner',colorwayCustomHex:'#ABCD12'})).project;
  assert.equal(second.colorwayId,'blue-inner');assert.equal(second.color,'#ffffff');assert.equal(second.colorwayCustomHex,'#abcd12');
  for(const extra of [{colorwayId:'missing'},{colorwayId:'one'},{colorwayId:null},{colorwayCustomHex:123},
    {optionId:'locked',colorwayCustomHex:'#abcd12'},{optionId:'heat',colorwayCustomHex:'#1A1A1A'},{optionId:'legacy',colorwayId:'blue'},
    {supplierColor:{hex:'#ffffff'}}])await save(extra,400);
  const golden=(await save({optionId:'glitter',colorwayId:'gold',colorwayCustomHex:'#abcd12'})).project;
  assert.equal(golden.color,'#abcd12');
  const update=(extra:any)=>a.send<{project:Project}>('/api/projects/'+second.id,{...body,...extra},'PUT',200,false);
  assert.equal((await update({})).project.colorwayCustomHex,'#abcd12');
  assert.equal((await update({colorwayCustomHex:null})).project.colorwayCustomHex,undefined);
  assert.equal((await update({optionId:'locked'})).project.colorwayId,'one');
  const next=structuredClone(work.options!);next[0].colorways![1].visual.meshColors![1].color='#12ffaa';
  await a.send(url,{options:next},'PUT');await a.send(url+'/publish',{});
  const restored=await (await a.get('/api/projects/'+first.id)).json();
  assert.equal(restored.project.colorwayId,'blue');
  assert.equal(restored.product.options[0].colorways[1].visual.meshColors[1].color,'#cc1234');
  const archive=await a.get('/api/admin/transfer',{headers:admin});assert.equal(archive.status,200);
  const bytes=Buffer.from(await archive.arrayBuffer()),start=12,len=bytes.readUInt32LE(8);
  const mutate=(edit:(catalog:any)=>void)=>{
    const catalog=JSON.parse(bytes.toString('utf8',start,start+len));edit(catalog);
    const raw=Buffer.from(JSON.stringify(catalog)),header=Buffer.from(bytes.subarray(0,start));header.writeUInt32LE(raw.length,8);
    const data=Buffer.concat([header,raw,bytes.subarray(start+len,-32)]);return Buffer.concat([data,createHash('sha256').update(data).digest()]);
  };
  const transfer=(data:Buffer)=>{
    const form=new FormData();form.set('file',new Blob([new Uint8Array(data)]),'colorways.cmlabs');form.set('action','import');form.set('publish','true');
    return b.get('/api/admin/transfer',{method:'POST',headers:admin,body:form});
  };
  assert.equal((await transfer(mutate(c=>c.products[0].working.options[0].colorways[1].id='blue'))).status,422);
  assert.equal((await transfer(mutate(c=>c.products[0].published.options[0].colorwaySettings.customTargets.meshKeys=['mug_bottom']))).status,422);
  assert.equal(b.db.listProducts().length,0);
  const imported=await transfer(bytes);assert.equal(imported.status,200,await imported.text());
  const copy=b.db.listProducts()[0];
  assert.deepEqual(copy.options?.[0].colorways,next[0].colorways);
  assert.deepEqual(b.db.getPublished(copy.id)?.options?.[0].colorwaySettings,next[0].colorwaySettings);
});
