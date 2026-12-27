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
import {defaultScreenSettings, screenEffectChoices, screenEffectChoice, SCREEN_NAME} from '../../shared/screenSettings';
import {screenTariff} from '../../shared/screenPricing';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {Layer, MultiOrderDraftResponse, PriceResponse, Product, Project} from '../../shared/types';

const adminToken='screen-test-admin-token';
const settingsPath='/api/admin/screen-printing';
const customer={name:'Тест',phone:'+7 900 123-45-67'};
async function instance(t:import('node:test').TestContext) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-screen-'));
  const ctx=createApp({dataDir,adminToken});
  const server=ctx.app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const req=(url:string,options:RequestInit={})=>fetch(base+url,options);
  const send=(url:string,body:unknown,method='POST',admin=false)=>req(url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
  async function json<T=any>(r:Response,status=200):Promise<T>{const value=await r.json();assert.equal(r.status,status,JSON.stringify(value));return value;}
  const setting=(patch:Partial<ReturnType<typeof defaultScreenSettings>>={})=>({ ...defaultScreenSettings(),enabled:true,
    book:[{name:'TEST Red',hex:'#ff0000'},{name:'TEST Green',hex:'#00ff00'},{name:'TEST White',hex:'#ffffff'}],...patch});
  function product(opts:{width?:number,hoodie?:boolean,enabled?:boolean,quote?:boolean,apparel?:boolean}={}) {
    const width=opts.width??200,piece=randomUUID(),t=new Date().toISOString();
    const p:Product={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t,updatedAt:t,
      productMode:opts.apparel?'apparel':'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:opts.quote?'quote':'dtf',printTechnique:opts.quote?SCREEN_NAME:undefined,
      printMarginMm:5,screenPrinting:opts.enabled===false?undefined:{enabled:true,hoodie:opts.hoodie??false},
      pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width,height:300,contour:[[0,0],[width,0],[width,300],[0,300]]}],
      sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:ctx.db.getPricing().fabrics[0].name,
      techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
    ctx.db.insertProduct(p);return ctx.db.publishProduct(p,t);
  }
  async function upload(color:string) {
    const canvas=createCanvas(32,32),c=canvas.getContext('2d');c.fillStyle=color;c.fillRect(0,0,32,32);
    const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'fixture.png');
    return (await json<{file:string}>(await req('/api/uploads',{method:'POST',body:form}))).file;
  }
  const design=(p:Product,file:string,q=51,technique=SCREEN_NAME)=>({productId:p.id,productVersion:p.version,size:FIXED_SIZE,quantity:q,
    color:'#ffffff',technique,layers:[{id:randomUUID(),type:'image' as const,file,pieceId:p.pieces[0].id,cx:70,cy:100,width:50,height:50,rotation:0,visible:true,
      palette:['#00ff00'],srcWidthPx:99999,srcHeightPx:99999}]});
  return {...ctx,req,send,json,setting,product,upload,design,save:async(patch:Partial<ReturnType<typeof defaultScreenSettings>>={})=>
    json(await send(settingsPath,{settings:setting(patch)},'PUT',true))};
}

