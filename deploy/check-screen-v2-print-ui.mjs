/** Browser smoke for two private diagnostic originals (not in Git).
 * SCREEN_V2_CORPUS_DIR=/private/corpus SCREEN_PREVIEW_PLAYWRIGHT=/path/to/playwright
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-screen-v2-print-ui.mjs
 */
import {createApp} from '../server/app.ts';
import {defaultScreenSettings, SCREEN_NAME} from '../shared/screenSettings.ts';
import {DTF_NAME} from '../shared/dtf.ts';
import {FIXED_SIZE} from '../shared/productMode.ts';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {once} from 'node:events';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const dir=process.env.SCREEN_V2_CORPUS_DIR;assert.ok(dir,'Supply a private fixture folder');
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-v2-print-ui-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{
 const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});
 const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;
};
async function upload(name){
 const img=await loadImage(path.join(dir,name+'.png'));const c=createCanvas(img.width,img.height),cx=c.getContext('2d');cx.drawImage(img,0,0);
 const d=cx.getImageData(0,0,img.width,img.height).data;let x0=img.width,y0=img.height,x1=0,y1=0;
 for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++)if(d[(y*img.width+x)*4+3]){x0=Math.min(x,x0);x1=Math.max(x1,x+1);y0=Math.min(y,y0);y1=Math.max(y1,y+1);}
 const sw=x1-x0,sh=y1-y0,crop=createCanvas(sw,sh);crop.getContext('2d').drawImage(img,x0,y0,sw,sh,0,0,sw,sh);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(crop.toBuffer('image/png'))],{type:'image/png'}),name+'.png');
 const res=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(res.ok);return {file:(await res.json()).file,sw,sh};
}
let browser;
try{
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=['#ffffff','#000000','#4e8125','#669c2d','#e9fed3','#132309','#345b0e','#99d43c','#ac231a','#b2cde4','#f3e9cc','#c7b599','#c88229','#71848f','#f9da9d','#e5ad42'].map((hex,i)=>({name:'Test '+i,hex}));
 await send('/api/admin/screen-printing',{settings},'PUT',true);
 const t0=new Date().toISOString(),piece=randomUUID();
 const p={id:randomUUID(),name:'Тестовое изделие',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:0,screenPrinting:{enabled:true},
 pieces:[{id:piece,name:'Печать',side:'front',glbKey:'front',width:600,height:600,contour:[[0,0],[600,0],[600,600],[0,600]]}],sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[];page.on('pageerror',err=>errors.push(err.message));
 const projects={};
 for(const [name,width] of [['pickle',162.1],['beer-fill',344.8]]){
   const {file,sw,sh}=await upload(name),layer={id:randomUUID(),type:'image',file,pieceId:piece,cx:300,cy:300,width,height:width*sh/sw,rotation:0,visible:true,application:{technique:'screen',technology:'plastisol'}};
   const design={productId:p.id,productVersion:product.version,size:FIXED_SIZE,quantity:60,color:'#ffffff',technique:SCREEN_NAME,layers:[layer]};
   const saved=await send('/api/projects',design),g=saved.screenGroups[0];assert.equal(saved.price,null);assert.ok(g.analysis.inks.length);
   await page.goto(base+'/?debug#p='+saved.project.id);
   await page.locator('#price .screen-ink-heading').waitFor({timeout:20000});
   const warning=page.locator('#screen-recommendation');
   if(name==='pickle'){
     assert.equal(g.analysis.inference?.method,'regional-v2');
     assert.equal(g.formLimit.estimatedForms,10);
     assert.ok(g.analysis.inks.some(i=>i.sourceHex==='#ab2019'&&i.coverage>.05));
     assert.ok(g.analysis.inks.some(i=>i.sourceHex==='#b1cde3'&&i.coverage>.05));
     await warning.waitFor({timeout:20000});assert.match(await warning.innerText(),/10\s*\/\s*6 форм/);
     assert.doesNotMatch(await warning.innerText(),/18|Для этого изображения лучше ДТФ/);
   }else if(g.analysis.formCountsUnconfirmed){
     await page.locator('#price').getByText('Требуется цветоделение',{exact:true}).waitFor({timeout:20000});
     assert.equal(g.formLimit,undefined);assert.equal(g.forms,undefined);
     if(g.analysis.reviewCodes?.includes('photo')){
       await warning.waitFor({timeout:20000});assert.match(await warning.innerText(),/Для этого изображения лучше ДТФ/);
     }else if(g.analysis.reviewCodes?.includes('complex')&&g.analysis.inks.length>settings.maxForms){
       await warning.waitFor({timeout:20000});assert.match(await warning.innerText(),/Сложное цветоделение — рекомендуем ДТФ/);
       assert.doesNotMatch(await warning.innerText(),/\d+\s*\/\s*\d+ форм|Слишком много цветов для шелкографии/);
     }else assert.equal(await warning.count(),0,'unrelated manual reason must not invent a DTF recommendation');
   }else{
     assert.ok(g.formLimit);
     await warning.waitFor({timeout:20000});
   }
   projects[name]=saved.project.id;
 }
 await page.goto(base+'/?debug#p='+projects.pickle);
 const warning=page.locator('#screen-recommendation');await warning.waitFor({timeout:20000});
 await warning.getByRole('button',{name:'Перейти на ДТФ',exact:true}).click();
 await page.waitForFunction(()=>window.__cm.state.layers[0].application.technique==='dtf');
 await page.locator('#price').getByText('Итого за тираж',{exact:true}).waitFor({timeout:20000});
 assert.deepEqual(errors,[]);
 console.log('PASS v2: real pickle 10/6, tiny red and blue preserved, unknown count has no fake limit, DTF switch and price.');
}finally{await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
