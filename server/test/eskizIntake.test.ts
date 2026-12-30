import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import JSZip from 'jszip';
import {createApp} from '../app';
import {eskizIntakeConfig,sendEskizManifest,ESKIZ_MANIFEST_LIMIT,type EskizIntakeConfig} from '../lib/eskizIntake';
import type {Product,Layer,MultiOrderDraftResponse} from '../../shared/types';
import {DTF_NAME} from '../../shared/dtf';
import {toteGlb} from './universalFixtures';
const origin='https://eskiz.example.test',sourceLabel='labs-fixture',key='psc_agent_'+ 'A'.repeat(43),config={origin,sourceLabel,key};
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const json=(value:unknown,status=201)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
test('Только явно включённый HTTPS origin, постоянный код и отдельный ключ',()=>{
 assert.equal(eskizIntakeConfig({ESKIZ_CONSTRUCTOR_KEY:key}),undefined);
 const env={ESKIZ_INTAKE_ENABLED:'1',ESKIZ_INTAKE_ORIGIN:origin+'/',ESKIZ_INTAKE_SOURCE:sourceLabel,ESKIZ_CONSTRUCTOR_KEY:key};
 assert.deepEqual(eskizIntakeConfig(env),config);
 for(const value of ['http://eskiz.example.test',origin+'/extra',origin+'?x=1',origin+'#token',`https://${key}@eskiz.example.test`,origin+'\\evil',origin+'\n'])assert.throws(()=>eskizIntakeConfig({...env,ESKIZ_INTAKE_ORIGIN:value}),e=>e instanceof Error&&!e.message.includes(key));
 assert.throws(()=>eskizIntakeConfig({...env,ESKIZ_CONSTRUCTOR_KEY:'wrong'}));assert.throws(()=>eskizIntakeConfig({...env,ESKIZ_INTAKE_SOURCE:'Wrong Source'}));
});
test('Transport: exact SHA/base64, strict receipt, capped bytes, no redirects or unsafe errors',async()=>{
 const bytes=Buffer.from('{"version":1,"text":"Точный файл"}\n'),sha=digest(bytes),id=randomUUID();let calls=0;
 const fake=(async(url:unknown,init:RequestInit)=>{calls++;assert.equal(url,origin+'/api/v1/constructor/intake');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+key);const body=JSON.parse(String(init.body));assert.deepEqual(Object.keys(body).sort(),['manifest_base64','sha256']);assert.deepEqual(Buffer.from(body.manifest_base64,'base64'),bytes);assert.equal(body.sha256,sha);return json({request_id:id,sha256:sha,replayed:false});}) as typeof fetch;
 assert.deepEqual(await sendEskizManifest(config,bytes,fake),{receipt:{requestId:id,sha256:sha,replayed:false}});assert.equal(calls,1);
 assert.deepEqual(await sendEskizManifest(config,Buffer.alloc(ESKIZ_MANIFEST_LIMIT+1),fake),{error:'large'});assert.equal(calls,1);
 const response=async(r:Response)=>sendEskizManifest(config,bytes,(async()=>r) as typeof fetch);
 assert.deepEqual(await response(json({request_id:id,sha256:sha,replayed:true},200)),{receipt:{requestId:id,sha256:sha,replayed:true}});
 assert.deepEqual(await response(json({request_id:id,sha256:'0'.repeat(64),replayed:false})),{error:'response'});
 assert.deepEqual(await response(json({request_id:id,sha256:sha,replayed:false,other:'unexpected'})),{error:'response'});
 assert.deepEqual(await response(json({request_id:id,sha256:sha,replayed:false},200)),{error:'response'});
 assert.deepEqual(await response(new Response(key.repeat(500),{status:201,headers:{'content-type':'application/json'}})),{error:'response'});
 for(const [status,error] of [[401,'auth'],[403,'auth'],[409,'conflict'],[413,'large'],[422,'invalid'],[429,'busy'],[503,'rejected']] as const)assert.deepEqual(await response(new Response(key,{status})),{error});
 assert.deepEqual(await sendEskizManifest(config,bytes,(async()=>{throw new Error(key);}) as typeof fetch),{error:'unknown'});
});
test('Actual public order and admin ZIP: explicit submit, exact frozen retry after restart, local mock only',async t=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-eskiz-')),adminToken='fixture-admin-token-123',admin={'x-admin-token':adminToken};let a!:ReturnType<typeof createApp>,server!:ReturnType<ReturnType<typeof createApp>['app']['listen']>;
 const requestId=randomUUID(),received:Buffer[]=[];let calls=0,webhooks=0,redirectHits=0,mode:'lost'|'replay'|'redirect'='lost',expectedKey=key;
 const mock=createServer(async(req,res)=>{
  if(req.url==='/generic'){webhooks++;for await(const _ of req){};res.end('{}');return;}
  if(req.url==='/steal'){redirectHits++;res.end('bad');return;}
  assert.equal(req.url,'/api/v1/constructor/intake');assert.equal(req.method,'POST');assert.equal(req.headers.authorization,'Bearer '+expectedKey);
  const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const body=JSON.parse(Buffer.concat(chunks).toString());const bytes=Buffer.from(body.manifest_base64,'base64');assert.equal(body.sha256,digest(bytes));received.push(bytes);calls++;
  if(mode==='redirect'){res.writeHead(302,{Location:'/steal'});res.end();return;}
  if(mode==='lost'){res.destroy();return;} // Server received source but acknowledgement was lost.
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({request_id:requestId,sha256:body.sha256,replayed:true}));
 });mock.listen(0,'127.0.0.1');await once(mock,'listening');const local='http://127.0.0.1:'+(mock.address() as AddressInfo).port;
 const localFetch=(async(url:unknown,init:RequestInit)=>{assert.equal(url,origin+'/api/v1/constructor/intake');assert.equal(init.redirect,'error');return fetch(local+'/api/v1/constructor/intake',init);}) as typeof fetch;
 let base='';async function start(cfg?:EskizIntakeConfig){a=createApp({dataDir,adminToken,eskizIntake:cfg,eskizFetch:localFetch,orderWebhook:{url:local+'/generic'}});server=a.app.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+(server.address() as AddressInfo).port;}
 function stop(){server.close();a.close();}
 t.after(()=>{try{stop();}catch{}mock.close();fs.rmSync(dataDir,{recursive:true,force:true});});await start(config);
 const get=(url:string,options:RequestInit={})=>fetch(base+url,options),send=(url:string,body:unknown,asAdmin=false,method='POST',extra={})=>get(url,{method,headers:{'content-type':'application/json',...(asAdmin?admin:{}),...extra},body:JSON.stringify(body)});
 async function payload<T=any>(r:Response,status=200):Promise<T>{const x=await r.json();assert.equal(r.status,status,JSON.stringify(x));assert(!JSON.stringify(x).includes(key));return x;}
 const model=randomUUID()+'.glb',pieceId=randomUUID(),at='2026-01-01T00:00:00.000Z';fs.writeFileSync(path.join(a.db.uploadsDir,model),toteGlb());
 const product:Product={id:randomUUID(),name:'Тестовая футболка',status:'draft',version:0,patternId:'',createdAt:at,updatedAt:at,pieces:[{id:pieceId,name:'Перед',side:'front',glbKey:'front',width:300,height:360,contour:[[0,0],[300,0],[300,360],[0,360]],centerlineX:150,necklineY:0}],sizes:[{name:'M',scale:1}],baseSize:'M',colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:a.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[500,450,400,350],glbUrl:'/uploads/'+model,glbBindings:[{mesh:'tote_front',role:'print',pieceId}]};
 a.db.insertProduct(product);const published=a.db.publishProduct(product,at);
 const layer:Layer={id:'fixture-layer',type:'text',text:'Merch',pieceId,cx:100,cy:100,width:40,height:30,rotation:0,visible:true};
 const project={productId:published.id,size:'M',quantity:2,color:'#ffffff',layers:[layer]},customer={name:'Synthetic customer',phone:'+79001234567',comment:'Synthetic private comment'};
 const single=await payload(await send('/api/projects',project),201),legacy=await payload(await send('/api/projects/'+single.project.id+'/order',customer),201);
 const draft=await payload<MultiOrderDraftResponse>(await send('/api/order-drafts',{items:[{id:randomUUID(),project},{id:randomUUID(),project:{...project,quantity:3}}]}),201);
 const submitted=await payload(await send('/api/order-drafts/'+draft.id+'/order',{...customer,revision:draft.revision,safeMargins:Object.fromEntries(draft.items.map(i=>[i.id,i.project.safeMarginMm]))}),201),id=submitted.orderId;
 const frozenOrder=a.db.getStoredOrderSnapshot(id);assert.equal(webhooks,2,'Existing webhook still acts separately');assert.equal(calls,0,'Public submission does not send externally');
 const url='/api/admin/orders/'+id+'/eskiz-intake';
 const list=await payload(await get('/api/admin/orders',{headers:admin}));assert.equal(list.find((o:any)=>o.id===id).eskizIntake.state,'none');
 await payload(await send(url,{confirm:true}),401);await payload(await send(url,{confirm:false},true),400);await payload(await send(url,{confirm:true,origin:'https://wrong.example'},true),400);await payload(await send(url,{confirm:true},true,'POST',{'sec-fetch-site':'cross-site'}),403);
 await payload(await send('/api/admin/orders/'+legacy.orderId+'/eskiz-intake',{confirm:true},true),422);assert.equal(calls,0);
 const archiveResponse=await get('/api/admin/orders/'+id+'/export',{headers:admin});assert.equal(archiveResponse.status,200);const zip=await JSZip.loadAsync(await archiveResponse.arrayBuffer()),manifest=await zip.file('manifest.json')!.async('nodebuffer');
 assert(!manifest.includes(Buffer.from(customer.comment)));assert(!manifest.includes(Buffer.from(customer.phone)));
 const attempts=await Promise.all([send(url,{confirm:true},true),send(url,{confirm:true},true)]);assert.deepEqual(attempts.map(r=>r.status).sort(),[409,502]);const failed=await payload(attempts.find(r=>r.status===502)!,502);assert.equal(failed.eskizIntake.state,'failed');assert.deepEqual(received[0],manifest);assert.equal(calls,1);
 const pinned=a.db.db.prepare('SELECT * FROM eskiz_intake_deliveries WHERE order_id=?').get(id) as any;assert.deepEqual(pinned.manifest,manifest);assert.equal(pinned.sha256,digest(manifest));assert.throws(()=>a.db.db.prepare('UPDATE eskiz_intake_deliveries SET manifest=? WHERE order_id=?').run(Buffer.from('tamper'),id),/immutable/);
 // Reconfiguration is not permission to leak an old pinned manifest to a different ERP or source.
 stop();await start({...config,sourceLabel:'different-source'});await payload(await send(url,{confirm:true},true),409);assert.equal(calls,1);
 stop();await start(undefined);await payload(await send(url,{confirm:true},true),409);assert.equal(calls,1);
 mode='redirect';expectedKey='psc_agent_'+ 'B'.repeat(43);stop();await start({...config,key:expectedKey});
 await payload(await send(url,{confirm:true},true),502);assert.equal(calls,2);assert.equal(redirectHits,0);assert.deepEqual(received[1],manifest);
 mode='replay';const result=await payload(await send(url,{confirm:true},true));assert.equal(result.eskizIntake.state,'sent');assert.equal(result.eskizIntake.requestId,requestId);assert.equal(result.eskizIntake.attempts,3);assert.deepEqual(received[2],manifest);assert.equal(calls,3);
 assert.equal((await payload(await send(url,{confirm:true},true))).eskizIntake.requestId,requestId);assert.equal(calls,3,'Acknowledged receipt does not resend');
 assert.deepEqual(a.db.getStoredOrderSnapshot(id),frozenOrder);assert.equal(a.db.listOrders().length,2);assert.equal(a.db.getOrder(id)?.webhook,'sent');assert.equal(a.db.getOrder(id)?.status,'new');assert.equal(webhooks,2);
 const adminReceipt=await payload(await get('/api/admin/orders/'+id,{headers:admin}));assert.equal(adminReceipt.eskizIntake.state,'sent');assert(!JSON.stringify(adminReceipt).includes(expectedKey));assert(!('manifest' in adminReceipt.eskizIntake));
});