test('Шелкография: настройки защищены, ДТФ не изменён, анализ источника и исторический выбор',async t=>{
  const a=await instance(t),p=a.product(),file=await a.upload('#ff0000');
  assert.equal((await a.req(settingsPath)).status,401);
  const defaults=await a.json(await a.req('/api/screen-printing'));
  assert.equal(defaults.enabled,true);assert.equal('book' in defaults,false);
  const dtfDesign=a.design(p,file,51,DTF_NAME);
  const old=await a.json<PriceResponse>(await a.send('/api/price',dtfDesign));
  assert.ok(old.price?.printTotal);assert.equal(old.screenGroups,undefined);
  const manual=await a.json<PriceResponse>(await a.send('/api/price',a.design(p,file)));
  assert.equal(manual.price,null);assert.equal(manual.screenGroups?.[0].hasVisibleArtwork,true);
  // Old global false is no longer an additional requirement for an opted-in item.
  await a.save({enabled:false});
  const pub=await a.json(await a.req('/api/screen-printing'));
  assert.equal(pub.enabled,true);assert.equal(pub.maxForms,6);assert.equal(pub.minQty,50);assert.equal('book' in pub,false);
  const invalid=a.setting({maxForms:0});
  assert.equal((await a.send(settingsPath,{settings:invalid},'PUT',true)).status,422);
  const restoredSettings=await a.json(await a.req(settingsPath,{headers:{'x-admin-token':adminToken}}));
  assert.equal(restoredSettings.settings.maxForms,6);
  assert.equal((await a.send('/api/price',a.design(a.product({enabled:false}),file))).status,400);
  const screen=await a.json<PriceResponse>(await a.send('/api/price',a.design(p,file)));
  assert.equal(screen.price?.printTotal,4677,JSON.stringify(screen));
  assert.equal(screen.screenGroups?.[0].analysis?.inks[0].name,'TEST Red');
  assert.equal(screen.screenGroups?.[0].analysis?.inks[0].sourceHex,'#ff0000');
  assert.equal(screen.screenGroups?.[0].hasVisibleArtwork,true);
  const dark=await a.json<PriceResponse>(await a.send('/api/price',{...a.design(p,file),color:'#000000'}));
  assert.equal(dark.price?.printTotal,7467,JSON.stringify(dark));
  assert.equal(dark.screenGroups?.[0].analysis?.inks.some(i=>i.role==='underbase'),true);
  const recommend=await a.json(await a.send('/api/screen-printing/recommendation',a.design(p,file,51,DTF_NAME)));
  assert.equal(recommend.eligible,true);assert.equal(recommend.savingsRub,old.price!.printTotal!-4677);
  const below=await a.json(await a.send('/api/screen-printing/recommendation',a.design(p,file,50,DTF_NAME)));
  assert.equal(below.eligible,false);
  const created=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',a.design(p,file)),201);
  assert.equal(created.project.technique,SCREEN_NAME);assert.ok(created.project.screenPrinting);
  const submitted=await a.json(await a.send(`/api/projects/${created.project.id}/order`,{...customer,safeMarginMm:5}),201);
  const frozen=a.db.getStoredOrderSnapshot(submitted.orderId);
  assert.ok(frozen&&'project' in frozen&&frozen.price.screenGroups?.[0].analysis?.inks[0].name==='TEST Red');
  // Reusing the same source, geometry and garment must not preserve old ink names
  // after the actual administrator changes the referenced Pantone book.
  const renamed=a.setting().book.map(ink=>ink.hex==='#ff0000'?{...ink,name:'TEST Red Revised'}:ink);
  await a.save({book:renamed});
  const refreshed=await a.json<PriceResponse>(await a.req(`/api/projects/${created.project.id}`));
  assert.equal(refreshed.price?.printTotal,4677);
  assert.equal(refreshed.screenGroups?.[0].analysis?.inks[0].name,'TEST Red Revised');
  assert.deepEqual(a.db.getStoredOrderSnapshot(submitted.orderId),frozen);
  await a.save({book:renamed,enabled:false});
  const stored=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${created.project.id}`));
  assert.equal(stored.project.technique,SCREEN_NAME);assert.equal(stored.price?.printTotal,4677);
  // If every ink technology is disabled there still cannot be a new screen order.
  await a.save({enabled:false,technologies:a.setting().technologies.map(tech=>({...tech,enabled:false}))});
  assert.equal((await a.json(await a.req('/api/screen-printing'))).enabled,false);
  assert.equal((await a.send('/api/price',a.design(p,file))).status,400);
  const unavailable=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${created.project.id}`));
  assert.equal(unavailable.project.technique,SCREEN_NAME);assert.equal(unavailable.price,null);assert.equal(unavailable.screenGroups?.[0].designKey,undefined);
  assert.deepEqual(a.db.getStoredOrderSnapshot(submitted.orderId),frozen);
  const back=await a.json<PriceResponse>(await a.send('/api/price',dtfDesign));
  assert.deepEqual(back,old);
});

test('Шелкография: одинаковая форма между изделиями и независимый расчёт ДТФ; раздельные источники с теми же байтами',async t=>{
  const a=await instance(t);await a.save();
  const p1=a.product({width:200}),p2=a.product({width:260}),file1=await a.upload('#ff0000'),file2=await a.upload('#ff0000');
  const first=randomUUID(),second=randomUUID(),dtf=randomUUID();
  const state2=a.design(p2,file2,25);state2.layers[0].cx=105;
  const d=await a.json<MultiOrderDraftResponse>(await a.send('/api/order-drafts',{items:[
    {id:first,project:a.design(p1,file1,30)},{id:second,project:state2},{id:dtf,project:a.design(p1,file1,2,DTF_NAME)},
  ]}),201);
  const [one,two,three]=d.items;
  assert.equal(one.price.screenGroups?.[0].sharedRunQty,55,JSON.stringify(one.price));
  assert.equal(two.price.screenGroups?.[0].sharedRunQty,55,JSON.stringify(two.price));
  assert.equal(one.price.screenGroups?.[0].designKey,two.price.screenGroups?.[0].designKey);
  assert.equal(one.price.price!.printTotal!+two.price.price!.printTotal!,4985);
  assert.equal(one.price.screenGroups![0].setupRub!+two.price.screenGroups![0].setupRub!,750);
  assert.equal(three.price.screenGroups,undefined);assert.ok(three.price.dtfGroups?.length);
  const order=await a.json(await a.send(`/api/order-drafts/${d.id}/order`,{...customer,revision:d.revision,safeMargins:{[first]:5,[second]:5,[dtf]:5}}),201);
  const snap=a.db.getStoredOrderSnapshot(order.orderId);
  assert.ok(snap&&'kind' in snap&&snap.items[0].price.screenGroups?.[0].sharedRunQty===55);
});

