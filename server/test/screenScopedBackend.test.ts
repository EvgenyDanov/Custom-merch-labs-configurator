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
import {defaultScreenSettings, SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import type {PriceResponse, Product, Project} from '../../shared/types';
import type {ScreenColorEffect, ScreenLayerPalette} from '../../shared/screenColorEffects';

const adminToken='scope-test-admin-token';
const colors=['#ff0000','#00ff00','#0000ff','#ffff00','#ff00ff','#00ffff'];
const contact={name:'Тест',phone:'+7 900 123-45-67',safeMarginMm:5};
async function instance(t:import('node:test').TestContext){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-scoped-'));
  const ctx=createApp({dataDir,adminToken});
  const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const req=(url:string,options:RequestInit={})=>fetch(base+url,options);
  const send=(url:string,body:unknown,method='POST',admin=false)=>req(url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
  async function json<T=any>(r:Response,status=200):Promise<T>{const obj=await r.json();assert.equal(r.status,status,JSON.stringify(obj));return obj;}
  const settings=defaultScreenSettings();settings.enabled=true;settings.book=colors.map((hex,i)=>({name:'Test '+i,hex}));
  settings.effects=settings.effects.map(e=>({...e,autoQuote:true,tariffExtraColors:0,perPrintRub:0,percent:0,extraForms:0}));
  const save=async()=>json(await send('/api/admin/screen-printing',{settings},'PUT',true));await save();
  const t0=new Date().toISOString(),piece=randomUUID();
  const p:Product={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
    pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:320,height:300,contour:[[0,0],[320,0],[320,300],[0,300]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
  ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
  async function upload(fills:string[],separated=false){
    const canvas=createCanvas(fills.length*30,40),c=canvas.getContext('2d');fills.forEach((hex,i)=>{c.fillStyle=hex;c.fillRect(i*30,0,separated?24:30,40);});
    const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'scoped.png');
    return (await json<{file:string}>(await req('/api/uploads',{method:'POST',body:form}))).file;
  }
  const layer=(file:string,colorEffects?:ScreenColorEffect[])=>({id:randomUUID(),type:'image' as const,file,pieceId:piece,cx:70,cy:100,width:50,height:50,rotation:0,visible:true,application:{technique:'screen' as const,technology:'plastisol' as const,...(colorEffects?{colorEffects}:{})}});
  const design=(layers:ReturnType<typeof layer>[],quantity=100,color='#191919')=>({productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity,color,technique:SCREEN_NAME,layers});
  return {...ctx,req,send,json,settings,save,product,upload,layer,design};
}

test('Scoped real raster: authoritative palette, modify/replace/overlay, save and clearing',async t=>{
  const a=await instance(t),file=await a.upload(colors.slice(0,3)),layer=a.layer(file);
  const base=a.design([layer]);
  const original=await a.json<PriceResponse>(await a.send('/api/price',base));
  assert.ok(original.price,JSON.stringify(original));assert.equal(original.screenGroups?.[0].forms,4);
  const pal=original.screenPalettes?.[0];assert.equal(pal?.layerId,layer.id);assert.equal(pal?.layerIndex,0);
  assert.deepEqual(pal?.analysis.inks.filter(i=>i.role==='ink').map(i=>i.sourceHex).sort(),colors.slice(0,3).sort());
  const scoped:ScreenColorEffect[]=[{effectId:'puff',mode:'modify',colors:['#FF0000']},{effectId:'foil',mode:'replace',colors:['#00ff00']},{effectId:'gel',mode:'overlay',colors:['#0000ff']}];
  const p=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',{...base,layers:[{...layer,application:{...layer.application,colorEffects:scoped}}]}),201);
  assert.ok(p.price,JSON.stringify(p));assert.equal(p.screenGroups?.[0].forms,5);
  assert.equal(p.screenGroups?.[0].formBreakdown?.underbase,1);assert.equal(p.screenGroups?.[0].formBreakdown?.overlay,1);
  assert.equal(p.screenGroups?.[0].effectOperations?.length,3);assert.notEqual(original.screenGroups?.[0].designKey,p.screenGroups?.[0].designKey);
  const saved=p.project.layers[0].application;assert.equal(saved?.technique,'screen');assert.equal(saved.colorEffects?.find(x=>x.effectId==='puff')?.colors?.[0],'#ff0000');
  const opened=await a.json<{project:Project}&PriceResponse>(await a.req('/api/projects/'+p.project.id));assert.deepEqual(opened.project.layers[0].application,saved);
  const order=await a.json(await a.send('/api/projects/'+p.project.id+'/order',contact),201);
  const frozen=a.db.getStoredOrderSnapshot(order.orderId);assert.ok(frozen&&'project' in frozen);assert.equal(frozen.price.screenGroups?.[0].forms,5);
  assert.equal(frozen.price.screenPalettes,undefined);
  const update=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects/'+p.project.id,base,'PUT'));
  assert.deepEqual(update.project.layers[0].application,saved,'omitted new field preserved for old clients');
  const cleared=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects/'+p.project.id,{...base,layers:[{...layer,application:{...layer.application,colorEffects:[]}}]},'PUT'));
  assert.equal(cleared.project.layers[0].application?.technique,'screen');assert.equal(cleared.project.layers[0].application.colorEffects,undefined);assert.equal(cleared.screenGroups?.[0].forms,4);
  assert.deepEqual(a.db.getStoredOrderSnapshot(order.orderId),frozen);
});

test('Scoped real raster: merged source palettes and zero quantity palette endpoint',async t=>{
  const a=await instance(t),r=a.layer(await a.upload([colors[0]])),g={...a.layer(await a.upload([colors[1]])),cx:130};
  const pr=a.design([r,g]);const quote=await a.json<PriceResponse>(await a.send('/api/price',pr));
  assert.ok(quote.price);assert.equal(quote.screenPalettes?.length,2);
  const inks=(palette:ScreenLayerPalette|undefined)=>palette?.analysis.inks.filter(i=>i.role==='ink').map(i=>i.sourceHex);
  assert.deepEqual(inks(quote.screenPalettes?.find(x=>x.layerId===r.id)),[colors[0]]);
  assert.deepEqual(inks(quote.screenPalettes?.find(x=>x.layerId===g.id)),[colors[1]]);
  const zero={...pr,quantity:0};const pending=await a.json<PriceResponse>(await a.send('/api/price',zero));
  assert.equal(pending.price,null);assert.deepEqual(inks(pending.screenPalettes?.find(x=>x.layerId===r.id)),[colors[0]]);
  const exact=await a.json<{palette:ScreenLayerPalette|null}>(await a.send('/api/screen-printing/palette',{...zero,targetLayerId:g.id}));
  assert.equal(exact.palette?.layerIndex,1);assert.deepEqual(inks(exact.palette??undefined),[colors[1]]);
  const dtf={...zero,layers:[{...r,application:{technique:'dtf'}}],technique:DTF_NAME};
  assert.equal((await a.json(await a.send('/api/screen-printing/palette',{...dtf,targetLayerId:r.id}))).palette,null);
  assert.equal((await a.json<PriceResponse>(await a.send('/api/price',{...dtf,quantity:51}))).screenPalettes,undefined);
});

test('Scoped real raster: invalid targets cannot submit; fixed foil replacement can rescue physical limit',async t=>{
  const a=await instance(t),layer=a.layer(await a.upload(colors)),pr=a.design([layer]);
  const original=await a.json<PriceResponse>(await a.send('/api/price',pr));assert.equal(original.price,null);assert.equal(original.screenGroups?.[0].formLimit?.estimatedForms,7);
  const replace=[{effectId:'foil',mode:'replace',colors:[colors[0],colors[1]]}];
  const edit=(colorEffects:unknown)=>({...pr,layers:[{...layer,application:{...layer.application,colorEffects}}]});
  const rescued=await a.json<PriceResponse>(await a.send('/api/price',edit(replace)));assert.ok(rescued.price,JSON.stringify(rescued));assert.equal(rescued.screenGroups?.[0].forms,6);assert.equal(rescued.screenGroups?.[0].formLimit,undefined);
  const invalid=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',edit([{effectId:'puff',mode:'modify',colors:['#123456']} ])),201);
  assert.ok(invalid.screenGroups?.[0].effectPlanProblem);assert.equal(invalid.price,null);
  assert.equal((await a.send('/api/projects/'+invalid.project.id+'/order',contact)).status,422);
  for(const payload of [
    [{effectId:'puff',mode:'bad',colors:[colors[0]]}],
    [{effectId:'puff',mode:'modify',colors:[]}],
    [{effectId:'puff',mode:'modify',colors:['#GGGGGG']}],
    [{effectId:'puff',mode:'modify',colors:[colors[0],colors[0].toUpperCase()]}],
    [{effectId:'unknown',mode:'modify',colors:[colors[0]]}],
    [{effectId:'puff',mode:'modify',colors:[colors[0]],price:0}],
  ])assert.equal((await a.send('/api/price',edit(payload))).status,400);
  assert.equal((await a.send('/api/price',edit([{effectId:'puff',mode:'replace',colors:[colors[0]]}]))).status,422);
  assert.equal((await a.send('/api/price',edit([{effectId:'foil',mode:'replace',colors:[colors[0]]},{effectId:'foil-silver',mode:'replace',colors:[colors[0]]}]))).status,422);
  assert.equal((await a.send('/api/price',edit([{effectId:'foil',mode:'replace',colors:[colors[0]]},{effectId:'foil-silver',mode:'replace',colors:[colors[1]]}]))).status,422);

});

test('Один вариант фольги на изделие: свои варианты, раздельные принты, скрытые слои и позиции заказа',async t=>{
  const a=await instance(t),source=await a.upload(colors.slice(0,2));
  const foil=a.settings.effects.find(e=>e.id==='foil')!;
  foil.variants!.push({id:'copper-transfer',name:'Медь',visual:{color:'#bb8844'}});await a.save();
  const gold=a.layer(source,[{effectId:'foil',mode:'replace',colors:[colors[0]]}]);
  const copper={...a.layer(source,[{effectId:'copper-transfer',mode:'replace',colors:[colors[1]]}]),cx:180};
  const same={...copper,application:{...copper.application,colorEffects:[{effectId:'foil',mode:'replace' as const,colors:[colors[1]]}]}};
  const ordinary={...copper,application:{...copper.application,colorEffects:[]}};
  assert.equal((await a.send('/api/price',a.design([gold,copper]))).status,422);
  assert.ok((await a.json<PriceResponse>(await a.send('/api/price',a.design([gold,same])))).price);
  assert.ok((await a.json<PriceResponse>(await a.send('/api/price',a.design([gold,ordinary])))).price);
  const hidden=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',a.design([gold,{...copper,visible:false}])),201);
  assert.ok(hidden.price);assert.deepEqual(hidden.project.layers[1].application,copper.application);
  assert.equal((await a.send('/api/projects/'+hidden.project.id,a.design([gold,copper]),'PUT')).status,422);
  const line1=randomUUID(),line2=randomUUID();
  const d=await a.json<import('../../shared/types').MultiOrderDraftResponse>(await a.send('/api/order-drafts',{items:[{id:line1,project:a.design([gold])},{id:line2,project:a.design([copper])}]}),201);
  assert.ok(d.items.every(item=>!!item.price.price));
  const order=await a.json(await a.send('/api/order-drafts/'+d.id+'/order',{...contact,revision:d.revision,safeMargins:{[line1]:5,[line2]:5}}),201);
  const snap=a.db.getStoredOrderSnapshot(order.orderId);assert.ok(snap&&'kind' in snap);assert.deepEqual(snap.items.map(item=>item.price.screenGroups?.[0].effectOperations?.[0].effectId),['foil','copper-transfer']);
  assert.deepEqual(a.db.getStoredOrderSnapshot(order.orderId),snap);
});

test('Shared white underbase: live quotes, palette, masks and saved order use one physical form',async t=>{
  const a=await instance(t);a.settings.book.push({name:'White',hex:'#ffffff'});await a.save();
  const white='#ffffff',layer=a.layer(await a.upload([white,...colors.slice(0,5)],true));
  for(const fabric of ['#191919','#ffffff','#405a80']){
    const q=await a.json<PriceResponse>(await a.send('/api/price',a.design([layer],100,fabric)));
    assert.ok(q.price,JSON.stringify(q));const g=q.screenGroups![0];
    assert.equal(g.forms,6);assert.equal(g.formLimit,undefined);assert.equal(g.analysis?.inks.length,6);
    assert.equal(g.analysis?.inks.filter(i=>i.role==='underbase').length,fabric===white?0:1);
    if(fabric!==white)assert.equal(g.analysis?.inks[0].whiteArtwork?.sourceHex,white);
  }
  const pure=a.layer(await a.upload([white]));
  const q=await a.json<PriceResponse>(await a.send('/api/price',a.design([pure])));
  assert.ok(q.price);assert.equal(q.screenGroups![0].forms,1);
  const overlay={...pure,application:{...pure.application,colorEffects:[{effectId:'gel',mode:'overlay' as const,colors:[white]}]}};
  const saved=await a.json<{project:Project}&PriceResponse>(await a.send('/api/projects',a.design([overlay])),201);
  assert.ok(saved.price,JSON.stringify(saved));assert.equal(saved.screenGroups![0].forms,2);
  assert.deepEqual(saved.screenGroups![0].effectOperations?.[0].colors,[white]);
  const order=await a.json(await a.send('/api/projects/'+saved.project.id+'/order',contact),201);
  const frozen=a.db.getStoredOrderSnapshot(order.orderId);assert.ok(frozen&&'project' in frozen);
  assert.equal(frozen.price.screenGroups?.[0].analysis?.inks[0].whiteArtwork?.sourceHex,white);
});

test('photographic suitability cannot be hidden in a large grouped logo; a fully occluded photo does not block pricing',async t=>{
  const a=await instance(t);
  const c=createCanvas(360,420),ctx=c.getContext('2d'),im=ctx.createImageData(c.width,c.height);
  const clamp=(v:number)=>Math.round(Math.max(0,Math.min(255,v)));
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const u=x/c.width,v=y/c.height;
    const light=.5+.24*Math.sin(u*11+v*5)+.17*Math.cos(v*17-u*6);
    const hue=.5+.30*Math.sin(v*13+u*7)+.13*Math.cos(u*29-v*8);
    const tex=3*Math.sin(x*1.21+y*.73)+2*Math.cos(x*.91-y*1.03);
    const rgb=[clamp(72+176*light+tex),clamp(22+128*light+41*hue+tex),clamp(8+98*light+34*Math.sin(hue*1.5)+tex)];
    im.data.set([...rgb,255],(y*c.width+x)*4);
  }
  ctx.putImageData(im,0,0);
  const form=new FormData();form.set('file',new Blob([new Uint8Array(c.toBuffer('image/png'))],{type:'image/png'}),'synthetic-continuous-photo.png');
  const file=(await a.json<{file:string}>(await a.req('/api/uploads',{method:'POST',body:form}))).file;
  const logoFile=await a.upload(['#e00000']),photo={...a.layer(file),cx:249,cy:90,width:45,height:52,srcWidthPx:360,srcHeightPx:420};
  const logo={...a.layer(logoFile),cx:135,cy:150,width:180,height:240};
  const standalone=await a.json<PriceResponse>(await a.send('/api/price',a.design([photo],100)));
  assert.equal(standalone.price,null,JSON.stringify(standalone));
  assert.ok(standalone.screenGroups?.[0].analysis?.reviewCodes?.includes('photo'),JSON.stringify(standalone));
  const grouped=await a.json<PriceResponse>(await a.send('/api/price',a.design([logo,photo],100)));
  assert.equal(grouped.price,null,JSON.stringify(grouped));
  assert.ok(grouped.screenGroups?.some(g=>g.analysis?.reviewCodes?.includes('photo')));
  const cover={...a.layer(logoFile),cx:photo.cx,cy:photo.cy,width:photo.width+4,height:photo.height+4};
  const hidden=await a.json<PriceResponse>(await a.send('/api/price',a.design([photo,cover],100)));
  assert.ok(hidden.price,JSON.stringify(hidden));assert.equal(hidden.screenGroups?.[0].forms,2);
  assert.ok(!hidden.screenGroups?.[0].analysis?.reviewCodes?.includes('photo'));
});

test('v2 continuous-tone uncertainty in a small visible composition region blocks any plate price, but not when hidden',async t=>{
  if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip('V1 control does not expose V2 continuous-tone evidence');return;}
  const a=await instance(t);
  const c=createCanvas(384,340),ctx=c.getContext('2d'),im=ctx.createImageData(c.width,c.height);
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const u=x/c.width,v=y/c.height,light=108+42*Math.sin(u*5.2+v*.9)+31*Math.cos(v*6.8),a=4.2*Math.sin(u*8.4+v*1.1),b=3.8*Math.cos(v*8.7-u*.7);
    im.data.set([light+9+a+b,light+3-a+b,light-3-2*b,255],(y*c.width+x)*4);
  }
  ctx.putImageData(im,0,0);
  const form=new FormData();form.set('file',new Blob([new Uint8Array(c.toBuffer('image/png'))],{type:'image/png'}),'subdued-continuous-field.png');
  const file=(await a.json<{file:string}>(await a.req('/api/uploads',{method:'POST',body:form}))).file;
  const logoFile=await a.upload(['#e00000']),photo={...a.layer(file),cx:249,cy:90,width:27,height:24,srcWidthPx:384,srcHeightPx:340};
  const logo={...a.layer(logoFile),cx:135,cy:150,width:180,height:240};
  const isolated=await a.json<PriceResponse>(await a.send('/api/price',a.design([photo],100)));
  assert.equal(isolated.price,null,JSON.stringify(isolated));
  assert.ok(isolated.screenGroups?.[0].analysis?.formCountsUnconfirmed);
  const grouped=await a.json<PriceResponse>(await a.send('/api/price',a.design([logo,photo],100)));
  assert.equal(grouped.price,null,JSON.stringify(grouped));
  assert.ok(grouped.screenGroups?.some(g=>g.analysis?.formCountsUnconfirmed&&g.forms===undefined&&g.formLimit===undefined));
  const cover={...a.layer(logoFile),cx:photo.cx,cy:photo.cy,width:photo.width+4,height:photo.height+4};
  const hidden=await a.json<PriceResponse>(await a.send('/api/price',a.design([photo,cover],100)));
  assert.ok(hidden.price,JSON.stringify(hidden));assert.equal(hidden.screenGroups?.[0].forms,2);
});

