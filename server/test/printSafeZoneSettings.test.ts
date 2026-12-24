import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app';
import { defaultBranding } from '../../shared/branding';
import { DEFAULT_PRINT_SAFE_ZONE_SETTINGS, normalizePrintSafeZoneSettings } from '../../shared/printSafeZoneSettings';

const TOKEN='test-token-123456';
const admin={'x-admin-token':TOKEN,'content-type':'application/json'};
const settingsUrl='/api/admin/print-safe-zone';
function startServer() {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'labs-zone-settings-'));
  const {app,db,close}=createApp({dataDir,adminToken:TOKEN});
  const server=app.listen(0);
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {base,db,close:()=>{server.close();close();fs.rmSync(dataDir,{recursive:true,force:true});}};
}
const settings={safeMarginMm:16,safeZoneColor:'#ab0123',safeZoneMessage:'Check the seam.',safeZoneSeconds:7};
const request=(base:string,json:unknown,url=settingsUrl)=>fetch(base+url,{method:'PUT',headers:admin,body:JSON.stringify(json)});
const read=(base:string)=>fetch(base+'/api/branding').then(r=>r.json());

test('safe zone settings: legacy defaults, auth, validation and independent editing',async t=>{
  const s=startServer();t.after(s.close);
  const {safeZoneColor,safeZoneMessage,safeZoneSeconds,...legacy}=defaultBranding;
  s.db.setSetting('branding',JSON.stringify({...legacy,title:'Local title',appearance:'bento',offerUrl:'https://example.org/offer',safeMarginMm:12}));
  assert.deepEqual(normalizePrintSafeZoneSettings(await read(s.base)),{...DEFAULT_PRINT_SAFE_ZONE_SETTINGS,safeMarginMm:12});
  assert.equal((await fetch(s.base+settingsUrl,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(settings)})).status,401);
  for (const patch of [
    {safeMarginMm:-1},{safeMarginMm:51},{safeMarginMm:1.5},
    {safeZoneColor:'red'},{safeZoneColor:'#123'},{safeZoneMessage:' '},{safeZoneMessage:'x'.repeat(201)},
    {safeZoneSeconds:0},{safeZoneSeconds:31},{safeZoneSeconds:1.5},
  ]) assert.equal((await request(s.base,{...settings,...patch})).status,400,JSON.stringify(patch));
  assert.equal((await request(s.base,{safeMarginMm:12})).status,400);
  assert.deepEqual(normalizePrintSafeZoneSettings(await read(s.base)),{...DEFAULT_PRINT_SAFE_ZONE_SETTINGS,safeMarginMm:12});
  const valid=await request(s.base,{...settings,safeZoneColor:'#AB0123',safeZoneMessage:'  Check the seam.  '});
  assert.equal(valid.status,200);
  const result=await valid.json();
  assert.deepEqual(normalizePrintSafeZoneSettings(result),settings);
  assert.equal(result.title,'Local title');
  assert.equal(result.appearance,'bento');
  assert.equal(result.offerUrl,'https://example.org/offer');
  assert.equal((await request(s.base,{title:'Changed title',subtitle:result.subtitle},'/api/admin/branding')).status,200);
  assert.deepEqual(normalizePrintSafeZoneSettings(await read(s.base)),settings);
  assert.equal((await request(s.base,{title:'Changed title',subtitle:result.subtitle,safeMarginMm:0},'/api/admin/branding')).status,200);
  const final=await read(s.base);
  assert.equal(final.title,'Changed title');
  assert.deepEqual(normalizePrintSafeZoneSettings(final),{...settings,safeMarginMm:0});
});

test('safe zone settings roundtrip with catalog transfer; excluded settings are unchanged', async t=>{
  const src=startServer(),dst=startServer();t.after(()=>{src.close();dst.close();});
  assert.equal((await request(src.base,settings)).status,200);
  const original={...settings,safeZoneColor:'#123456',safeZoneSeconds:2};
  assert.equal((await request(dst.base,original)).status,200);
  const transfer='/api/admin/transfer';
  await fetch(src.base+'/api/admin/products',{method:'POST',headers:admin,body:JSON.stringify({blank:true})});
  const exported=await fetch(src.base+transfer,{headers:admin});
  assert.equal(exported.status,200);
  const form=new FormData();
  form.set('action','import');
  form.set('file',new Blob([await exported.arrayBuffer()]),'settings.cmlabs');
  const send=()=>fetch(dst.base+transfer,{method:'POST',headers:{'x-admin-token':TOKEN},body:form});
  assert.equal((await send()).status,200);
  assert.deepEqual(normalizePrintSafeZoneSettings(await read(dst.base)),original);
  form.set('settings','true');
  assert.equal((await send()).status,200);
  assert.deepEqual(normalizePrintSafeZoneSettings(await read(dst.base)),settings);
});
