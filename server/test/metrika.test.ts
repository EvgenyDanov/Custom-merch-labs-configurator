import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {parseMetrikaCounterId} from '../../shared/counterSettings';
import {metrikaPageUrl} from '../../web/src/metrika';
import {metrikaPage, metrikaSettings} from '../lib/metrika';
import {webCsp} from '../lib/guards';

const token='only-test-metrika-token';
test('Метрика: валидация номера, безопасный URL и оформление CSP',()=>{
  assert.equal(parseMetrikaCounterId(' 12345678 '),'12345678');
  assert.equal(parseMetrikaCounterId(''),'');
  for(const raw of [null,undefined,1234,'0','001','1e8','-1','1.2','123abc','9007199254740992','123"><script>','1 2'])
    assert.equal(parseMetrikaCounterId(raw),null);
  const template='<html><head><title>demo</title></head><body></body></html>';
  assert.equal(metrikaPage(template,{counterId:''}),template);
  assert.equal(metrikaPage(template,{counterId:'"><script>'}),template);
  assert.match(metrikaPage(template,{counterId:'12345678'}),/<meta name="cml-metrika-counter" content="12345678">/);
  assert.equal(metrikaPageUrl('https://labs.example.org/?utm_source=ads&secret=private&yclid=123#p=secret-id'),
    'https://labs.example.org/?utm_source=ads&yclid=123');
  assert.match(webCsp(true),/script-src 'self' https:\/\/mc\.yandex\.ru/);
  assert.match(webCsp(true),/frame-ancestors 'none'/);
  assert.doesNotMatch(webCsp(true),/unsafe-eval|webvisor|frame-ancestors [^;]*yandex/);
  assert.doesNotMatch(webCsp(),/yandex/);
});

test('Метрика: авторизация, сохранение, отключение и изоляция от админки',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-metrika-'));
  const instance=createApp({dataDir,adminToken:token});
  const server=instance.app.listen(0,'127.0.0.1');
  t.after(()=>{server.close();instance.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const endpoint=base+'/api/admin/metrika';
  const headers={'x-admin-token':token,'content-type':'application/json'};
  const get=()=>fetch(endpoint,{headers});
  const put=(value:unknown,h:Record<string,string>=headers)=>fetch(endpoint,{method:'PUT',headers:h,body:JSON.stringify(value)});
  assert.equal((await fetch(endpoint)).status,401);
  assert.equal((await put({counterId:'12345678'},{'content-type':'application/json'})).status,401);
  const initial=await get();
  assert.match(initial.headers.get('cache-control')!,/no-store/);
  assert.deepEqual(await initial.json(),{counterId:''});
  const home=await fetch(base+'/');
  const built=home.ok;
  if(built) {
    assert.equal(home.headers.get('content-security-policy'),webCsp());
    const html=await home.text();
    assert.doesNotMatch(html,/cml-metrika-counter|\/assets\/metrika-/);
  }
  assert.equal((await put({counterId:' 12345678 '})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:'12345678'});
  for(const value of [{},{counterId:12345678},{counterId:'javascript:alert(1)'},{counterId:'0'},{counterId:null}]) {
    assert.equal((await put(value)).status,400);
    assert.deepEqual(await (await get()).json(),{counterId:'12345678'});
  }
  const restart=createApp({dataDir,adminToken:token});
  try {assert.deepEqual(metrikaSettings(restart.db),{counterId:'12345678'});} finally {restart.close();}
  if(built) {
    const next=await fetch(base+'/');
    assert.equal(next.headers.get('content-security-policy'),webCsp(true));
    assert.match(await next.text(),/<meta name="cml-metrika-counter" content="12345678">/);
    const admin=await fetch(base+'/admin.html');
    assert.equal(admin.status,200);
    assert.equal(admin.headers.get('content-security-policy'),webCsp());
    assert.doesNotMatch(await admin.text(),/cml-metrika-counter/);
  }
  assert.equal((await fetch(base+'/api/branding')).headers.get('content-security-policy'),webCsp());
  assert.equal((await put({counterId:''})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:''});
  if(built) {
    const disabled=await fetch(base+'/');
    assert.equal(disabled.headers.get('content-security-policy'),webCsp());
    assert.doesNotMatch(await disabled.text(),/cml-metrika-counter/);
  }
  instance.db.setSetting('metrika-counter-id','"><script>alert(1)</script>');
  assert.deepEqual(await (await get()).json(),{counterId:''});
});