test('Шелкография: неподходящие раздельные краски не объединяются, пустой оттиск не принимается',async t=>{
  const a=await instance(t);await a.save({maxForms:1});
  const p=a.product(),red=await a.upload('#ff0000'),green=await a.upload('#00ff00');
  const art=a.design(p,red);
  art.layers.push({...art.layers[0],file:green,id:randomUUID(),cx:135});
  const separate=await a.json<PriceResponse>(await a.send('/api/price',art));
  assert.equal(separate.screenGroups?.length,2,JSON.stringify(separate));assert.ok(separate.price,JSON.stringify(separate));
  assert.ok(separate.screenGroups?.every(g=>g.analysis?.inks.length===1));
  const blank={...art,layers:[{...art.layers[0],type:'text',file:undefined,text:'',color:'#ff0000'}]};
  const saved=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',blank),201);
  assert.equal(saved.price,null);assert.equal(saved.screenGroups?.[0].hasVisibleArtwork,false,JSON.stringify(saved));
  assert.equal((await a.send(`/api/projects/${saved.project.id}/order`,{...customer,safeMarginMm:5})).status,422);
  // Manual quote without a real Pantone book still has verified artwork.
  await a.save({book:[]});
  const manual=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',a.design(p,red)),201);
  assert.equal(manual.price,null);assert.equal(manual.screenGroups?.[0].hasVisibleArtwork,true);
  assert.equal((await a.send(`/api/projects/${manual.project.id}/order`,{...customer,safeMarginMm:5})).status,201);
  // A legacy arbitrary quotation label must not activate the new engine.
  const quote=a.product({quote:true,enabled:false});
  const old=await a.json<PriceResponse>(await a.send('/api/price',a.design(quote,red)));
  assert.equal(old.screenGroups,undefined);assert.ok(old.dtfGroups?.length);
});

test('Шелкография: настройки изделия, несовместимые эффекты, контроль полного габарита перед заявкой',async t=>{
  const a=await instance(t);await a.save();
  const created=await a.json<Product>(await a.send('/api/admin/products',{name:'Шопер',blank:true,productMode:'flat',sizeMode:'fixed',screenPrinting:{enabled:true,hoodie:false}},'POST',true),201);
  assert.deepEqual(created.screenPrinting,{enabled:true,hoodie:false});
  const modified=await a.json<Product>(await a.send(`/api/admin/products/${created.id}`,{screenPrinting:{enabled:true,hoodie:true}},'PUT',true));
  assert.equal(modified.screenPrinting?.hoodie,true);
  assert.equal((await a.send('/api/admin/products',{name:'Кружка',blank:true,productMode:'volume',sizeMode:'fixed',screenPrinting:{enabled:true}},'POST',true)).status,400);
  const p=a.product(),file=await a.upload('#ff0000');
  const body=a.design(p,file);
  body.layers[0].width=390; // Clipping hides the oversized part, but the equipment limit is still fixed.
  const oversized=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',body),201);
  assert.equal(oversized.price,null);assert.ok(oversized.problems.some(s=>s.includes('оборудования')));
  assert.equal((await a.send(`/api/projects/${oversized.project.id}/order`,{...customer,safeMarginMm:5})).status,422);
  const selected={...a.design(p,file),screenPrinting:{pieces:{[p.pieces[0].id]:{technology:'plastisol',effects:['foil','puff']}}}};
  const valid=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',selected),201);
  assert.equal(valid.price,null); // effects need manager confirmation by default
  const effects=a.setting().effects.map(e=>e.id==='foil'?{...e,technologies:['plastisol' as const],incompatibleWith:['puff']}:e);
  await a.save({effects});
  const pub=await a.json(await a.req('/api/screen-printing'));
  assert.ok(pub.effects.find((e:any)=>e.id==='foil').incompatibleWith.includes('puff'));
  assert.equal((await a.send('/api/price',selected)).status,422);
  const historic=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${valid.project.id}`));
  assert.equal(historic.project.technique,SCREEN_NAME);assert.equal(historic.price,null);
  assert.deepEqual(historic.project.screenPrinting?.pieces?.[p.pieces[0].id]?.effects,['foil','puff']);
  const old=await a.json(await a.send(`/api/projects/${valid.project.id}`,selected,'PUT'));
  assert.equal(old.price,null); // unchanged historical conflict can be corrected explicitly
  const resolved={...selected,screenPrinting:{pieces:{[p.pieces[0].id]:{technology:'plastisol',effects:[]}}}};
  const resolvedPrice=await a.json<PriceResponse>(await a.send(`/api/projects/${valid.project.id}`,resolved,'PUT'));
  assert.equal(resolvedPrice.price?.printTotal,4677);
});

test('Шелкография: worker использует настоящий пользовательский шрифт и не принимает пропавший исходник',async t=>{
  const a=await instance(t);await a.save();
  const data=fs.readFileSync(new URL('../../fixtures/Lobster-Regular.otf',import.meta.url));
  const form=new FormData();form.set('name','TEST Font');form.set('regular',new Blob([new Uint8Array(data)],{type:'font/otf'}),'font.otf');
  const font=await a.json(await a.req('/api/admin/fonts',{method:'POST',headers:{'x-admin-token':adminToken},body:form}),201);
  const p=a.product(),file=await a.upload('#ff0000');
  const image=a.design(p,file);
  const text={...image,layers:[{...image.layers[0],file:undefined,type:'text',text:'Merch',color:'#ff0000',width:100,height:40,
    typography:{font:font.id,weight:'normal',italic:false,align:'center',lineHeight:1.2,letterSpacing:0}}]};
  const saved=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',text),201);
  assert.equal(saved.screenGroups?.[0].hasVisibleArtwork,true,JSON.stringify(saved));
  assert.equal(saved.screenGroups?.[0].analysis?.inks[0].sourceHex,'#ff0000');
  const repeated=await a.json<PriceResponse>(await a.req(`/api/projects/${saved.project.id}`));
  assert.equal(repeated.price?.printTotal,saved.price?.printTotal);
  fs.unlinkSync(path.join(a.db.dataDir,'fonts',font.id.slice(7),'regular.otf'));
  assert.equal((await a.send(`/api/projects/${saved.project.id}/order`,{...customer,safeMarginMm:5})).status,422);
  const stored=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',image),201);
  fs.unlinkSync(path.join(a.db.uploadsDir,file));
  const missing=await a.send(`/api/projects/${stored.project.id}/order`,{...customer,safeMarginMm:5});
  assert.ok([400,422].includes(missing.status));
});


test('Шелкография: чрезмерный размерный ряд отклоняется до сохранения проекта',async t=>{
  const a=await instance(t);await a.save();
  const fixture=a.product(),file=await a.upload('#ff0000');
  const sizes=Array.from({length:10},(_,i)=>({name:'S'+i,scale:1,widthCm:20,lengthCm:30}));
  const draft:Product={...fixture,id:randomUUID(),status:'draft',version:0,productMode:'apparel',sizeMode:'apparel',baseSize:sizes[0].name,sizes};
  a.db.insertProduct(draft);
  const p=a.db.publishProduct(draft,new Date().toISOString());
  const body=a.design(p,file,10);
  const valid={...body,size:sizes[0].name,sizeQuantities:Object.fromEntries(sizes.map(({name})=>[name,1]))};
  const overloaded={...valid,layers:Array.from({length:50},()=>({...body.layers[0],id:randomUUID()}))};
  const count=()=>Number((a.db.db.prepare('SELECT COUNT(*) AS n FROM projects').get() as {n:number}).n);
  assert.equal(count(),0);
  assert.equal((await a.send('/api/projects',overloaded)).status,422);
  assert.equal(count(),0,'отклонённый новый проект не создал запись');
  const saved=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',valid),201);
  assert.equal(count(),1);
  const before=a.db.getProject(saved.project.id);
  assert.equal((await a.send(`/api/projects/${saved.project.id}`,overloaded,'PUT')).status,422);
  assert.deepEqual(a.db.getProject(saved.project.id),before,'недопустимый расчёт не изменил сохранённый проект');
  const restored=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${saved.project.id}`));
  assert.equal(restored.project.layers.length,1);
});


