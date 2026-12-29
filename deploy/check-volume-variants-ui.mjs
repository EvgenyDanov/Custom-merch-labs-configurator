/** Browser integration for generic volume variants. Optional real private model,
 * otherwise a synthetic mug. Isolated DB and no external orders/notifications. */
import {createApp} from '../server/app.ts';
import {mugGlb} from '../server/test/universalFixtures.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-volume-variants-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;};
let browser;
try{
 const included=process.env.VOLUME_PRICE_INCLUDES_PRINT==='1';
 const real=process.env.VOLUME_MUG_FIXTURE,model='fixture.glb',now=new Date().toISOString();
 fs.writeFileSync(path.join(ctx.db.uploadsDir,model),real?fs.readFileSync(real):mugGlb());
 const print=real?'print_wrap':'mug_print',body=real?'exterior_body':'mug_body',inside=real?'interior_rim':'mug_inner',handle=real?'handle':'mug_handle';
 const rest=real?['handle_roots']:['mug_rim','mug_bottom'];
 const width=real?Number(process.env.VOLUME_MUG_WIDTH||205):200,height=real?Number(process.env.VOLUME_MUG_HEIGHT||96):85,pieceId='zone';
 const piece={id:pieceId,name:'Печатная область',width,height,side:'other',contour:[[0,0],[width,0],[width,height],[0,height]],printable:true};
 const white={name:'Белый',hex:'#ffffff',dark:false};
 const options=[
 {id:'white',name:'Белая',colors:[white],properties:[],rates:[100,90,80,70],visual:{fixedColor:'#ffffff'}},
 {id:'blue',name:'Синяя ручка',colors:[white],properties:[],rates:[140,130,120,110],visual:{fixedColor:'#ffffff',menuColorMeshKey:handle,meshColors:[{meshKey:inside,color:'#008dc3'},{meshKey:handle,color:'#23387f'}]}},
 {id:'magic',name:'Хамелеон',colors:[white],properties:[],rates:[200,190,180,170],visual:{fixedColor:'#ffffff',meshColors:[{meshKey:handle,color:'#161616'},...(real?[{meshKey:'handle_roots',color:'#161616'}]:[])],heatReveal:{meshKeys:[print,body],coldColor:'#161616',hotColor:'#ffffff'}}},
 ];
 const p={id:randomUUID(),name:'Тестовая кружка',status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,productMode:'volume',sizeMode:'fixed',baseSize:'Единый',printPricing:'quote',printTechnique:'Сублимация',printMarginMm:0,...(included?{quotePriceIncludesPrint:true}:{}),
 pieces:[piece],glbUrl:'/uploads/'+model,glbBindings:[{mesh:print,role:'print',pieceId},...[body,inside,handle,...rest].map(mesh=>({mesh,role:'static'}))],
 sizes:[{name:'Единый',scale:1}],colors:[white],fabric:'',techniques:[],options};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,now);
 const canvas=createCanvas(1024,512),c=canvas.getContext('2d');c.fillStyle='#ff4020';c.fillRect(0,0,512,512);c.fillStyle='#335cee';c.fillRect(512,0,512,512);c.fillStyle='#fff';c.font='48px sans-serif';c.fillText('PRINT 330',100,250);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'stripes.png');
 const upload=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(upload.ok);const file=(await upload.json()).file;
 const layers=[{id:randomUUID(),type:'image',file,pieceId,cx:width/2,cy:height/2,width:width*.65,height:height*.7,rotation:0,visible:true}];
 const design={productId:p.id,productVersion:product.version,size:'Единый',sizeQuantities:{Единый:5},quantity:5,optionId:'white',color:'#ffffff',technique:'Сублимация',layers};
 const project=await send('/api/projects',design),pid=project.project.id;
 if(included){assert.equal(project.price.total,500);assert.equal(project.price.includesPrint,true);assert.equal(project.price.printTotal,0);assert.equal(project.knownGarmentTotal,undefined);}
 else {assert.equal(project.price,null);assert.equal(project.knownGarmentTotal,500);}
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[],requests=[];
 page.on('pageerror',err=>errors.push(err.message));page.on('request',req=>{if(['POST','PUT'].includes(req.method())&&/\/api\/(?:price|projects|order-drafts)/.test(req.url()))requests.push(req.url());});
 await page.goto(base+'/?debug#p='+pid);
 await page.waitForFunction(()=>window.__cm?.preview?.garmentModel&&window.__cm?.preview?.printZones?.length===1,{},{timeout:20000});
 await page.waitForFunction(()=>document.querySelector('#price')?.textContent?.includes('500'));
 if(included){assert.match(await page.locator('#price').textContent(),/Итого с нанесением/);assert.doesNotMatch(await page.locator('#price').textContent(),/без нанесения|уточнит менеджер/);}
 else assert.match(await page.locator('#price').textContent(),/Изделия без нанесения/);
 const original=await page.evaluate(()=>JSON.stringify(window.__cm.state.layers));
 const choose=async(id,price)=>{await page.getByLabel('Выбрать вариант изделия',{exact:true}).click();const card=page.locator('[data-catalog-id="'+id+'"]');const swatch=card.locator('.catalog-option-swatch');assert.equal(await swatch.count(),1);assert.equal(await card.locator('.catalog-price-note').textContent(),included?'С нанесением':'Без нанесения');assert.equal(await swatch.evaluate(el=>getComputedStyle(el).backgroundColor),({white:'rgb(255, 255, 255)',blue:'rgb(35, 56, 127)',magic:'rgb(22, 22, 22)'})[id]);await card.click();await page.waitForFunction(({id,price})=>window.__cm.state.optionId===id&&document.querySelector('#price')?.textContent?.replace(/\s/g,'')?.includes(price),{id,price},{timeout:15000});};
 assert.equal(await page.getByLabel('Произвольный цвет изделия').count(),0);
 await choose('blue','700');
 const modelColor=key=>page.evaluate(key=>{const mat=window.__cm.preview.unitMeshes.get(key)[0].material;return (Array.isArray(mat)?mat[0]:mat).color.getHexString();},key);
 assert.equal(await modelColor(handle),'23387f');assert.equal(await modelColor(inside),'008dc3');
 assert.equal(await modelColor(body),'ffffff');
 assert.equal(await page.evaluate(()=>window.__cm.state.color),'#ffffff');
 assert.equal(await page.locator('.option-menu-swatch').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(35, 56, 127)');
 assert.equal(await page.evaluate(()=>JSON.stringify(window.__cm.state.layers)),original);
 await choose('magic','1000');
 await page.locator('#heat-preview-controls').waitFor();
 assert.equal(await modelColor(handle),'161616');assert.equal(await modelColor(inside),'ffffff');
 assert.equal(await page.locator('.option-menu-swatch').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(22, 22, 22)');
 const before=requests.length;
 await page.locator('#heat-preview-hot').click();
 await page.waitForTimeout(3800);
 assert.equal(await page.locator('#heat-preview-hot').getAttribute('aria-pressed'),'true');
 assert.equal(await page.evaluate(()=>window.__cm.preview.heatProgress),1);
 await page.locator('#heat-preview-cold').click();
 await page.waitForTimeout(3800);
 assert.equal(await page.evaluate(()=>window.__cm.preview.heatProgress),0);
 assert.equal(requests.length,before,'heat UI does not send quote/save');
 assert.equal(await page.evaluate(()=>JSON.stringify(window.__cm.state.layers)),original);
 await page.reload();await page.waitForFunction(()=>window.__cm?.state?.optionId==='magic'&&window.__cm?.preview?.garmentModel);
 assert.equal(await page.evaluate(()=>window.__cm.preview.heatProgress),0);
 await page.setViewportSize({width:390,height:844});await page.locator('#tabs-m button').nth(1).click();
 assert.ok(await page.locator('#heat-preview-hot').isVisible());
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 assert.deepEqual(errors,[]);
 console.log('PASS volume variants UI: rates 500/700/1000, mesh colours, fixed stock colour, unchanged print, heat round trip and no saves, saved option cold after reload, mobile.');
}finally{await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