test('v2 a localized low-chroma continuous-tone veto from the actual subregion survives an otherwise priced grouped proxy',async t=>{
  if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip('V1 control does not expose V2 continuous-tone evidence');return;}
  const a=await instance(t);
  const beige='#aca29b';a.settings.book.push({name:'Test beige',hex:beige});await a.save();
  const c=createCanvas(384,384),ctx=c.getContext('2d'),im=ctx.createImageData(c.width,c.height);
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const u=(x-100)/77,v=(y-88)/77,light=168+21*Math.sin(u*5.2+v*.9)+15*Math.cos(v*6.8),chroma1=2.1*Math.sin(u*8.4+v*1.1),chroma2=1.9*Math.cos(v*8.7-u*.7);
    im.data.set(x>=100&&x<177&&y>=88&&y<165?[light+9+chroma1+chroma2,light+3-chroma1+chroma2,light-3-2*chroma2,255]:[172,162,155,255],(y*c.width+x)*4);
  }
  ctx.putImageData(im,0,0);
  const form=new FormData();form.set('file',new Blob([new Uint8Array(c.toBuffer('image/png'))],{type:'image/png'}),'localized-subdued-field.png');
  const file=(await a.json<{file:string}>(await a.req('/api/uploads',{method:'POST',body:form}))).file;
  const logoFile=await a.upload([beige]),logo={...a.layer(logoFile),cx:150,cy:150,width:240,height:240};
  const inset={...a.layer(file),cx:100,cy:100,width:24,height:24,srcWidthPx:384,srcHeightPx:384};
  const design=a.design([logo,inset],100,'#ffffff');
  const quote=await a.json<PriceResponse>(await a.send('/api/price',design));
  assert.equal(quote.screenGroups?.length,1,JSON.stringify(quote));
  const group=quote.screenGroups![0];
  const {renderScreenProxy}=await import('../lib/export');const {analyzeScreenRgbaV2}=await import('../../shared/screenAnalysisV2');
  const project={...design,id:'localized-continuous-tone-test',createdAt:'',updatedAt:''} as Project;
  const settings={technology:'plastisol' as const,fabricHex:design.color,maxForms:a.settings.maxForms,book:a.settings.book};
  const proxy=await renderScreenProxy(a.product,project,group,a.db.uploadsDir);
  const primary=analyzeScreenRgbaV2(proxy.rgba,proxy.width,proxy.height,settings);
  assert.equal(primary.status,'ok',JSON.stringify({primary,proxy:[proxy.width,proxy.height]}));
  const sub=await renderScreenProxy(a.product,project,{...group,x0:inset.cx-inset.width/2,x1:inset.cx+inset.width/2,y0:inset.cy-inset.height/2,y1:inset.cy+inset.height/2},a.db.uploadsDir,undefined,384);
  const region=analyzeScreenRgbaV2(sub.rgba,sub.width,sub.height,settings);
  assert.equal(region.continuousToneUnconfirmed,true,JSON.stringify({region,sub:[sub.width,sub.height]}));
  assert.ok(!region.reviewCodes?.includes('photo'),JSON.stringify(region));
  assert.equal(quote.price,null,JSON.stringify(quote));assert.equal(group.analysis?.continuousToneUnconfirmed,true,JSON.stringify(group));
  assert.ok(group.analysis?.formCountsUnconfirmed);assert.ok(!group.analysis?.reviewCodes?.includes('photo'));
  assert.equal(group.forms,undefined);assert.equal(group.formLimit,undefined);assert.equal(group.formBreakdown,undefined);
  const cover={...a.layer(logoFile),cx:inset.cx,cy:inset.cy,width:inset.width+4,height:inset.height+4};
  const hidden=await a.json<PriceResponse>(await a.send('/api/price',a.design([logo,inset,cover],100,'#ffffff')));
  assert.ok(hidden.price,JSON.stringify(hidden));assert.equal(hidden.screenGroups?.[0].forms,1);
});