test('Шелкография: выбор ткани через карточку изменяет тариф только после публикации, старые версии сохраняются',async t=>{
  const a=await instance(t);await a.save({enabled:false});
  const p=a.product({apparel:true,hoodie:true}),file=await a.upload('#ff0000');
  const design=a.design(p,file,50);
  const v1=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',design),201);
  // Old contradictory flag must never override the currently selected cotton fabric.
  assert.equal(v1.price?.printTotal,4600);
  const draft=await a.json<Product>(await a.send(`/api/admin/products/${p.id}`,{fabric:'Толстовка',screenPrinting:{enabled:true}},'PUT',true));
  assert.equal(draft.fabric,'Толстовка');assert.deepEqual(draft.screenPrinting,{enabled:true});assert.equal(draft.version,p.version);
  const before=await a.json<PriceResponse>(await a.send('/api/price',design));
  assert.equal(before.price?.printTotal,4600);
  // Fixture intentionally has no GLB; publish the same versioned snapshot as the admin action.
  const p2=a.db.publishProduct(draft,new Date().toISOString());
  const after=await a.json<PriceResponse>(await a.send('/api/price',a.design(p2,file,50)));
  assert.equal(after.price?.printTotal,6900);
  const pinned=await a.json<PriceResponse>(await a.req(`/api/projects/${v1.project.id}`));
  assert.equal(pinned.price?.printTotal,4600);
  assert.equal(a.db.getProductVersion(p.id,p.version)?.fabric,'Футболка, хлопок');
});

test('Шелкография: предварительная цена по числу красок при низком совпадении Pantone; рекомендация не обещает неподтверждённый цвет',async t=>{
  const a=await instance(t);await a.save({book:[{name:'Only one distant sample',hex:'#00ff00'}]});
  const p=a.product(),file=await a.upload('#ff0000');
  const direct=await a.json<PriceResponse>(await a.send('/api/price',a.design(p,file)));
  assert.equal(direct.price?.printTotal,4677,JSON.stringify(direct));
  assert.equal(direct.screenGroups?.[0].forms,1);
  assert.match(direct.screenGroups?.[0].analysis?.reason??'',/Стоимость предварительная/);
  const recommendation=await a.json(await a.send('/api/screen-printing/recommendation',a.design(p,file,51,DTF_NAME)));
  assert.equal(recommendation.eligible,false);
});

