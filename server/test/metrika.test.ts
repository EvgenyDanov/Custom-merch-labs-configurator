import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {createConnection, type AddressInfo} from 'node:net';
import {createApp} from '../app';
import {parseMetrikaCounterId} from '../../shared/counterSettings';
import {metrikaPageUrl} from '../../web/src/metrika';
import {metrikaPage, metrikaSettings} from '../lib/metrika';
import {webCsp} from '../lib/guards';

const token='only-test-metrika-token';

// Include status line, every HTTP header, CRLFs and the terminating blank line;
// proxy_buffer_size applies to the whole upstream header, not just CSP.
async function rawResponseHeader(port:number,method:'GET'|'HEAD',extra=''):Promise<Buffer>{
  const socket=createConnection({host:'127.0.0.1',port});
  const chunks:Buffer[]=[];
  socket.setTimeout(5000,()=>socket.destroy(new Error('HTTP header timeout')));
  socket.on('data',chunk=>chunks.push(Buffer.from(chunk)));
  socket.write(method+' / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n'+extra+'\r\n');
  try {
    await once(socket,'end');
    const data=Buffer.concat(chunks);
    const end=data.indexOf('\r\n\r\n');
    assert.ok(end>=0,'complete HTTP response header');
    return data.subarray(0,end+4);
  } finally {socket.destroy();}
}
test('Метрика: валидация номера, безопасный URL и оформление CSP',()=>{
  assert.equal(parseMetrikaCounterId(' 12345678 '),'12345678');
  assert.equal(parseMetrikaCounterId(''),'');
  for(const raw of [null,undefined,1234,'0','001','1e8','-1','1.2','123abc','9007199254740992','123"><script>','1 2'])
    assert.equal(parseMetrikaCounterId(raw),null);
  const template='<html><head><title>demo</title></head><body></body></html>';
  assert.equal(metrikaPage(template,{counterId:'',webvisor:false}),template);
  assert.equal(metrikaPage(template,{counterId:'"><script>',webvisor:false}),template);
  assert.match(metrikaPage(template,{counterId:'12345678',webvisor:false}),/<meta name="cml-metrika-counter" content="12345678">/);
  assert.equal(metrikaPageUrl('https://labs.example.org/?utm_source=ads&secret=private&yclid=123#p=secret-id'),
    'https://labs.example.org/?utm_source=ads&yclid=123');
  assert.match(webCsp(true),/script-src 'self' https:\/\/mc\.yandex\.ru/);
  assert.match(webCsp(true),/frame-ancestors 'none'/);
  assert.doesNotMatch(webCsp(true),/unsafe-eval|webvisor|frame-ancestors [^;]*yandex/);
  assert.doesNotMatch(webCsp(),/yandex/);
  const csp=webCsp(true,true);
  assert.match(csp,/frame-ancestors https:\/\/metrika\.yandex\.ru/);
  assert.match(csp,/frame-src 'self' blob: https:\/\/mc\.yandex\.ru/);
  assert.match(csp,/worker-src 'self' blob:/);
  assert.doesNotMatch(csp,/(?:^|; )child-src /);
  assert.match(csp,/connect-src [^;]*wss:\/\/mc\.webvisor\.com/);
  assert.doesNotMatch(csp,/unsafe-eval|frame-ancestors \*\s/);
  assert.equal(webCsp(false,true),webCsp());
  assert.match(metrikaPage(template,{counterId:'12345678',webvisor:true}),/<meta name="cml-metrika-webvisor" content="1">/);
  assert.doesNotMatch(metrikaPage(template,{counterId:'12345678',webvisor:false}),/cml-metrika-webvisor/);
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
  assert.equal((await put({counterId:'12345678',webvisor:false},{'content-type':'application/json'})).status,401);
  const initial=await get();
  assert.match(initial.headers.get('cache-control')!,/no-store/);
  assert.deepEqual(await initial.json(),{counterId:'',webvisor:false});
  const home=await fetch(base+'/');
  const built=home.ok;
  if(built) {
    assert.equal(home.headers.get('content-security-policy'),webCsp());
    const html=await home.text();
    assert.doesNotMatch(html,/cml-metrika-counter|\/assets\/metrika-/);
  }
  assert.equal((await put({counterId:' 12345678 '})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:'12345678',webvisor:false});
  for(const value of [{},{counterId:12345678},{counterId:'javascript:alert(1)'},{counterId:'0'},{counterId:null}]) {
    assert.equal((await put(value)).status,400);
    assert.deepEqual(await (await get()).json(),{counterId:'12345678',webvisor:false});
  }
  const restart=createApp({dataDir,adminToken:token});
  try {assert.deepEqual(metrikaSettings(restart.db),{counterId:'12345678',webvisor:false});} finally {restart.close();}
  if(built) {
    const next=await fetch(base+'/');
    assert.equal(next.headers.get('content-security-policy'),webCsp(true));
    assert.match(await next.text(),/<meta name="cml-metrika-counter" content="12345678">/);
    const admin=await fetch(base+'/admin.html');
    assert.equal(admin.status,200);
    assert.equal(admin.headers.get('content-security-policy'),webCsp());
    assert.doesNotMatch(await admin.text(),/cml-metrika-counter/);
  }
  // Вебвизор только после явного включения; старый клиент не меняет флаг того же счётчика.
  assert.equal((await put({counterId:'12345678',webvisor:true})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:'12345678',webvisor:true});
  assert.equal((await put({counterId:'12345678',webvisor:'true'})).status,400);
  assert.equal((await put({counterId:'12345678'})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:'12345678',webvisor:true});
  const replayRestart=createApp({dataDir,adminToken:token});
  try {assert.deepEqual(metrikaSettings(replayRestart.db),{counterId:'12345678',webvisor:true});} finally {replayRestart.close();}
  if(built){
    const replay=await fetch(base+'/');
    assert.equal(replay.headers.get('content-security-policy'),webCsp(true,true));
    assert.equal(replay.headers.get('x-frame-options'),null);
    const port=(server.address() as AddressInfo).port;
    for(const method of ['GET','HEAD'] as const){
      const raw=await rawResponseHeader(port,method);
      assert.match(raw.toString(),/^HTTP\/1\.1 200 /);
      assert.ok(raw.length<=3800,'Webvisor upstream headers must fit a 4 KiB Nginx buffer with room to spare: '+raw.length);
    }
    const cached=await rawResponseHeader(port,'GET','If-None-Match: '+replay.headers.get('etag')+'\r\n');
    assert.match(cached.toString(),/^HTTP\/1\.1 304 /);
    assert.ok(cached.length<=3800,'conditional response header: '+cached.length);
    assert.match(await replay.text(),/<meta name="cml-metrika-webvisor" content="1">/);
    const admin=await fetch(base+'/admin.html');
    assert.equal(admin.headers.get('x-frame-options'),'DENY');
    assert.equal(admin.headers.get('content-security-policy'),webCsp());
  }
  const branding=await fetch(base+'/api/branding');
  assert.equal(branding.headers.get('content-security-policy'),webCsp());
  assert.equal(branding.headers.get('x-frame-options'),'DENY');
  assert.equal((await put({counterId:'87654321'})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:'87654321',webvisor:false});
  assert.equal((await put({counterId:'87654321',webvisor:true})).status,200);
  assert.equal((await put({counterId:'',webvisor:false})).status,200);
  assert.deepEqual(await (await get()).json(),{counterId:'',webvisor:false});
  if(built) {
    const disabled=await fetch(base+'/');
    assert.equal(disabled.headers.get('content-security-policy'),webCsp());
    assert.doesNotMatch(await disabled.text(),/cml-metrika-counter/);
  }
  instance.db.setSetting('metrika-counter-id','"><script>alert(1)</script>');
  assert.deepEqual(await (await get()).json(),{counterId:'',webvisor:false});
});
