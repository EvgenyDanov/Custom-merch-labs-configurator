/** Browser regression: generic products select their print area on the 2D sheet,
 * without a duplicate zone chooser. Isolated DB, synthetic artwork, no orders. */
import {createApp} from '../server/app.ts';
import {mugGlb,toteGlb} from '../server/test/universalFixtures.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-print-zone-'));
const ctx=createApp({dataDir,adminToken:randomUUID()});
const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
let browser;
try {
  const now=new Date().toISOString();
  const white={name:'Белый',hex:'#ffffff',dark:false};
  const piece=(id,name,width,height,side)=>({id,name,width,height,side,printable:true,contour:[[0,0],[width,0],[width,height],[0,height]]});
  const seed=(name,productMode,pieces,glb,glbBindings)=>{
    const model=randomUUID()+'.glb';fs.writeFileSync(path.join(ctx.db.uploadsDir,model),glb);
    const draft={id:randomUUID(),name,status:'draft',version:0,patternId:'',createdAt:now,updatedAt:now,
      productMode,sizeMode:'fixed',baseSize:'Единый',sizes:[{name:'Единый',scale:1}],colors:[white],fabric:'',techniques:[],printPricing:'quote',printTechnique:'Сублимация',printMarginMm:0,
      pieces,glbUrl:'/uploads/'+model,glbBindings};
    ctx.db.insertProduct(draft);return ctx.db.publishProduct(draft,now);
  };
  const mug=seed('Тестовая кружка','volume',[piece('wrap','Печатная область',200,85,'other')],mugGlb(),[{mesh:'mug_print',role:'print',pieceId:'wrap'}]);
  const tote=seed('Тестовый шопер','flat',[piece('front','Перед',300,360,'front'),piece('back','Спинка',300,360,'back')],toteGlb(),[{mesh:'tote_front',role:'print',pieceId:'front'},{mesh:'tote_back',role:'print',pieceId:'back'}]);
  const makeProject=async p=>{
    const res=await fetch(base+'/api/projects',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId:p.id,productVersion:p.version,size:'Единый',quantity:1,color:'#ffffff',layers:[]})});
    const body=await res.json();assert.ok(res.ok,JSON.stringify(body));return body.project.id;
  };
  const canvas=createCanvas(80,60);const c=canvas.getContext('2d');c.fillStyle='#ff4020';c.fillRect(0,0,80,60);
  const png=canvas.toBuffer('image/png');
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  const open=async p=>{
    await page.goto(base+'/?debug#p='+await makeProject(p));
    await page.waitForFunction(count=>window.__cm?.editor?.views?.length===count&&document.querySelector('.print-image-upload'),p.pieces.length);
    assert.equal(await page.locator('#design #zone-picker, #design [aria-label="Зоны нанесения"]').count(),0,'no duplicate zone picker');
  };
  // Use Konva only to find a point *inside* the zone. Selection itself goes
  // through a real pointer interaction with the canvas, not debug setter calls.
  const point=async (id,ratio=.12)=>page.evaluate(({id,ratio})=>{
    const ed=window.__cm.editor,v=ed.views.find(x=>x.piece.id===id);
    const p=v.group.getAbsoluteTransform().point({x:v.piece.width*ratio,y:v.piece.height*ratio});
    const rect=ed.stage.container().getBoundingClientRect();return {x:rect.x+p.x,y:rect.y+p.y};
  },{id,ratio});
  const select=async id=>{
    await page.locator('#pane2d').scrollIntoViewIfNeeded();
    const p=await point(id);await page.mouse.click(p.x,p.y);
    assert.equal(await page.evaluate(()=>window.__cm.editor.activePieceId),id);
    assert.equal(await page.evaluate(()=>window.__cm.editor.selectedId),null);
  };
  const upload=async ()=>{
    const chooser=page.waitForEvent('filechooser');await page.locator('.print-image-upload').click();
    await (await chooser).setFiles({name:'zone.png',mimeType:'image/png',buffer:png});
  };
  const expectLayers=async expected=>{
    // Wait until uploaded artwork has appeared (image-load callback rebuilds
    // the canvas hit graph), not just until the layer entered the state.
    await page.waitForFunction(count=>{const {state,editor}=window.__cm;return state.layers.length===count && state.layers.every(l=>l.type!=='image'||editor.nodes.get(l.id)?.image?.());},expected.length);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate(()=>window.__cm.state.layers.map(l=>[l.pieceId,l.type])),expected);
  };
  const text=async s=>{
    await page.getByLabel('Текст надписи',{exact:true}).fill(s);
    await page.getByRole('button',{name:'Добавить надпись',exact:true}).click();
  };
  await open(mug);
  assert.equal(await page.evaluate(()=>window.__cm.editor.activePieceId),'wrap');
  await upload();await expectLayers([['wrap','image']]);
  await open(tote);
  await select('back');await upload();await expectLayers([['back','image']]);
  await select('front');await text('Front');await expectLayers([['back','image'],['front','text']]);
  const dropPoint=await point('back');
  await page.evaluate(({p,bytes})=>{
    const dataTransfer=new DataTransfer();dataTransfer.items.add(new File([new Uint8Array(bytes)],'drop.png',{type:'image/png'}));
    document.elementFromPoint(p.x,p.y).dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,clientX:p.x,clientY:p.y,dataTransfer}));
  },{p:dropPoint,bytes:[...png]});
  await expectLayers([['back','image'],['front','text'],['back','image']]);
  // Mobile keeps the same sheet selector and print upload controls.
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Дизайн',exact:true}).click();
  await page.getByRole('button',{name:'Зоны',exact:true}).click();
  await page.waitForTimeout(300);
  await select('front');await text('Mobile');await expectLayers([['back','image'],['front','text'],['back','image'],['front','text']]);
  assert.equal(await page.locator('#design #zone-picker').count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  assert.deepEqual(errors,[]);
  console.log('PASS print-zone UI: default mug zone, actual front/back sheet clicks, upload, text, drop, mobile; duplicate chooser absent.');
} finally { await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true}); }