test('Индивидуальные нанесения: смешанный макет, цена без двойного учёта изделия, сохранение и снимок заявки',async t=>{
  const a=await instance(t);await a.save();
  const p=a.product({width:400}),file=await a.upload('#ff0000');
  const original=a.design(p,file,51,DTF_NAME);
  const first:Layer={...original.layers[0],application:{technique:'screen',technology:'plastisol'}};
  const second:Layer={...original.layers[0],id:randomUUID(),cx:300,application:{technique:'dtf'}};
  const body={...original,layers:[first,second]};
  const pureScreen=await a.json<PriceResponse>(await a.send('/api/price',{...body,layers:[first]}));
  const pureDtf=await a.json<PriceResponse>(await a.send('/api/price',{...body,layers:[second]}));
  // The legacy global DTF marker must not silently override an explicit screen choice.
  const mixed=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',body),201);
  assert.equal(mixed.project.technique,SCREEN_NAME);assert.ok(mixed.project.screenPrinting);
  assert.deepEqual(mixed.project.layers.map(l=>l.application),[first.application,second.application]);
  assert.ok(mixed.price&&pureScreen.price&&pureDtf.price,JSON.stringify(mixed));
  assert.equal(mixed.price.printTotal,pureScreen.price.printTotal!+pureDtf.price.printTotal!);
  assert.equal(mixed.price.garmentTotal,pureDtf.price.garmentTotal);
  assert.equal(mixed.price.total,mixed.price.printTotal!+mixed.price.garmentTotal!);
  assert.deepEqual(mixed.screenGroups?.flatMap(g=>g.layerIndices),[0]);
  assert.deepEqual(mixed.dtfGroups?.flatMap(g=>g.layerIndices),[1]);
  const loaded=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${mixed.project.id}`));
  assert.deepEqual(loaded.project.layers.map(l=>l.application),[first.application,second.application]);
  assert.equal(loaded.price?.total,mixed.price.total);
  const omitted=await a.json<{project:Project}&PriceResponse>(await a.send(`/api/projects/${mixed.project.id}`,{...body,layers:body.layers.map(({application:_,...layer})=>layer)},'PUT'));
  assert.deepEqual(omitted.project.layers.map(l=>l.application),[first.application,second.application],'старый клиент не удаляет индивидуальные настройки');
  const line=randomUUID();
  const copy=await a.json<MultiOrderDraftResponse>(await a.send('/api/order-drafts',{items:[{id:line,sourceProjectId:mixed.project.id,project:{productId:p.id,quantity:52}}]}),201);
  assert.deepEqual(copy.items[0].project.layers.map(l=>l.application),[first.application,second.application]);
  assert.ok(copy.items[0].price.dtfGroups?.length&&copy.items[0].price.screenGroups?.length);
  const reopened=await a.json<MultiOrderDraftResponse>(await a.req(`/api/order-drafts/${copy.id}`));
  assert.deepEqual(reopened.items[0].project.layers.map(l=>l.application),[first.application,second.application]);
  const order=await a.json(await a.send(`/api/order-drafts/${copy.id}/order`,{...customer,revision:copy.revision,safeMargins:{[line]:5}}),201);
  const snapshot=a.db.getStoredOrderSnapshot(order.orderId);
  assert.ok(snapshot&&'kind' in snapshot);
  assert.deepEqual(snapshot.items[0].project.layers.map(l=>l.application),[first.application,second.application]);
  assert.deepEqual(snapshot.items[0].price.dtfGroups?.flatMap(g=>g.layerIndices),[1]);
  const exportUrl=`/api/admin/orders/${order.orderId}/export`,headers={'x-admin-token':adminToken};
  const archive=await a.req(exportUrl,{headers});assert.equal(archive.status,200);
  const zip=await JSZip.loadAsync(await archive.arrayBuffer());
  assert.equal(zip.file(/\/prints\/.+\.png$/).length,2);
  const manifests=zip.file(/\/applications\.json$/);assert.equal(manifests.length,1);
  const applications=JSON.parse(await manifests[0].async('string')).groups;
  assert.deepEqual(applications.map((g:{technique:string})=>g.technique).sort(),['dtf','screen']);
  const pdf=await a.req(exportUrl+'?format=pdf',{headers});assert.equal(pdf.status,200);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  // Explicit DTF on every layer supersedes a stale legacy screen marker.
  const switched=await a.json<{project:Project}&PriceResponse>(await a.send(`/api/projects/${mixed.project.id}`,{...body,technique:SCREEN_NAME,layers:[{...first,application:{technique:'dtf'}},second]},'PUT'));
  assert.equal(switched.project.technique,DTF_NAME);assert.equal(switched.project.screenPrinting,undefined);assert.equal(switched.screenGroups,undefined);
});

test('Индивидуальные нанесения: строгая проверка данных, цвета тканей и несовместимой химии',async t=>{
  const a=await instance(t),p=a.product({width:400}),file=await a.upload('#ff0000');await a.save();
  const original=a.design(p,file,51,DTF_NAME);
  const first=original.layers[0];
  const app=(application:unknown,color='#ffffff')=>({...original,color,layers:[{...first,application}]});
  const bad=[null,[],true,{}, {technique:'screen'},{technique:'screen',technology:'magic'},
    {technique:'dtf',effects:['puff']},{technique:'screen',technology:'plastisol',effects:['puff','puff']},
    {technique:'screen',technology:'plastisol',effects:['unknown']},{technique:'screen',technology:'plastisol',price:1},
    {technique:'screen',technology:'plastisol',effects:null}];
  for(const application of bad) assert.equal((await a.send('/api/price',app(application))).status,400,JSON.stringify(application));
  const water={technique:'screen',technology:'water'} as const, discharge={technique:'screen',technology:'discharge'} as const,plastisol={technique:'screen',technology:'plastisol'} as const;
  assert.equal((await a.send('/api/price',app(water,'#000000'))).status,422);
  assert.equal((await a.send('/api/price',app(discharge,'#ffffff'))).status,422);
  assert.equal((await a.send('/api/price',app(water,'#888888'))).status,422);
  assert.equal((await a.send('/api/price',app(discharge,'#888888'))).status,422);
  assert.equal((await a.send('/api/price',app(water,'#dddddd'))).status,200);
  assert.equal((await a.send('/api/price',app(discharge,'#222222'))).status,200);
  const whiteWater=await a.json<PriceResponse>(await a.send('/api/price',app(water)));
  const blackDischarge=await a.json<PriceResponse>(await a.send('/api/price',app(discharge,'#000000')));
  assert.equal(whiteWater.screenGroups?.[0].technology,'water');assert.equal(blackDischarge.screenGroups?.[0].technology,'discharge');
  const combined={...original,layers:[{...first,application:water},{...first,id:randomUUID(),cx:300,application:plastisol}]};
  assert.equal((await a.send('/api/price',combined)).status,422);
  const darkCombined={...combined,color:'#000000',layers:[{...combined.layers[0],application:discharge},combined.layers[1]]};
  assert.equal((await a.send('/api/price',darkCombined)).status,422);
  const hidden={...combined,layers:[combined.layers[0],{...combined.layers[1],visible:false}]};
  const saved=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',hidden),201);
  assert.equal(saved.project.layers[1].application?.technique,'screen');
  assert.equal((await a.send(`/api/projects/${saved.project.id}`,combined,'PUT')).status,422);
  assert.deepEqual(a.db.getProject(saved.project.id)?.layers,saved.project.layers,'отклонённое изменение не повредило сохранённый макет');
  const unsupported=a.product({enabled:false});
  assert.equal((await a.send('/api/price',{...a.design(unsupported,file,51,DTF_NAME),layers:[{...first,pieceId:unsupported.pieces[0].id,application:plastisol}]})).status,400);
  await a.save({effects:a.setting().effects.map(e=>e.id==='foil'?{...e,incompatibleWith:['puff']}:e)});
  assert.equal((await a.send('/api/price',app({...plastisol,effects:['puff','foil']}))).status,422);
  await a.save({technologies:a.setting().technologies.map(tech=>tech.id==='plastisol'?{...tech,enabled:false}:tech)});
  assert.equal((await a.send('/api/price',app(plastisol))).status,400);
  const loaded=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${saved.project.id}`));
  assert.equal(loaded.project.layers[1].application?.technique,'screen','скрытый исторический выбор сохранён');
});

