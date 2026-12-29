/** Actual constructor UI regression using a synthetic authoritative quote contract.
 * The server computes ordinary geometry, persistence and DTF price; only the
 * affected screen analysis in the response is replaced by a deterministic
 * unconfirmed complex-reference fixture. No claims about real separation.
 */
import {createApp} from '../server/app.ts';
import {defaultScreenSettings, SCREEN_NAME} from '../shared/screenSettings.ts';
import {DTF_NAME} from '../shared/dtf.ts';
import {FIXED_SIZE} from '../shared/productMode.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {randomUUID} from 'node:crypto';import {once} from 'node:events';
import {createRequire} from 'node:module';import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-complex-offer-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;};
let browser;
try{
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[{name:'Red',hex:'#ff0000'}];
 await send('/api/admin/screen-printing',{settings},'PUT',true);
 const t0=new Date().toISOString(),piece=randomUUID();
 const p={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
 pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:700,height:400,contour:[[0,0],[700,0],[700,400],[0,400]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 const canvas=createCanvas(90,40),c=canvas.getContext('2d');c.fillStyle='#ff0000';c.fillRect(0,0,90,40);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'synthetic.png');
 const uploaded=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(uploaded.ok);const file=(await uploaded.json()).file;
 const target={id:randomUUID(),type:'image',file,pieceId:piece,cx:165,cy:200,width:200,height:100,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
 const safe={...target,id:randomUUID(),cx:580,width:100,height:50};
 const design={productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:60,color:'#ffffff',technique:SCREEN_NAME,layers:[target,safe]};
 const project=await send('/api/projects',design),pid=project.project.id;
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[];page.on('pageerror',err=>errors.push(err.message));
 let references=7,mockQuotes=0;
 await page.route('**/api/projects/'+pid,async route=>{
  const response=await route.fetch(),json=await response.json();
  const group=json.screenGroups?.find(g=>g.layerIds.includes(target.id));
  if(group&&group.hasVisibleArtwork===true){
    ++mockQuotes;group.analysis={status:'manual',inks:Array.from({length:references},(_,i)=>({role:'ink',sourceHex:'#'+(0x102030+i*0x010503).toString(16).padStart(6,'0'),hex:'#102030',name:'Ориентир '+i,coverage:1,deltaE:null,matchPercent:null})),mode:'tonal',reviewCodes:['complex'],formCountsUnconfirmed:true,reason:'Цветовые ориентиры, количество форм уточнит технолог.'};
    for(const key of ['forms','formLimit','formBreakdown','setupRub','printRub','minimumAdjustmentRub','sharedRunQty'])delete group[key];
    json.price=null;json.problems=['Цветовые ориентиры, количество форм уточнит технолог.'];
  }
  await route.fulfill({response,json});
 });
 await page.goto(base+'/?debug#p='+pid);
 const warning=page.locator('#screen-recommendation');
 const verify=async()=>{await warning.waitFor({timeout:15000});const txt=await warning.innerText();assert.match(txt,/Сложное цветоделение — рекомендуем ДТФ/);assert.match(txt,/Число форм требует проверки/);assert.doesNotMatch(txt,/\d+\s*\/\s*\d+ форм|Слишком много цветов для шелкографии/);assert.match(await page.locator('#price').innerText(),/Требуется цветоделение/);};
 await verify();assert.ok(mockQuotes>0);
 await warning.getByRole('button',{name:'Остаться',exact:true}).click();await warning.waitFor({state:'hidden',timeout:15000});
 assert.match(await page.locator('#price').innerText(),/Требуется цветоделение/);
 // The six-reference quote remains manual, without a DTF recommendation.
 references=6;let before=mockQuotes;await page.getByLabel('Количество изделий',{exact:true}).fill('61');
 await page.waitForFunction(()=>document.querySelector('#price')?.textContent?.includes('Требуется цветоделение'));assert.ok(mockQuotes>before);assert.equal(await warning.count(),0);
 references=7;await page.getByLabel('Количество изделий',{exact:true}).fill('62');await verify();
 const state=()=>page.evaluate(()=>window.__cm.state.layers.map(l=>[l.id,l.application.technique]));
 assert.deepEqual(await state(),[[target.id,'screen'],[safe.id,'screen']]);
 await warning.getByRole('button',{name:'Перейти на ДТФ',exact:true}).click();
 await page.waitForFunction(id=>window.__cm.state.layers.find(l=>l.id===id).application.technique==='dtf',target.id);
 assert.deepEqual(await state(),[[target.id,'dtf'],[safe.id,'screen']]);
 await warning.waitFor({state:'hidden',timeout:15000});
 await page.locator('#price').getByText('Итого за тираж',{exact:true}).waitFor({timeout:15000});
 assert.deepEqual(errors,[]);
 console.log('PASS complex DTF actual UI: synthetic authoritative quote 7/6 and 6/6 references, no fabricated form count, manual quote preserved, dismiss/reappear, scoped switch and actual recalculated price.');
}finally{await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
