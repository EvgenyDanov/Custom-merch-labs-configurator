/** Browser regression for print-only upload formats and size policy.
 * Run after build:web, with Chromium and Playwright installed.
 * Synthetic files and a disposable product/database only. */
import {createApp} from '../server/app.ts';
import {mugGlb} from '../server/test/universalFixtures.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {MAX_PRINT_UPLOAD_BYTES} from '../shared/printUpload.ts';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-print-upload-ui-'));
const ctx=createApp({dataDir,adminToken:randomUUID()});
const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
let browser;
try{
  const now=new Date().toISOString(),model=randomUUID()+'.glb',piece={id:'wrap',name:'Печатная область',width:200,height:85,side:'other',printable:true,contour:[[0,0],[200,0],[200,85],[0,85]]};
  fs.writeFileSync(path.join(ctx.db.uploadsDir,model),mugGlb());
  const draft={id:randomUUID(),name:'Тестовая кружка',status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,productMode:'volume',sizeMode:'fixed',baseSize:'Единый',sizes:[{name:'Единый',scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],fabric:'',techniques:[],printPricing:'quote',printTechnique:'Сублимация',printMarginMm:0,pieces:[piece],glbUrl:'/uploads/'+model,glbBindings:[{mesh:'mug_print',role:'print',pieceId:'wrap'}]};
  ctx.db.insertProduct(draft);const product=ctx.db.publishProduct(draft,now);
  const p=await fetch(base+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId:product.id,productVersion:product.version,size:'Единый',quantity:1,color:'#ffffff',layers:[]})});assert.ok(p.ok);const project=(await p.json()).project;
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[],requests=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/api/uploads'))requests.push(req.url());});
  await page.goto(base+'/?debug#p='+project.id);
  await page.waitForFunction(()=>window.__cm?.editor?.views.length===1&&window.__cm?.preview?.printZones?.length===1&&document.querySelector('.print-image-upload'));
  const accept=await page.locator('input[type=file]').getAttribute('accept');assert.match(accept,/image\/webp/);assert.match(accept,/\.webp/);for(const type of ['image/png','image/jpeg','image/svg+xml'])assert.ok(accept.includes(type));
  assert.ok(await page.getByText('PNG, JPG, SVG или WebP, до 40 МБ.',{exact:false}).isVisible());
  const cv=createCanvas(90,60),c=cv.getContext('2d');c.fillStyle='#ed311a';c.fillRect(0,0,90,60);
  const webp=cv.toBuffer('image/webp'),png=cv.toBuffer('image/png'),jpg=cv.toBuffer('image/jpeg');
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60" viewBox="0 0 90 60"><rect width="90" height="60" fill="#ed311a"/></svg>');
  const choose=async(name,mimeType,buffer)=>{
    const chooser=page.waitForEvent('filechooser');await page.locator('.print-image-upload').click();await (await chooser).setFiles({name,mimeType,buffer});
  };
  const rendered=async(count)=>{
    await page.waitForFunction(count=>{const{state,editor}=window.__cm;return state.layers.length===count&&state.layers.every(l=>editor.nodes.get(l.id)?.image?.());},count);
    await page.waitForFunction(()=>{const z=window.__cm.preview.printZones[0],x=z.canvas.width/2|0,y=z.canvas.height/2|0,q=z.canvas.getContext('2d').getImageData(x,y,1,1).data;return q[0]>180&&q[1]<100&&q[2]<100;});
    return page.evaluate(()=>window.__cm.state.layers.at(-1));
  };
  await choose('print.webp','image/webp',webp);
  const w=await rendered(1);assert.match(w.file,/\.webp$/);assert.equal(w.srcWidthPx,90);assert.equal(w.srcHeightPx,60);
  assert.ok(await page.getByRole('button',{name:'Обрезать прозрачные поля',exact:true}).isVisible());
  await page.getByRole('button',{name:'Обрезать прозрачные поля',exact:true}).click();
  await page.getByText('В этом принте нет прозрачных полей.',{exact:true}).waitFor();assert.equal(requests.length,1);
  // A real drop event follows the same upload path. Alpha padding is trimmed
  // on the server and canonical PNG dimensions/placement reach both views.
  c.clearRect(0,0,90,60);c.fillRect(5,5,80,50);
  const alpha=cv.toBuffer('image/webp');
  await page.evaluate(bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'drop.webp',{type:'image/webp'}));document.querySelector('#pane2d').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));},[...alpha]);
  const w2=await rendered(2);assert.match(w2.file,/\.png$/);assert.equal(w2.srcWidthPx,80);assert.equal(w2.srcHeightPx,50);
  for(const [name,type,bytes] of [['control.png','image/png',png],['control.jpg','image/jpeg',jpg],['control.svg','image/svg+xml',svg]]){
    const count=await page.evaluate(()=>window.__cm.state.layers.length);await choose(name,type,bytes);await rendered(count+1);
  }
  // 40 MiB + 1 byte is blocked before FormData/fetch. No server traffic or
  // layer mutation for oversize uploads; server separately enforces limit.
  const before=requests.length;
  await page.evaluate(n=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(n+1)],'large.webp',{type:'image/webp'}));document.querySelector('#pane2d').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));},MAX_PRINT_UPLOAD_BYTES);
  await page.getByText('Размер файла не должен превышать 40 МБ.',{exact:true}).waitFor();assert.equal(requests.length,before);assert.equal(await page.evaluate(()=>window.__cm.state.layers.length),5);
  assert.deepEqual(errors,[]);
  console.log('PASS print upload UI: 40 MiB text/accept and preflight; WebP chooser, alpha WebP drop, 2D and actual 3D texture, manual trim no-op, PNG/JPEG/SVG controls.');
}finally{await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