test('Индивидуальные нанесения: рекомендация рассчитывает экономию только выбранного принта, остальные сохраняют технику',async t=>{
  const a=await instance(t);await a.save();
  const p0=a.product(),file=await a.upload('#ff0000');
  const p=a.db.publishProduct({...p0,pieces:[p0.pieces[0],{...p0.pieces[0],id:randomUUID(),name:'Спинка',side:'back'}]},new Date().toISOString());
  const source=a.design(p,file,51,DTF_NAME);
  const first:Layer={...source.layers[0],application:{technique:'dtf'}};
  const second:Layer={...first,id:randomUUID(),pieceId:p.pieces[1].id};
  const body={...source,layers:[first,second]};
  const ordinary=await a.json<PriceResponse>(await a.send('/api/price',body));
  const selected=await a.json(await a.send('/api/screen-printing/recommendation',{...body,targetLayerId:second.id}));
  assert.equal(selected.eligible,true,JSON.stringify(selected));
  assert.deepEqual(selected.price.dtfGroups.flatMap((g:any)=>g.layerIds),[first.id]);
  assert.deepEqual(selected.price.screenGroups.flatMap((g:any)=>g.layerIds),[second.id]);
  assert.equal(selected.savingsRub,ordinary.price!.printTotal!-selected.price.price.printTotal);
  assert.equal((await a.json(await a.send('/api/screen-printing/recommendation',{...body,targetLayerId:'missing'}))).eligible,false);
});

