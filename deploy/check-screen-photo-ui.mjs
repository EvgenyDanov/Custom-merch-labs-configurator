/** Real constructor/quote regression with an explicitly provided full-color photograph
 * (for example a privately supplied test PNG, never committed to the repository).
 * npm ci && npm run build:web
 * SCREEN_PHOTO_FIXTURE=/path/to/photo.png SCREEN_PREVIEW_PLAYWRIGHT=/path/to/node_modules/playwright \
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-screen-photo-ui.mjs
 * Temporary database and uploads, no production services or orders.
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
const photoPath=process.env.SCREEN_PHOTO_FIXTURE;
assert.ok(photoPath&&fs.statSync(photoPath).isFile(),'Provide a known continuous-tone full-color test image in SCREEN_PHOTO_FIXTURE');
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-photo-ui-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{
 const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
 const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;
};
async function upload(buf,name,mimeType){
 const form=new FormData();form.set('file',new Blob([new Uint8Array(buf)],{type:mimeType}),name);
 const res=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(res.ok);return (await res.json()).file;
}
let browser;
try{
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=['#ff0000','#00ff00','#0000ff','#ffffff','#000000','#a33d13','#531c03','#130501'].map((hex,i)=>({name:'Test '+i,hex}));
 await send('/api/admin/screen-printing',{settings},'PUT',true);
 const t0=new Date().toISOString(),piece=randomUUID();
 const p={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
 pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:700,height:400,contour:[[0,0],[700,0],[700,400],[0,400]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Чёрный',hex:'#191919',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 const photoType=/\.jpe?g$/i.test(photoPath)?'image/jpeg':'image/png';
 const photo=await upload(fs.readFileSync(photoPath),'photo.'+(photoType==='image/jpeg'?'jpg':'png'),photoType);
 const canvas=createCanvas(90,40),c=canvas.getContext('2d');['#ff0000','#00ff00','#0000ff'].forEach((hex,i)=>{c.fillStyle=hex;c.fillRect(i*30,0,30,40);});
 const logo=await upload(canvas.toBuffer('image/png'),'logo.png','image/png');
 const photoLayer={id:randomUUID(),type:'image',file:photo,pieceId:piece,cx:165,cy:200,width:200,height:300,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
 const safeLayer={...photoLayer,id:randomUUID(),file:logo,cx:580,cy:200,width:100,height:50};
 const design={productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:60,color:'#191919',technique:SCREEN_NAME,layers:[photoLayer,safeLayer]};
 for(const quantity of [10,60,1000]){
  const quoted=await send('/api/price',{...design,quantity});
  assert.equal(quoted.price,null,JSON.stringify(quoted));
  const affected=quoted.screenGroups.find(g=>g.layerIds.includes(photoLayer.id));
  assert.ok(affected.analysis.reviewCodes.includes('photo'),JSON.stringify(affected));
  assert.equal(affected.formLimit,undefined);assert.equal(affected.forms,undefined);
  assert.equal(affected.formBreakdown,undefined);
 }
 const dtfDesign={...design,quantity:1000,technique:DTF_NAME,layers:[{...photoLayer,application:{technique:'dtf'}}]};
 const dtfQuote=await send('/api/price',dtfDesign);assert.ok(dtfQuote.price,JSON.stringify(dtfQuote));
 const suggested=await send('/api/screen-printing/recommendation',{...dtfDesign,targetLayerId:photoLayer.id});
 assert.equal(suggested.eligible,false);assert.equal(suggested.price,null);
 const project=await send('/api/projects',design),pid=project.project.id;
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.goto(base+'/?debug#p='+pid);
 const warning=page.locator('#screen-recommendation');
 await warning.waitFor({timeout:15000});
 assert.match(await warning.innerText(),/Для этого изображения лучше ДТФ/);
 assert.match(await warning.innerText(),/Непрерывные полутона/);
 assert.doesNotMatch(await warning.innerText(),/\d+\s*\/\s*\d+ форм/);
 assert.match(await page.locator('#price').innerText(),/Требуется цветоделение/);
 assert.match(await page.locator('#price').innerText(),/не подтверждённый список печатных форм/);
 assert.match(await page.locator('#actions').innerText(),/Отправить на согласование/);
 await warning.getByRole('button',{name:'Остаться',exact:true}).click();
 await warning.waitFor({state:'hidden',timeout:15000});
 assert.match(await page.locator('#price').innerText(),/Требуется цветоделение/);
 await page.getByLabel('Количество изделий',{exact:true}).fill('61');
 await warning.waitFor({timeout:15000});
 const stale=await warning.getByRole('button',{name:'Перейти на ДТФ',exact:true}).elementHandle();
 await page.getByLabel('Количество изделий',{exact:true}).fill('62');
 await stale.evaluate(el=>el.click());
 await warning.waitFor({timeout:15000});
 const state=()=>page.evaluate(()=>window.__cm.state.layers.map(l=>[l.id,l.application.technique]));
 assert.deepEqual(await state(),[[photoLayer.id,'screen'],[safeLayer.id,'screen']]);
 await warning.getByRole('button',{name:'Перейти на ДТФ',exact:true}).click();
 await page.waitForFunction(id=>window.__cm.state.layers.find(l=>l.id===id).application.technique==='dtf',photoLayer.id);
 assert.deepEqual(await state(),[[photoLayer.id,'dtf'],[safeLayer.id,'screen']]);
 await warning.waitFor({state:'hidden',timeout:15000});
 await page.locator('#price').getByText('Итого за тираж',{exact:true}).waitFor({timeout:15000});
 assert.deepEqual(errors,[]);
 console.log('PASS photo: real quote 10/60/1000 remains manual without fabricated count, DTF price and inverse recommendation, manual request, dismiss/reappear, stale click rejected, scoped switch preserves other print.');
} finally {await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
