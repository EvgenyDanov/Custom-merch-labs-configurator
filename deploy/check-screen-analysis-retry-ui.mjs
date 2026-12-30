/** Real constructor UI: simulate only the worker queue returning null.
 * Retry must request the same saved design through the normal server path.
 * Successful results are from the unchanged real worker.
 */
import {createApp} from '../server/app.ts';
import {ScreenQuoteEngine} from '../server/lib/screenQuote.ts';
import {defaultScreenSettings, SCREEN_NAME} from '../shared/screenSettings.ts';
import {DTF_NAME} from '../shared/dtf.ts';
import {FIXED_SIZE} from '../shared/productMode.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {randomUUID} from 'node:crypto';import {once} from 'node:events';
import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-retry-analysis-')),adminToken=randomUUID();
const original=ScreenQuoteEngine.prototype.enqueue;
let failing=true,attempts=0;
ScreenQuoteEngine.prototype.enqueue=function(...args){
 ++attempts;return failing?Promise.resolve(null):original.apply(this,args);
};
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;};
let browser;
try{
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[{name:'Red',hex:'#ff0000'},{name:'Green',hex:'#00ff00'}];
 await send('/api/admin/screen-printing',{settings},'PUT',true);
 const t0=new Date().toISOString(),piece=randomUUID();
 const p={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
 pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:320,height:300,contour:[[0,0],[320,0],[320,300],[0,300]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Тёмный',hex:'#191919',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 const canvas=createCanvas(90,40),c=canvas.getContext('2d');c.fillStyle='#ff0000';c.fillRect(0,0,45,40);c.fillStyle='#00ff00';c.fillRect(45,0,45,40);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'synthetic.png');
 const uploaded=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(uploaded.ok);const file=(await uploaded.json()).file;
 const layer={id:randomUUID(),type:'image',file,pieceId:piece,cx:165,cy:150,width:120,height:60,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
 const design={productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:60,color:'#191919',technique:SCREEN_NAME,layers:[layer]};
 const project=await send('/api/projects',design),pid=project.project.id;
 const lineId=randomUUID(),draft=await send('/api/order-drafts',{items:[{id:lineId,project:design}]});
 assert.equal(project.price,null);assert.equal(draft.items[0].price.price,null);
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const refs=fs.readdirSync(ctx.db.uploadsDir).sort();
 for(const kind of ['project','draft']){
  failing=true;
  const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[],writes=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(req.method()==='POST'||req.method()==='PUT')writes.push([req.method(),new URL(req.url()).pathname]);});
  const hash=kind==='project'?'#p='+pid:'#order='+draft.id;
  await page.goto(base+'/?debug'+hash);
  const retry=page.getByRole('button',{name:'Повторить анализ',exact:true}),submit=page.locator('#actions').getByRole('button',{name:'Отправить на согласование'});
  await retry.waitFor({timeout:15000});
  assert.equal(await submit.isDisabled(),true);assert.equal(await page.locator('#screen-recommendation').count(),0);
  assert.match(await page.locator('#price').innerText(),/Автоматический анализ не завершён/);
  assert.doesNotMatch(await page.locator('#price').innerText(),/Отправьте макет для проверки технологом/);
  const state=()=>page.evaluate(()=>window.__cm.state.layers.map(l=>[l.id,l.file,l.cx,l.cy,l.width,l.height,l.application.technique]));
  const before=await state();
  const urlBefore=page.url();
  // Persistent worker failure presents the same button again; no loop.
  let start=attempts;await retry.click();
  await page.waitForFunction(()=>document.querySelector('#price')?.textContent?.includes('Считаем'));
  await retry.waitFor({timeout:15000});assert.ok(attempts>start);
  assert.equal(await submit.isDisabled(),true);assert.deepEqual(await state(),before);
  // A succeeding worker response restores actual price and order capability,
  // while uploads, URL, print application, layout, and draft identity remain.
  failing=false;start=attempts;await retry.click();
  await page.locator('#price').getByText('Итого за тираж',{exact:true}).waitFor({timeout:15000});
  assert.ok(attempts>start);assert.equal(await retry.count(),0);
  assert.equal(await page.locator('#actions').getByRole('button',{name:/Оставить заявку/}).isEnabled(),true);
  assert.match(await page.locator('#price').innerText(),/3 форм/);
  assert.deepEqual(await state(),before);assert.equal(page.url(),urlBefore);
  assert.equal(writes.filter(([m,u])=>m==='POST'&&(u==='/api/uploads'||u==='/api/projects'||u==='/api/order-drafts')).length,0);
  const exact=kind==='project'?'/api/projects/'+pid:'/api/order-drafts/'+draft.id;
  assert.ok(writes.filter(([m,u])=>m==='PUT'&&u===exact).length>=2);
  assert.deepEqual(errors,[]);await page.close();
 }
 assert.deepEqual(fs.readdirSync(ctx.db.uploadsDir).sort(),refs);
 assert.equal(ctx.db.getOrderDraft(draft.id).revision,draft.revision);
 console.log('PASS screen worker retry actual UI: repeated failure and recovery, normal order capability, unchanged project/draft, image references, geometry and print application.');
}finally{ScreenQuoteEngine.prototype.enqueue=original;await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