test('Индивидуальные нанесения: миграция старого макета не меняет остальные принты, опасное перекрытие не оформляется',async t=>{
  const a=await instance(t);await a.save();
  const p=a.product({width:400}),file=await a.upload('#ff0000');
  const original=a.design(p,file,51,SCREEN_NAME),first=original.layers[0],second={...first,id:randomUUID(),cx:300};
  const legacy={...original,layers:[first,second],screenPrinting:{pieces:{[first.pieceId]:{technology:'plastisol',effects:['puff']}}}};
  const saved=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',legacy),201);
  assert.equal(saved.project.layers[0].application,undefined);
  assert.deepEqual(saved.project.screenPrinting?.pieces?.[first.pieceId]?.effects,['puff']);
  const migrated=await a.json<{project:Project}&PriceResponse>(await a.send(`/api/projects/${saved.project.id}`,{...legacy,layers:[{...first,application:{technique:'dtf'}},second]},'PUT'));
  assert.deepEqual(migrated.project.layers.map(l=>l.application),[{technique:'dtf'},{technique:'screen',technology:'plastisol',effects:['puff']}]);
  assert.deepEqual(migrated.project.screenPrinting,{});
  const overlap={...migrated.project,layers:[migrated.project.layers[0],{...migrated.project.layers[1],cx:first.cx}]};
  const unsafe=await a.json<{project:Project}&PriceResponse>(await a.send(`/api/projects/${saved.project.id}`,overlap,'PUT'));
  assert.equal(unsafe.price,null);assert.ok(unsafe.problems.length,JSON.stringify(unsafe));
  assert.equal((await a.send(`/api/projects/${saved.project.id}/order`,{...customer,safeMarginMm:5})).status,422);
});

