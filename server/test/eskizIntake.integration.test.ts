/** Optional cross-project test, no live endpoints or credentials. Set ESKIZ_TEST_REPO to a local
 * Eskiz checkout with constructor:intake scope and installed dependencies. The parent test creates
 * an ephemeral CA and starts a fresh Node process with NODE_EXTRA_CA_CERTS, never disables TLS. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import https from 'node:https';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import JSZip from 'jszip';
import {createApp} from '../app';
import type {Product,Layer,MultiOrderDraftResponse} from '../../shared/types';
import {DTF_NAME} from '../../shared/dtf';
import {toteGlb} from './universalFixtures';
const repo=process.env.ESKIZ_TEST_REPO;
const child=process.env.CML_ESKIZ_TLS_CHILD==='1';
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
test('Cross-project real Eskiz receiver + constructor sender over locally trusted HTTPS',{timeout:180000,skip:!repo},async()=>{
 if(!child){
  const tls=fs.mkdtempSync(path.join(os.tmpdir(),'cml-eskiz-local-ca-'));
  try{
   const openssl=(...args:string[])=>{const r=spawnSync('openssl',args,{cwd:tls,encoding:'utf8'});assert.equal(r.status,0,'Could not generate ephemeral local CA/certificate.');};
   openssl('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Ephemeral Eskiz Integration CA','-addext','basicConstraints=critical,CA:TRUE','-keyout','ca.key','-out','ca.crt');
   openssl('req','-newkey','rsa:2048','-nodes','-subj','/CN=127.0.0.1','-keyout','server.key','-out','server.csr');
   fs.writeFileSync(path.join(tls,'extensions.txt'),'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n');
   openssl('x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-days','1','-extfile','extensions.txt','-out','server.crt');
   const env={...process.env,CML_ESKIZ_TLS_CHILD:'1',CML_ESKIZ_TLS_DIR:tls,NODE_EXTRA_CA_CERTS:path.join(tls,'ca.crt')};delete (env as NodeJS.ProcessEnv).NODE_TLS_REJECT_UNAUTHORIZED;for(const k of Object.keys(env))if(k.startsWith('NODE_TEST_'))delete (env as NodeJS.ProcessEnv)[k];
   const r=spawnSync(process.execPath,['--import','tsx','--test',fileURLToPath(import.meta.url)],{env,encoding:'utf8',timeout:170000});assert.equal(r.status,0,(r.stdout||'')+'\n'+(r.stderr||''));assert.match(r.stdout,/Real TLS bridge:/,'The actual child integration did not execute.');
   console.log(r.stdout.trim());return;
  }finally{fs.rmSync(tls,{recursive:true,force:true});}
 }
 assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');assert(process.env.NODE_EXTRA_CA_CERTS);
 const tls=process.env.CML_ESKIZ_TLS_DIR!,temp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-eskiz-cross-')),dest=path.join(temp,'erp'),dataDir=path.join(temp,'constructor');
 const {createHttpTestServer}=await import(pathToFileURL(path.resolve(repo!,'test/helpers/http-test-server.mjs')).href) as any;
 const receiver=await createHttpTestServer();let erpDb:DatabaseSync|undefined,control:DatabaseSync|undefined,bridge:https.Server|undefined,constructor:ReturnType<typeof createApp>|undefined,appServer:http.Server|undefined;
 try{
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(receiver.port)],{cwd:repo,encoding:'utf8',timeout:90000});assert.equal(prepared.status,0,'ERP synthetic demo preparation failed.');
  const env=JSON.parse(fs.readFileSync(path.join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';control=new DatabaseSync(path.join(dest,'data/control.db'));erpDb=new DatabaseSync(path.join(dest,'data/tenants',fs.readdirSync(path.join(dest,'data/tenants'))[0],'eskiz.db'));erpDb.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;UPDATE automations SET enabled=0');
  const member=control.prepare('SELECT * FROM members LIMIT 1').get() as any,managerId=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,'Synthetic bridge manager','cross-fixture@example.test',member.password_hash,'manager','active').lastInsertRowid),cookie='psc_session=fixture-cross-bridge-manager';
  control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,datetime(\'now\',\'+1 hour\'))').run(cookie.slice('psc_session='.length),member.tenant_id,managerId);
  const tables=['jobs','contacts','estimates','invoices','payments','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_jobs','production_tasks','production_demands','spec_revisions','spec_revision_events'];
  const business=()=>JSON.stringify(tables.map(t=>erpDb!.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())),before=business();
  await receiver.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});
  const provision=await fetch(receiver.base+'/api/developers/agents',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({name:'labs-cross-fixture',scopes:['constructor:intake'],expires_days:7})});assert.equal(provision.status,201);const cred=await provision.json() as {token:string};assert(/^psc_agent_[A-Za-z0-9_-]{43}$/.test(cred.token));
  let requests=0;const actualStatuses:number[]=[];
  bridge=https.createServer({key:fs.readFileSync(path.join(tls,'server.key')),cert:fs.readFileSync(path.join(tls,'server.crt'))},(req,res)=>{
   if(req.method!=='POST'||req.url!=='/api/v1/constructor/intake'){res.writeHead(404).end();return;}
   requests++;
   // TLS terminator only; actual Eskiz service receives the same body and bearer.
   const upstream=http.request(receiver.base+req.url,{method:'POST',headers:{'Content-Type':req.headers['content-type']||'',Authorization:req.headers.authorization||'',...(req.headers['content-length']?{'Content-Length':req.headers['content-length']}:{})}},reply=>{
    const status=reply.statusCode||500;actualStatuses.push(status);const chunks:Buffer[]=[];reply.on('data',v=>chunks.push(Buffer.from(v)));reply.on('end',()=>{
     if(requests===1&&status===201){res.destroy();return;} // commit happened; TLS acknowledgement lost
     res.writeHead(status,{'Content-Type':reply.headers['content-type']||'application/json'});res.end(Buffer.concat(chunks));
    });
   });upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);
  });bridge.listen(0,'127.0.0.1');await once(bridge,'listening');const origin='https://127.0.0.1:'+(bridge.address() as AddressInfo).port;
  const adminToken='synthetic-cross-constructor-admin',admin={'x-admin-token':adminToken};constructor=createApp({dataDir,adminToken,eskizIntake:{origin,sourceLabel:'labs-cross-fixture',key:cred.token}});appServer=constructor.app.listen(0,'127.0.0.1');await once(appServer,'listening');const base='http://127.0.0.1:'+(appServer.address() as AddressInfo).port;
  const get=(url:string,options:RequestInit={})=>fetch(base+url,options),send=(url:string,body:unknown,asAdmin=false)=>get(url,{method:'POST',headers:{'content-type':'application/json',...(asAdmin?admin:{})},body:JSON.stringify(body)});
  const payload=async(r:Response,status=200)=>{const b=await r.json();assert.equal(r.status,status,'Constructor local HTTP action failed: '+(b?.error||''));assert(!JSON.stringify(b).includes(cred.token));return b;};
  const model=randomUUID()+'.glb',pieceId=randomUUID(),at='2026-01-01T00:00:00.000Z';fs.writeFileSync(path.join(constructor.db.uploadsDir,model),toteGlb());
  const product:Product={id:randomUUID(),name:'Тестовая футболка для ЭСКИЗ',status:'draft',version:0,patternId:'',createdAt:at,updatedAt:at,pieces:[{id:pieceId,name:'Перед',side:'front',glbKey:'front',width:300,height:360,contour:[[0,0],[300,0],[300,360],[0,360]],centerlineX:150,necklineY:0}],sizes:[{name:'M',scale:1}],baseSize:'M',colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:constructor.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[500,450,400,350],glbUrl:'/uploads/'+model,glbBindings:[{mesh:'tote_front',role:'print',pieceId}]};
  constructor.db.insertProduct(product);const prod=constructor.db.publishProduct(product,at),layer:Layer={id:'fixture-layer',type:'text',text:'Merch',pieceId,cx:100,cy:100,width:40,height:30,rotation:0,visible:true},project={productId:prod.id,size:'M',quantity:2,color:'#ffffff',layers:[layer]};
  const draft=await payload(await send('/api/order-drafts',{items:[{id:randomUUID(),project},{id:randomUUID(),project:{...project,quantity:3}}]}),201) as MultiOrderDraftResponse;
  const order=await payload(await send('/api/order-drafts/'+draft.id+'/order',{name:'Only synthetic',phone:'+79001234567',revision:draft.revision,safeMargins:Object.fromEntries(draft.items.map(i=>[i.id,i.project.safeMarginMm]))}),201),id=order.orderId;
  assert.equal(requests,0);const zipR=await get('/api/admin/orders/'+id+'/export',{headers:admin});assert.equal(zipR.status,200);const zip=await JSZip.loadAsync(await zipR.arrayBuffer()),manifest=await zip.file('manifest.json')!.async('nodebuffer');
  const url='/api/admin/orders/'+id+'/eskiz-intake',failed=await payload(await send(url,{confirm:true},true),502);assert.equal(failed.eskizIntake.state,'failed');assert.deepEqual(actualStatuses,[201]);
  const received=erpDb.prepare('SELECT uid,source_label,source_bytes FROM constructor_intake_requests').all() as any[];assert.equal(received.length,1);assert.equal(received[0].source_label,'labs-cross-fixture');assert.deepEqual(Buffer.from(received[0].source_bytes),manifest);
  const success=await payload(await send(url,{confirm:true},true));assert.equal(success.eskizIntake.state,'sent');assert.equal(success.eskizIntake.requestId,received[0].uid);assert.equal(success.eskizIntake.sha256,sha(manifest));assert.deepEqual(actualStatuses,[201,200]);
  await payload(await send(url,{confirm:true},true));assert.equal(requests,2);
  const queue=await fetch(receiver.base+'/api/integrations/constructor/intake',{headers:{Cookie:cookie}});assert.equal(queue.status,200);const listed=await queue.json() as any;assert.equal(listed.items.length,1);assert.equal(listed.items[0].uid,received[0].uid);assert.equal(listed.items[0].state,'pending');assert.equal(listed.items[0].eskiz_order_id,null);
  assert.equal(business(),before,'ERP connector changes only the incoming request and audit, not business records.');assert.equal(constructor.db.getOrder(id)?.status,'new');console.log('Real TLS bridge: constructor ZIP root → actual scoped Eskiz endpoint 201 (ack lost) → identical retry 200, one pending request, no order/finance/stock writes; TLS verified with ephemeral CA.');
 }finally{appServer?.close();constructor?.close();bridge?.close();erpDb?.close();control?.close();await receiver.close();fs.rmSync(temp,{recursive:true,force:true});}
});
