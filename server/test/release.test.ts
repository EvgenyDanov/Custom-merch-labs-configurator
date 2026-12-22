import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createApp } from '../app';
import { listener } from '../lib/listener';
import { defaultSeo } from '../../shared/seo';
import { pageHtml, seoSettings } from '../lib/seo';

const host='127.0.0.1';
const headers={'x-admin-token':'temporary-admin-key','content-type':'application/json'};
async function freePort() {
  const probe=net.createServer().listen(0,host);
  await once(probe,'listening');
  const {port}=probe.address() as net.AddressInfo;
  probe.close();
  await once(probe,'close');
  return port;
}

async function instance(t:import('node:test').TestContext, publicUrl?:string) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-'));
  const network=listener(dataDir,host,await freePort());
  const ctx=createApp({dataDir,network,adminToken:headers['x-admin-token'],publicUrl});
  t.after(()=>{network.close();ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await network.bind(ctx.app,network.current());
  const get=(url:string,init?:RequestInit)=>fetch('http://'+host+':'+network.current()+url,init);
  const put=(url:string,value:unknown)=>get('/api/admin/'+url,{method:'PUT',headers,body:JSON.stringify(value)});
  return {network,dataDir,get,put,db:ctx.db};
}

test('Два экземпляра, отказ при конфликте, сохранение порта при повторном запуске',async t=>{
  const a=await instance(t), b=await instance(t);
  const old=a.network.current();
  assert.equal((await a.get('/api/admin/port')).status,401);
  assert.equal((await a.put('port',{port:80})).status,400);
  assert.equal((await a.put('port',{port:b.network.current()})).status,409);
  assert.equal(a.network.current(),old);
  const port=await freePort();
  assert.equal((await a.put('port',{port})).status,200);
  assert.deepEqual(await (await a.get('/api/admin/port',{headers:{...headers,connection:'close'}})).json(),{port});
  assert.equal(listener(a.dataDir,host,old).current(),port);
  assert.ok(!fs.existsSync(path.join(b.dataDir,'port')));
  assert.equal((await b.get('/api/health')).status,200);
  assert.equal((await b.put('port',{port:old})).status,200);
  assert.equal((await b.get('/api/health')).status,200);
  a.network.close();
  const restarted=listener(a.dataDir,host,old);
  t.after(()=>{restarted.close();});
  await restarted.bind((_req,res)=>res.end('restarted'),restarted.current());
  assert.equal(await (await a.get('/')).text(),'restarted');
});

test('Индексация привязана к домену, метатеги экранированы, внутренние страницы закрыты',async t=>{
  const origin='https://merch.example.org';
  const a=await instance(t,origin);
  const seo={...defaultSeo,indexing:true,title:'</title><script>1</script>',google:'abc-123'};
  assert.equal((await a.get('/sitemap.xml')).status,404);
  assert.equal((await a.get('/api/admin/seo')).status,401);
  assert.equal((await a.put('seo',{...seo,image:'javascript:alert()'})).status,400);
  assert.equal((await a.put('seo',seo)).status,200);
  assert.equal(seoSettings(a.db,'https://other.example.org').indexing,false);
  assert.match(await (await a.get('/robots.txt')).text(),/Sitemap: https:\/\/merch.example.org\/sitemap.xml/);
  assert.match(await (await a.get('/sitemap.xml')).text(),/<loc>https:\/\/merch.example.org\/<\/loc>/);
  const home=await a.get('/');
  const html=home.ok?await home.text():pageHtml('<title></title>',seoSettings(a.db,origin));
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/google-site-verification/);
  assert.match(html,/content="index,follow"/);
  assert.match((await a.get('/admin.html')).headers.get('x-robots-tag')!,/noindex/);
  assert.equal((await a.put('seo',defaultSeo)).status,200);
  if(home.ok) assert.match((await a.get('/')).headers.get('x-robots-tag')!,/noindex/);
  assert.equal((await (await instance(t)).put('seo',seo)).status,400);
});

test('Заголовки безопасности, источник записи, размер JSON и проверка SVG',async t=>{
  const a=await instance(t,'https://merch.example.org');
  const resp=await a.get('/api/health');
  assert.match(resp.headers.get('cache-control')!,/no-store/);
  assert.match(resp.headers.get('content-security-policy')!,/frame-ancestors 'none'/);
  const save=(origin:string)=>a.get('/api/admin/seo',{method:'PUT',headers:{...headers,origin},body:JSON.stringify(defaultSeo)});
  assert.equal((await save('https://other.example.org')).status,403);
  assert.equal((await save(new URL(resp.url).origin)).status,200);
  assert.equal((await a.put('seo',{title:'x'.repeat(1024*1024)})).status,413);
  const body=new FormData();
  body.append('file',new Blob(['<svg width="20" height="20"><script/></svg>']),'x.svg');
  assert.equal((await a.get('/api/uploads',{method:'POST',body})).status,400);
});