test('unchecked composite regions cannot produce a confirmed count or price',async t=>{
  const a=await instance(t),file=await a.upload(['#ff0000','#ff0000']);
  const base={...a.layer(file),cx:155,cy:150,width:260,height:240,srcWidthPx:30,srcHeightPx:40};
  const overlays=Array.from({length:9},(_,i)=>({...a.layer(file),cx:70+45*(i%3),cy:75+45*Math.floor(i/3),width:38,height:38,srcWidthPx:40,srcHeightPx:40}));
  const underBudget=await a.json<PriceResponse>(await a.send('/api/price',a.design([base,...overlays.slice(0,8)],100)));
  assert.ok(underBudget.price,JSON.stringify(underBudget));assert.equal(underBudget.screenGroups?.[0].forms,2);
  const overBudget=await a.json<PriceResponse>(await a.send('/api/price',a.design([base,...overlays],100)));
  assert.equal(overBudget.screenGroups?.length,1,JSON.stringify(overBudget));
  const group=overBudget.screenGroups![0];
  assert.equal(overBudget.price,null,JSON.stringify(overBudget));assert.equal(group.analysis?.formCountsUnconfirmed,true,JSON.stringify(group));
  assert.equal(group.forms,undefined);assert.equal(group.formLimit,undefined);assert.equal(group.formBreakdown,undefined);
  assert.ok(group.analysis?.reviewCodes?.includes('complex'));assert.ok(!group.analysis?.reviewCodes?.includes('form-limit'));
});