test('Единая фольга: миграция старого каталога, стабильно выбранный цвет, отдельные производственные группы и замороженная заявка',async t=>{
  const a=await instance(t),p=a.product({width:400}),file=await a.upload('#ff0000');
  // Reproduce the previously persisted catalog with two independent foil entries,
  // including real-world distinct customer-specific tariffs and visual recipes.
  const legacyEffects=screenEffectChoices(a.setting()).map(({familyId:_,familyName:__,variantName:___,...effect})=>
    effect.id==='foil'||effect.id==='foil-silver'?{...effect,autoQuote:true,perPrintRub:effect.id==='foil'?11:20}:effect);
  const legacy=a.setting({effects:legacyEffects});
  a.db.setSetting('screen-printing-v1',JSON.stringify(legacy));
  const headers={'x-admin-token':adminToken};
  const admin=await a.json(await a.req(settingsPath,{headers}));
  assert.equal(admin.settings.effects.filter((e:any)=>e.id==='foil'||e.id==='foil-silver').length,1);
  const pub=await a.json(await a.req('/api/screen-printing'));
  const gold=pub.effects.find((e:any)=>e.id==='foil'),silver=pub.effects.find((e:any)=>e.id==='foil-silver');
  assert.equal(gold.familyId,'foil');assert.equal(silver.familyId,'foil');
  assert.equal(gold.familyName,silver.familyName);assert.notEqual(gold.variantName,silver.variantName);
  assert.equal(gold.visual.color,'#d4af37');assert.equal(silver.visual.color,'#d0d5df');
  assert.ok(!('perPrintRub' in gold)&&!('autoQuote' in silver),'публичный каталог не раскрывает тарифные настройки');
  assert.equal(screenEffectChoice(admin.settings,'foil')?.perPrintRub,11);
  assert.equal(screenEffectChoice(admin.settings,'foil-silver')?.perPrintRub,20);
  // A GET → PUT round trip of canonical settings may not change either variant.
  await a.json(await a.send(settingsPath,admin,'PUT',true));
  const source=a.design(p,file,51,DTF_NAME);
  const first:Layer={...source.layers[0],application:{technique:'screen',technology:'plastisol',effects:['foil']}};
  const second:Layer={...first,id:randomUUID(),cx:300,application:{technique:'screen',technology:'plastisol',effects:['foil-silver']}};
  const goldExpected=screenTariff(legacy,{widthMm:50,heightMm:50,quantity:51,forms:1,technology:'plastisol',effects:['foil']});
  const silverExpected=screenTariff(legacy,{widthMm:50,heightMm:50,quantity:51,forms:1,technology:'plastisol',effects:['foil-silver']});
  assert.ok(goldExpected.ok&&silverExpected.ok);
  // One foil color per garment, even on disjoint positions. The old variant
  // tariff and exact historical variant ID still work on separate products.
  assert.equal((await a.send('/api/projects',{...source,layers:[first,second]})).status,422);
  const goldProject=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',{...source,layers:[first]}),201);
  const silverProject=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',{...source,layers:[second]}),201);
  assert.equal(goldProject.price?.printTotal,goldExpected.total);
  assert.equal(silverProject.price?.printTotal,silverExpected.total);
  assert.notEqual(goldProject.screenGroups?.[0].designKey,silverProject.screenGroups?.[0].designKey);
  assert.deepEqual(silverProject.project.layers[0].application,second.application);
  const conflict={...source,layers:[{...first,application:{technique:'screen',technology:'plastisol',effects:['foil','foil-silver']}}]};
  assert.equal((await a.send('/api/price',conflict)).status,422,'два цвета одного эффекта нельзя назначить одному принту');
  // Pre-individual legacy projects retain exactly the same selected silver ID.
  const historical=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',{...source,technique:SCREEN_NAME,
    screenPrinting:{pieces:{[first.pieceId]:{technology:'plastisol',effects:['foil-silver']}}}}),201);
  assert.equal(historical.price?.printTotal,silverExpected.total);
  assert.deepEqual(historical.project.screenPrinting?.pieces?.[first.pieceId]?.effects,['foil-silver']);
  const order=await a.json(await a.send(`/api/projects/${silverProject.project.id}/order`,{...customer,safeMarginMm:5}),201);
  const frozen=a.db.getStoredOrderSnapshot(order.orderId);assert.ok(frozen&&'project' in frozen);
  assert.deepEqual(frozen.price.screenGroups?.map(g=>g.effectNames),[[silver.name]]);
  // A formerly allowed mixed-color saved project remains openable but is
  // blocked from submission under today's production rule.
  const mixedOld={...goldProject.project,id:randomUUID(),layers:[goldProject.project.layers[0],silverProject.project.layers[0]]};
  a.db.insertProject(mixedOld);
  const old=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${mixedOld.id}`));
  assert.equal(old.price,null);assert.deepEqual(old.project.layers.map(l=>l.application),[first.application,second.application]);
  assert.equal((await a.send(`/api/projects/${mixedOld.id}/order`,{...customer,safeMarginMm:5})).status,422);
  const repaired=await a.json<{project:Project}&PriceResponse>(await a.send(`/api/projects/${mixedOld.id}`,{...mixedOld,layers:[mixedOld.layers[0],{...mixedOld.layers[1],visible:false}]},'PUT'));
  assert.equal(repaired.price?.printTotal,goldExpected.total);
  // A later admin disables only the silver variant. The draft stays editable;
  // new silver artwork and checkout with that disabled choice are blocked.
  await a.save({effects:legacyEffects.map(e=>e.id==='foil-silver'?{...e,enabled:false}:e)});
  assert.equal((await a.send('/api/price',{...source,layers:[second]})).status,400);
  const stillGold=await a.json<PriceResponse>(await a.send('/api/price',{...source,layers:[first]}));
  assert.equal(stillGold.price?.printTotal,goldExpected.total);
  const opened=await a.json<{project:Project}&PriceResponse>(await a.req(`/api/projects/${silverProject.project.id}`));
  assert.deepEqual(opened.project.layers.map(l=>l.application),[second.application]);assert.equal(opened.price,null);
  assert.equal((await a.send(`/api/projects/${silverProject.project.id}/order`,{...customer,safeMarginMm:5})).status,422);
  assert.deepEqual(a.db.getStoredOrderSnapshot(order.orderId),frozen);
  const exportResult=await a.req(`/api/admin/orders/${order.orderId}/export`,{headers});assert.equal(exportResult.status,200);
  const zip=await JSZip.loadAsync(await exportResult.arrayBuffer());
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.deepEqual(manifest.groups.map((g:any)=>g.group.effectNames),[[silver.name]]);
});

test('API сообщает превышение лимита на реальном многоцветном растре и не предлагает шелкографию при ДТФ',async t=>{
  const a=await instance(t),p=a.product();
  const colors=['#ff0000','#00ff00','#0000ff','#ffff00','#ff00ff','#00ffff'];
  await a.save({book:colors.map((hex,i)=>({name:'Test '+i,hex}))});
  const canvas=createCanvas(180,120),c=canvas.getContext('2d');
  colors.forEach((hex,i)=>{c.fillStyle=hex;c.fillRect(i*30,0,30,120);});
  const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'six-inks.png');
  const {file}=await a.json<{file:string}>(await a.req('/api/uploads',{method:'POST',body:form}));
  const pr={...a.design(p,file,100),color:'#191919'};
  const r=await a.json<PriceResponse>(await a.send('/api/price',pr));
  assert.equal(r.price,null);
  assert.deepEqual(r.screenGroups?.[0].formLimit,{estimatedForms:7,maxForms:6,atLeast:false},JSON.stringify(r));
  const white=await a.json<PriceResponse>(await a.send('/api/price',{...pr,color:'#ffffff'}));
  assert.ok(white.price);assert.equal(white.screenGroups?.[0].formLimit,undefined);
  const dtf={...pr,technique:DTF_NAME};
  assert.ok((await a.json<PriceResponse>(await a.send('/api/price',dtf))).price);
  assert.equal((await a.json(await a.send('/api/screen-printing/recommendation',dtf))).eligible,false);
});
