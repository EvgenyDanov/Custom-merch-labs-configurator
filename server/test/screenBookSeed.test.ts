import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {Db} from '../lib/db';
import {BASE_SCREEN_BOOK_FILES,seedScreenBooks} from '../lib/screenBookSeed';
import {getScreenSettings,saveScreenSettings,SCREEN_SETTINGS_KEY} from '../lib/screenQuote';
import {createApp} from '../app';
import {defaultScreenSettings} from '../../shared/screenSettings';
const u16=(n:number)=>{const b=Buffer.alloc(2);b.writeUInt16BE(n);return b;};
const str=(s:string)=>{const b=Buffer.alloc(4);b.writeUInt32BE(s.length);return Buffer.concat([b,Buffer.from(s,'utf16le').swap16()]);};
const fixture=(name:string)=>Buffer.concat([Buffer.from('8BCB'),u16(1),u16(3002),str('TEST'),str(''),str(''),str('TEST'),u16(1),u16(7),u16(1),u16(7),str(name),Buffer.from('TEST  '),Buffer.from([128,128,128]),Buffer.from('spflspot')]);
function temp(t:import('node:test').TestContext){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-book-seed-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
function put(dir:string,index:number,bytes=fixture('TEST '+index)){const folder=path.join(dir,'screen-books');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,BASE_SCREEN_BOOK_FILES[index]),bytes);}
test('Startup auto-imports four base files, only Solid Coated active, preserves settings and never exposes books',async t=>{
  const dir=temp(t);for(let i=0;i<4;i++)put(dir,i);const ctx=createApp({dataDir:dir,adminToken:'screen-seed-test-token'});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');try{
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;const settings=await (await fetch(base+'/api/admin/screen-printing',{headers:{'x-admin-token':'screen-seed-test-token'}})).json();assert.equal(settings.settings.bookName,'PANTONE Solid Coated-V4');assert.equal(settings.settings.book.length,1);assert.equal(settings.settings.enabled,false);assert.equal(settings.settings.savedBooks.length,3);assert.equal(settings.settings.savedBooks[1].referenceOnly,true);const publicSettings=await (await fetch(base+'/api/screen-printing')).json();assert.equal(publicSettings.book,undefined);assert.equal(publicSettings.savedBooks,undefined);assert.equal(publicSettings.enabled,true);assert.equal((await fetch(base+'/screen-books/'+encodeURIComponent(BASE_SCREEN_BOOK_FILES[0]))).status,404);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));ctx.close();}
});
test('Seed is idempotent and keeps administrator edits, deleted books, tariffs and active book',t=>{
  const dir=temp(t);put(dir,0);put(dir,1);const db=new Db(dir);try{
    assert.equal(seedScreenBooks(db).length,2);const settings=getScreenSettings(db);settings.book=[{name:'Custom',hex:'#00ff00'}];settings.bookName='My book';settings.savedBooks=[];settings.hoodieMultiplier=2;settings.enabled=true;saveScreenSettings(db,settings);
    put(dir,2);assert.equal(seedScreenBooks(db).length,1);let after=getScreenSettings(db);assert.equal(after.bookName,'My book');assert.equal(after.book[0].name,'Custom');assert.equal(after.hoodieMultiplier,2);assert.equal(after.enabled,true);assert.equal(after.savedBooks?.length,1);
    assert.equal(seedScreenBooks(db).length,0);after=getScreenSettings(db);assert.ok(!after.savedBooks?.some(b=>b.name.includes('Uncoated')));assert.ok(!after.savedBooks?.some(b=>b.name==='PANTONE Solid Coated-V4'));
  }finally{db.close();}
});
test('Seed tolerates absent and damaged files and preserves corrupt saved settings',t=>{
  const dir=temp(t);const db=new Db(dir);try{
    assert.deepEqual(seedScreenBooks(db),[]);assert.equal(db.getSetting(SCREEN_SETTINGS_KEY),null);
    put(dir,0,Buffer.from('invalid'));put(dir,2);const warnings:string[]=[];assert.equal(seedScreenBooks(db,m=>warnings.push(m)).length,1);assert.equal(warnings.length,1);assert.equal(getScreenSettings(db).book.length,0);put(dir,0);assert.equal(seedScreenBooks(db).length,1);assert.equal(getScreenSettings(db).bookName,'PANTONE Solid Coated-V4');
    db.setSetting(SCREEN_SETTINGS_KEY,'broken');put(dir,1);assert.equal(seedScreenBooks(db,()=>{}).length,0);assert.equal(db.getSetting(SCREEN_SETTINGS_KEY),'broken');
  }finally{db.close();}
});
test('Existing same-named manually edited book is not overwritten or reintroduced',t=>{
  const dir=temp(t);put(dir,0);const db=new Db(dir);try{
    saveScreenSettings(db,{...defaultScreenSettings(),bookName:'PANTONE Solid Coated-V4',book:[{name:'My variant',hex:'#556677'}]});assert.equal(seedScreenBooks(db).length,0);assert.equal(getScreenSettings(db).book[0].name,'My variant');saveScreenSettings(db,defaultScreenSettings());assert.deepEqual(seedScreenBooks(db),[]);assert.equal(getScreenSettings(db).book.length,0);
  }finally{db.close();}
});
