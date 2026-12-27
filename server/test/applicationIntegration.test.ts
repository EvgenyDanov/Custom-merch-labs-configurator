import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import JSZip from 'jszip';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {createApp} from '../app';
import {DTF_NAME} from '../../shared/dtf';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {FIXED_SIZE} from '../../shared/productMode';
import type {Layer,PriceResponse,Product,Project,MultiOrderDraftResponse} from '../../shared/types';

const token='mixed-test-admin-123456';
const customer={name:'Тест',phone:'+7 900 000-00-01'};
async function fixture(t:import('node:test').TestContext){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-applications-'));
 const app=createApp({dataDir,adminToken:token});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.close();app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const fetchPath=(route:string,options:RequestInit={})=>fetch(base+route,options);
 const send=(route:string,body:unknown,method='POST',admin=false)=>fetchPath(route,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});
 async function json<T=any>(r:Response,status=200):Promise<T>{const value=await r.json();assert.equal(r.status,status,JSON.stringify(value));return value;}
 const settings=defaultScreenSettings();settings.book=[{name:'TEST red',hex:'#ff0000'},{name:'TEST green',hex:'#00ff00'},{name:'TEST blue',hex:'#0000ff'}];
 await json(await send('/api/admin/screen-printing',{settings},'PUT',true));
 const now=new Date().toISOString(),pieceId=randomUUID();
 const draft:Product={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},pieces:[{id:pieceId,name:'Печать',side:'front',glbKey:'front',width:320,height:240,contour:[[0,0],[320,0],[320,240],[0,240]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:app.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 app.db.insertProduct(draft);const product=app.db.publishProduct(draft,now);
 async function upload(hex:string){const c=createCanvas(32,32),ctx=c.getContext('2d');ctx.fillStyle=hex;ctx.fillRect(0,0,32,32);const form=new FormData();form.set('file',new Blob([new Uint8Array(c.toBuffer('image/png'))],{type:'image/png'}),'fixture.png');return (await json<{file:string}>(await fetchPath('/api/uploads',{method:'POST',body:form}))).file;}
 const red=await upload('#ff0000'),green=await upload('#00ff00');
 const layer=(file:string,cx:number,application?:Layer['application']):Layer=>({id:randomUUID(),pieceId,type:'image',file,cx,cy:100,width:50,height:50,rotation:0,visible:true,...(application?{application}:{})});
 const dtf=layer(red,70,{technique:'dtf'}),screen=layer(green,230,{technique:'screen',technology:'plastisol'});
 const design=(layers:Layer[],technique=SCREEN_NAME,color='#ffffff')=>({productId:product.id,productVersion:product.version,size:FIXED_SIZE,quantity:52,color,technique,layers});
 return {...app,fetchPath,send,json,product,dtf,screen,design};
}

test('mixed placement quote, saved project, order snapshot and downloaded ZIP retain independent art and garment cost once',async t=>{
 const f=await fixture(t);const q=async(layers:Layer[],technique:string)=>f.json<PriceResponse>(await f.send('/api/price',f.design(layers,technique)));
 // Screen is deliberately original index 0, DTF index 1. Index filters must not reorder production.
 const layers=[f.screen,f.dtf],d=await q([f.dtf],DTF_NAME),s=await q([f.screen],SCREEN_NAME),m=await q(layers,SCREEN_NAME);
 assert.ok(d.price&&s.price&&m.price,JSON.stringify({d,s,m}));
 assert.equal(m.price.printTotal,d.price!.printTotal!+s.price!.printTotal!);
 assert.equal(m.price.garmentTotal,d.price.garmentTotal);assert.equal(m.price.total,m.price.printTotal!+m.price.garmentTotal!);
 assert.deepEqual(m.screenGroups?.flatMap(g=>g.layerIndices),[0]);assert.deepEqual(m.dtfGroups?.flatMap(g=>g.layerIndices),[1]);
 assert.equal(m.screenGroups?.[0].analysis?.inks[0].name,'TEST green');
 const created=await f.json<{project:Project}&PriceResponse>(await f.send('/api/projects',f.design(layers)),201);
 const reopened=await f.json<{project:Project}&PriceResponse>(await f.fetchPath('/api/projects/'+created.project.id));
 assert.deepEqual(reopened.project.layers.map(l=>l.application),layers.map(l=>l.application));assert.equal(reopened.price?.total,m.price.total);
 const receipt=await f.json<{orderId:number}>(await f.send('/api/projects/'+created.project.id+'/order',{...customer,safeMarginMm:5}),201);
 const snapshot=f.db.getStoredOrderSnapshot(receipt.orderId);assert.ok(snapshot&&'project' in snapshot);assert.deepEqual(snapshot.price.screenGroups?.map(g=>g.layerIds),[[f.screen.id]]);assert.deepEqual(snapshot.price.dtfGroups?.map(g=>g.layerIds),[[f.dtf.id]]);
 const download=await f.fetchPath(`/api/admin/orders/${receipt.orderId}/export`,{headers:{'x-admin-token':token}});assert.equal(download.status,200,await (download.status===200?Promise.resolve(''):download.text()));
 const zip=await JSZip.loadAsync(await download.arrayBuffer());const prints=zip.file(/^prints\/.+\.png$/);assert.equal(prints.length,2,Object.keys(zip.files).join('\n'));
 const colors=[];for(const p of prints){const img=await loadImage(await p.async('nodebuffer'));const canvas=createCanvas(img.width,img.height),ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);colors.push(Array.from(ctx.getImageData(img.width>>1,img.height>>1,1,1).data));}
 assert.deepEqual(colors.sort((a,b)=>a[0]-b[0]),[[0,255,0,255],[255,0,0,255]]);
 const screenFile=zip.file('screen-printing.json');assert.ok(screenFile);const screenJson=JSON.parse(await screenFile.async('string'));assert.equal(screenJson.groups.length,1);assert.deepEqual(screenJson.groups[0].group.layerIds,[f.screen.id]);
});

test('mixed item survives multi-order copy and independent form reuse without mixing print indices',async t=>{
 const f=await fixture(t),id=randomUUID(),id2=randomUUID();
 const d=await f.json<MultiOrderDraftResponse>(await f.send('/api/order-drafts',{items:[{id,project:f.design([f.dtf,f.screen])},{id:id2,sourceLineId:id,project:{productId:f.product.id,productVersion:f.product.version}}]}),201);
 assert.equal(d.items.length,2);for(const line of d.items){assert.deepEqual(line.project.layers.map(l=>l.application),[f.dtf.application,f.screen.application]);assert.ok(line.price.price);assert.equal(line.price.dtfGroups?.[0].layerIndices[0],0);assert.equal(line.price.screenGroups?.[0].layerIndices[0],1);assert.equal(line.price.screenGroups?.[0].sharedRunQty,104);}
 assert.equal(d.items[0].price.screenGroups?.[0].setupRub!+d.items[1].price.screenGroups?.[0].setupRub!,750);
 const receipt=await f.json<{orderId:number}>(await f.send(`/api/order-drafts/${d.id}/order`,{...customer,revision:d.revision,safeMargins:{[id]:5,[id2]:5}}),201);
 const snapshot=f.db.getStoredOrderSnapshot(receipt.orderId);assert.ok(snapshot&&'items' in snapshot);assert.equal(snapshot.items.length,2);
 const response=await f.fetchPath(`/api/admin/orders/${receipt.orderId}/export`,{headers:{'x-admin-token':token}});assert.equal(response.status,200);const zip=await JSZip.loadAsync(await response.arrayBuffer());assert.equal(zip.file(/\/prints\/.+\.png$/).length,4);assert.equal(zip.file(/\/screen-printing\.json$/).length,2);
});

test('fabric changes, hidden layer and mixed-method overlaps cannot silently produce a wrong order',async t=>{
 const f=await fixture(t);const dtf=f.dtf,screen=f.screen;
 const water:Layer={...screen,application:{technique:'screen',technology:'water'}};
 const light=await f.json<PriceResponse>(await f.send('/api/price',f.design([dtf,water],SCREEN_NAME,'#f3eddd')));
 assert.equal(light.price,null,'unconfigured water must not get a fabricated price');assert.ok(light.screenGroups?.length);assert.ok(light.dtfGroups?.length);
 assert.equal((await f.send('/api/price',f.design([dtf,water],SCREEN_NAME,'#121212'))).status,422);
 const discharge:Layer={...screen,application:{technique:'screen',technology:'discharge'}};
 assert.equal((await f.send('/api/price',f.design([dtf,discharge],SCREEN_NAME,'#ffffff'))).status,422);
 const dark=await f.json<PriceResponse>(await f.send('/api/price',f.design([dtf,discharge],SCREEN_NAME,'#171717')));
 assert.equal(dark.price,null);assert.ok(dark.screenGroups?.length&&dark.dtfGroups?.length);
 assert.equal((await f.send('/api/price',f.design([water,{...screen,id:randomUUID(),cx:140}],SCREEN_NAME,'#ffffff'))).status,422);
 const hidden={...water,visible:false};const h=await f.json<PriceResponse>(await f.send('/api/price',f.design([dtf,hidden],SCREEN_NAME,'#000000')));
 const plain=await f.json<PriceResponse>(await f.send('/api/price',f.design([dtf],DTF_NAME,'#000000')));
 assert.equal(h.price?.total,plain.price?.total);assert.equal(h.screenGroups?.length??0,0);
 const overlapping={...screen,cx:dtf.cx,cy:dtf.cy};const created=await f.json<{project:Project}&PriceResponse>(await f.send('/api/projects',f.design([dtf,overlapping])),201);
 assert.equal(created.price,null);assert.ok(created.problems.some(v=>v.includes('перекрываются')));
 assert.equal((await f.send('/api/projects/'+created.project.id+'/order',{...customer,safeMarginMm:5})).status,422);
});

test('approved ink/effect tariffs unlock eligible prices; visual controls never alter production quote',async t=>{
 const f=await fixture(t);const original=await f.json<{settings:ReturnType<typeof defaultScreenSettings>}>(await f.fetchPath('/api/admin/screen-printing',{headers:{'x-admin-token':token}}));
 const settings=structuredClone(original.settings);
 settings.technologies=settings.technologies.map(x=>({...x,autoQuote:true}));
 settings.effects=settings.effects.map(x=>x.id==='foil'?{...x,autoQuote:true,perPrintRub:15,extraForms:1}:x);
 await f.json(await f.send('/api/admin/screen-printing',{settings},'PUT',true));
 const water:Layer={...f.screen,application:{technique:'screen',technology:'water'}},discharge:Layer={...f.screen,application:{technique:'screen',technology:'discharge'}};
 const light=await f.json<PriceResponse>(await f.send('/api/price',f.design([f.dtf,water],SCREEN_NAME,'#efe5d8')));
 const dark=await f.json<PriceResponse>(await f.send('/api/price',f.design([f.dtf,discharge],SCREEN_NAME,'#0f1215')));
 for(const q of [light,dark]){assert.ok(q.price,JSON.stringify(q));assert.equal(q.screenGroups?.[0].analysis?.inks.some(i=>i.role==='underbase'),false);}
 const foil:Layer={...f.screen,application:{technique:'screen',technology:'plastisol',effects:['foil']}};
 const gold=await f.json<PriceResponse>(await f.send('/api/price',f.design([f.dtf,foil])));assert.ok(gold.price,JSON.stringify(gold));assert.equal(gold.screenGroups?.[0].forms,2);
 const effect=settings.effects.find(x=>x.id==='foil')!;effect.visual={kind:'foil',color:'#abcdef',intensity:.19,roughness:.7,relief:.8};
 await f.json(await f.send('/api/admin/screen-printing',{settings},'PUT',true));
 const revised=await f.json<PriceResponse>(await f.send('/api/price',f.design([f.dtf,foil])));assert.deepEqual(revised,gold,'visual controls cannot affect price or production plan');
});
