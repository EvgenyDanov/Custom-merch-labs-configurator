/** Optional constructor regression against built web + isolated real API.
 * npm ci && npm run build:web
 * SCREEN_PREVIEW_PLAYWRIGHT=/path/to/node_modules/playwright \
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-screen-scoped-ui.mjs
 * No production DB, uploads, credentials, or external order delivery.
 */
import {createApp} from '../server/app.ts';
import {defaultScreenSettings, SCREEN_NAME} from '../shared/screenSettings.ts';
import {DTF_NAME} from '../shared/dtf.ts';
import {FIXED_SIZE} from '../shared/productMode.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-scoped-ui-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{
 const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
 const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;
};
const colors=['#ff0000','#00ff00','#0000ff','#ffff00','#ff00ff','#00ffff'];
const settings=defaultScreenSettings();settings.enabled=true;settings.book=colors.map((hex,i)=>({name:'Test '+i,hex}));
settings.effects=settings.effects.map(e=>({...e,autoQuote:true,tariffExtraColors:0,perPrintRub:0,percent:0,extraForms:0}));
await send('/api/admin/screen-printing',{settings},'PUT',true);
const t0=new Date().toISOString(),piece=randomUUID();
const p={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:320,height:300,contour:[[0,0],[320,0],[320,300],[0,300]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Чёрный',hex:'#191919',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
async function upload(fills){
 const canvas=createCanvas(fills.length*30,40),c=canvas.getContext('2d');fills.forEach((hex,i)=>{c.fillStyle=hex;c.fillRect(i*30,0,30,40);});
 const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'scoped.png');
 const res=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(res.ok);return (await res.json()).file;
}
const file=await upload(colors.slice(0,3)),id=randomUUID(),layer={id,type:'image',file,pieceId:piece,cx:70,cy:100,width:50,height:50,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
const design={productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:100,color:'#191919',technique:SCREEN_NAME,layers:[layer]};
let project=await send('/api/projects',design);
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[];
page.on('pageerror',err=>errors.push(err.message));
page.on('console',msg=>{if(msg.type()==='error')console.log('console error',msg.text().slice(0,180));});
page.on('dialog',d=>{console.log('dialog',d.message());d.accept();});
page.on('response',async r=>{if(r.request().method()==='PUT'&&r.url().includes('/api/projects/'))if(!r.ok())console.log('PUT failed',r.status(),await r.text());});
const quote=async()=>await (await fetch(base+'/api/projects/'+project.project.id)).json();
const waitQuote=async(predicate,label)=>{const end=Date.now()+15000;let q;do{q=await quote();if(q.project&&predicate(q))return q;await page.waitForTimeout(500);}while(Date.now()<end);throw new Error(label+': '+JSON.stringify(q));};
const effects=q=>q.project.layers[0].application.colorEffects??[];
const open=async()=>{await page.goto(base+'/#p='+project.project.id);await page.locator('#layers .layer .print-method-badge-button').first().click();await page.locator('details[data-print-effects]').waitFor();if(!(await page.locator('details[data-print-effects]').evaluate(el=>el.open)))await page.locator('details[data-print-effects] summary').click();await page.locator('.screen-region-card').first().waitFor({timeout:15000});};
const choose=async(id,color)=>{await page.locator('[data-scoped-control="scope:all"]').click();if(color)await page.locator('[data-screen-source-color="'+color+'"]').click();const btn=page.locator('[data-scoped-control="effect:'+id+'"]');await btn.click();assert.equal(await btn.getAttribute('aria-pressed'),'true');assert.equal(await page.locator('[data-scoped-control="apply"]').count(),0);};
 await open();
 assert.equal(await page.locator('.screen-region-card').count(),3);
 assert.equal(await page.getByRole('button',{name:'Добавить спецэффект',exact:true}).count(),0);
 await choose('puff','#ff0000');
 let q=await waitQuote(q=>effects(q).some(e=>e.effectId==='puff'),'Save puff');assert.equal(q.screenGroups[0].forms,4);assert.deepEqual(q.project.layers[0].application.colorEffects,[{effectId:'puff',mode:'modify',colors:['#ff0000']}]);
 await choose('foil','#00ff00');
 q=await waitQuote(q=>effects(q).length===2,'Save foil');assert.equal(q.screenGroups[0].forms,4);assert.equal(q.project.layers[0].application.colorEffects.length,2);
 await choose('gel','#0000ff');
 q=await waitQuote(q=>effects(q).length===3,'Save gel');assert.equal(q.screenGroups[0].forms,5);
 assert.equal(await page.locator('[data-scoped-assignment]').count(),3);
 // A second click while blue is still selected immediately removes this gel.
 const gelButton=page.locator('[data-scoped-control="effect:gel"]');await gelButton.click();assert.equal(await gelButton.getAttribute('aria-pressed'),'false');
 q=await waitQuote(q=>effects(q).length===2,'Toggle gel off');assert.equal(q.screenGroups[0].forms,4);
 await gelButton.click();assert.equal(await gelButton.getAttribute('aria-pressed'),'true');
 q=await waitQuote(q=>effects(q).length===3,'Toggle gel on again');assert.equal(q.screenGroups[0].forms,5);
 if(process.env.SCREEN_SCOPED_UI_CAPTURE)await page.screenshot({path:process.env.SCREEN_SCOPED_UI_CAPTURE});
 // Edit existing gel to cover all and keep other operations.
 await page.locator('[data-scoped-assignment="gel"] button').first().click();await page.locator('[data-scoped-control="scope:all"]').click();
 await page.locator('[data-scoped-control="done"]').click();
 q=await waitQuote(q=>effects(q).some(e=>e.effectId==='gel'&&e.colors===undefined),'Save whole gel');assert.equal(q.project.layers[0].application.colorEffects.find(e=>e.effectId==='gel').colors,undefined);
 assert.equal(q.project.layers[0].application.colorEffects.length,3);
 // Persist and reload exact state.
 await open();assert.equal(await page.locator('[data-scoped-assignment]').count(),3);
 assert.match(await page.locator('[data-scoped-assignment="gel"]').innerText(),/Весь принт/);
 // Explicitly remove one effect; remaining selections and forms retained.
 await page.locator('[data-scoped-assignment="gel"] button').last().click();await page.waitForTimeout(1000);
 q=await waitQuote(q=>effects(q).length===2,'Remove gel');assert.equal(q.screenGroups[0].forms,4);assert.equal(q.project.layers[0].application.colorEffects.length,2);
 // Production foil rule: one foil color on the garment.
 await page.locator('[data-screen-source-color="#00ff00"]').click();
 const foilOption=page.locator('[data-scoped-control="effect:foil-silver"]');
 assert.equal(await foilOption.isDisabled(),true);
 // A multi-mode finish applies the default immediately, then switching mode
 // changes the actual saved recipe without re-adding the effect.
 await choose('reflective','#0000ff');
 q=await waitQuote(q=>effects(q).some(e=>e.effectId==='reflective'&&e.mode==='replace'),'Default reflective mode');
 const modeSelect=page.locator('[data-scoped-assignment="reflective"] select');await modeSelect.selectOption('overlay');
 q=await waitQuote(q=>effects(q).some(e=>e.effectId==='reflective'&&e.mode==='overlay'),'Instant mode edit');
 assert.deepEqual(effects(q).find(e=>e.effectId==='reflective').colors,['#0000ff']);
 // Add red coverage with the existing overlay mode, then change only blue.
 await choose('reflective','#ff0000');
 q=await waitQuote(q=>effects(q).some(e=>e.effectId==='reflective'&&e.colors?.length===2),'Expand reflective coverage');
 assert.equal(effects(q).find(e=>e.effectId==='reflective').mode,'overlay');
 await page.locator('[data-scoped-control="scope:all"]').click();
 await page.locator('[data-screen-source-color="#0000ff"]').click();
 await page.locator('[data-scoped-assignment="reflective"] select').selectOption('replace');
 q=await waitQuote(q=>effects(q).filter(e=>e.effectId==='reflective').length===2,'Split mode by selected color');
 assert.deepEqual(effects(q).filter(e=>e.effectId==='reflective'),[{effectId:'reflective',mode:'overlay',colors:['#ff0000']},{effectId:'reflective',mode:'replace',colors:['#0000ff']}]);
 // Mobile layout: scroll within panel; no body overflow.
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
 assert.deepEqual(errors,[]);
 console.log('UI PASS immediate toggle 4 → 4 → 5 → 4 → 5; whole gel edit + reload + removal; mode change; conflict disabled; mobile no overflow; errors',errors);
 await page.setViewportSize({width:1500,height:950});
 const six=await upload(colors),complexLayer={...layer,id:randomUUID(),file:six};
 project=await send('/api/projects',{...design,layers:[complexLayer]});
 await open();assert.equal(await page.locator('.screen-region-card').count(),6);
 assert.match(await page.locator('#screen-recommendation').innerText(),/7 \/ 6 форм/);
 await page.locator('[data-screen-source-color="#ff0000"]').click();
 await page.locator('[data-screen-source-color="#00ff00"]').click();
 await page.locator('[data-scoped-control="effect:foil"]').click();
 assert.equal(await page.locator('[data-scoped-control="effect:foil"]').getAttribute('aria-pressed'),'true');
 q=await waitQuote(q=>q.screenGroups?.[0]?.forms===6&&effects(q).length===1,'Save two-color foil');assert.equal(q.screenGroups[0].forms,6);assert.equal(q.project.layers[0].application.colorEffects[0].colors.length,2);
 await page.locator('#screen-recommendation').waitFor({state:'hidden',timeout:15000});
 assert.match(await page.locator('.screen-physical-forms').first().innerText(),/7 → 6/);
 await page.keyboard.press('Control+z');await page.waitForTimeout(1000);
 q=await waitQuote(q=>effects(q).length===0&&!!q.screenGroups?.[0]?.formLimit,'Undo foil');assert.equal(q.project.layers[0].application.colorEffects,undefined);
 assert.ok(q.screenGroups[0].formLimit);await page.locator('#screen-recommendation').waitFor({state:'visible',timeout:15000});assert.match(await page.locator('#screen-recommendation').innerText(),/7 \/ 6 форм/);
 console.log('Overflow + two-color replacement rescue + undo clear PASS');
 const legacyLayer={...layer,id:randomUUID(),application:{technique:'screen',technology:'plastisol',effects:['puff']}};
 project=await send('/api/projects',{...design,layers:[legacyLayer]});
 await open();
 assert.equal(await page.locator('.screen-assignment--legacy').count(),1);
 await page.locator('.screen-assignment--legacy button').first().click();
 await page.locator('[data-screen-source-color="#0000ff"]').click();
 q=await waitQuote(q=>effects(q).length===1&&!q.project.layers[0].application.effects?.length,'Convert legacy effect');
 console.log('legacy after',q.project.layers[0].application);assert.deepEqual(q.project.layers[0].application.effects??[],[]);assert.deepEqual(q.project.layers[0].application.colorEffects,[{effectId:'puff',mode:'modify',colors:['#0000ff']}]);
 assert.equal(await page.locator('.screen-assignment--legacy').count(),0);
 console.log('Legacy explicit scope conversion PASS');
 assert.deepEqual(errors,[]);
} finally {await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
