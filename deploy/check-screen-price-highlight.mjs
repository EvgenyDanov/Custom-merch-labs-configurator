/** Actual constructor + quote + real CLO preview regression. All files and
 * database are isolated. SCREEN_PREVIEW_PLAYWRIGHT and SCREEN_PREVIEW_CHROMIUM
 * are the same optional paths as the scoped UI test. */
import {createApp} from '../server/app.ts';
import {defaultScreenSettings, SCREEN_NAME} from '../shared/screenSettings.ts';
import {DTF_NAME} from '../shared/dtf.ts';
import {parsePatternSvg} from '../server/lib/svgPattern.ts';
import {readGlbGeometry} from '../server/lib/glbGeometry.ts';
import {matchMeshesToPieces} from '../server/lib/shapeMatch.ts';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-price-highlight-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body,method='POST',admin=false)=>{const res=await fetch(base+url,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':adminToken}:{})},body:JSON.stringify(body)});const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;};
let browser;
try{
 const sharedWhite=process.env.SCREEN_PREVIEW_SHARED_WHITE==='1';
 const colors=['#ff0000','#00ff00',sharedWhite?'#ffffff':'#0000ff'];
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=colors.map((hex,i)=>({name:'Test '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const t0=new Date().toISOString(),glb=path.join(root,'examples','test-tshirt-clo.glb'),model='price-highlight-fixture.glb';
 fs.copyFileSync(glb,path.join(ctx.db.uploadsDir,model));
 const pieces=parsePatternSvg(fs.readFileSync(path.join(root,'examples','test-tshirt-clo-300dpi.svg'),'utf8'),{mmPerUnit:25.4/300}).pieces.map((p,i)=>({...p,id:`p${i+1}`,side:['back','left','front','other','right'][i],glbKey:`k${i}`,printable:i!==3}));
 const bindings=matchMeshesToPieces(readGlbGeometry(fs.readFileSync(glb)),pieces).bindings;
 const p={id:randomUUID(),name:'Тестовое изделие CLO',status:'draft',version:0,patternId:'',createdAt:t0,updatedAt:t0,productMode:'apparel',sizeMode:'apparel',baseSize:'M',printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},
   pieces,glbUrl:'/uploads/'+model,glbBindings:bindings,sizes:[{name:'M',scale:1}],colors:[{name:'Чёрный',hex:'#191919',dark:true}],fabric:ctx.db.getPricing().fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
 ctx.db.insertProduct(p);const product=ctx.db.publishProduct(p,t0);
 const canvas=createCanvas(90,40),c=canvas.getContext('2d');colors.forEach((hex,i)=>{c.fillStyle=hex;c.fillRect(i*30,0,30,40);});
 const form=new FormData();form.set('file',new Blob([new Uint8Array(canvas.toBuffer('image/png'))],{type:'image/png'}),'stripes.png');
 const upload=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(upload.ok);const file=(await upload.json()).file;
 const pieceId=pieces[2].id;
 const make=(cx,screen)=>({id:randomUUID(),type:'image',file,pieceId,cx,cy:350,width:55,height:45,rotation:0,visible:true,application:screen?{technique:'screen',technology:'plastisol'}:{technique:'dtf'}});
 const layers=[make(220,true),make(280,true),make(420,false)];
 const design={productId:p.id,productVersion:product.version,size:'M',sizeQuantities:{M:100},quantity:100,color:'#191919',technique:SCREEN_NAME,layers};
 const project=await send('/api/projects',design),pid=project.project.id;
 assert.ok(project.price,JSON.stringify(project));assert.deepEqual(project.screenGroups.map(g=>g.layerIndices),[[0,1]]);
 assert.equal(project.dtfGroups.length,1);
 assert.equal(project.screenGroups[0].forms,sharedWhite?3:4);
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:950}}),errors=[],requests=[];
 page.on('pageerror',err=>errors.push(err.message));page.on('request',req=>{if(['POST','PUT'].includes(req.method())&&/\/api\/(?:price|projects|screen-printing\/palette|order-drafts)/.test(req.url()))requests.push(req.url());});
 await page.goto(base+'/?debug#p='+pid);
 // The reversed layer list shows the DTF print first. It must not be tinted
 // by a quote group which happens to share exactly its source colors.
 await page.locator('#layers .layer .name').first().click();
 await page.locator('[data-price-ink="#ff0000"]').waitFor({timeout:15000});
 try{await page.waitForFunction(ids=>{const app=window.__cm;return !!app?.preview?.garmentModel&&app.preview.printZones.some(z=>z.pieceId===app.state.layers[0]?.pieceId)&&ids.every(id=>app.editor.nodes.get(id)?.image?.());},layers.map(l=>l.id),{timeout:15000});}catch(error){console.log('Fixture diagnostics',await page.evaluate(()=>({debug:!!window.__cm,error:document.querySelector('.preview-error')?.textContent,garment:!!window.__cm?.preview?.garmentModel,zones:window.__cm?.preview?.printZones.map(z=>z.pieceId),nodes:[...window.__cm?.editor?.nodes.keys()??[]],layers:window.__cm?.state?.layers.map(l=>[l.id,l.pieceId]),url:window.__cm?.preview?.product?.glbUrl,bindings:window.__cm?.preview?.product?.glbBindings})),errors);throw error;}
 await page.waitForTimeout(1000);
 const read=()=>page.evaluate(async ids=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const {editor,preview,state}=window.__cm;
   const zone=preview.printZones.find(z=>z.pieceId===state.layers[0].pieceId),piece=preview.product.pieces.find(p=>p.id===zone.pieceId);
   const three=document.createElement('canvas');three.width=zone.canvas.width;three.height=zone.canvas.height;
   const tc=three.getContext('2d',{willReadFrequently:true});tc.drawImage(zone.canvas,0,0);
   const samples=ids.map(id=>{const layer=state.layers.find(l=>l.id===id),source=editor.nodes.get(id).image();const two=document.createElement('canvas');two.width=90;two.height=40;
     const c=two.getContext('2d',{willReadFrequently:true});c.drawImage(source,0,0,90,40);
     return {two:[15,45,75].map(x=>[...c.getImageData(x,20,1,1).data]),three:[1/6,1/2,5/6].map(k=>[...tc.getImageData(Math.round((layer.cx-layer.width/2+layer.width*k)/piece.width*(three.width-1)),Math.round(layer.cy/piece.height*(three.height-1)),1,1).data])};});
   return {samples,selected:editor.selectedId,two:editor.colorHighlights.map(h=>h.layerIndex),three:preview.colorHighlights.map(h=>h.layerIndex),layers:JSON.stringify(state.layers)};
 },layers.map(l=>l.id));
 const clean=await read();assert.equal(clean.selected,layers[2].id);assert.deepEqual(clean.two,[]);assert.deepEqual(clean.three,[]);
 const row=page.locator('[data-price-ink="#ff0000"]');const startRequests=requests.length;
 await row.hover();let hover=await read();assert.deepEqual(hover.two,[0,1]);assert.deepEqual(hover.three,[0,1]);
 for(let i=0;i<2;i++)for(const view of ['two','three']){assert.notDeepEqual(hover.samples[i][view][0],clean.samples[i][view][0]);assert.deepEqual(hover.samples[i][view].slice(1),clean.samples[i][view].slice(1));}
 assert.deepEqual(hover.samples[2],clean.samples[2]);assert.equal(hover.selected,clean.selected);assert.equal(hover.layers,clean.layers);
 await page.waitForTimeout(2200);assert.deepEqual((await read()).two,[0,1],'hover persists while pointer remains on the row');
 const under=page.locator('.screen-ink-row').filter({hasText:'Белая подложка'}).first();
 if(sharedWhite){
   assert.equal(await under.getAttribute('data-price-ink'),'#ffffff');
   assert.equal(await page.locator('[data-price-ink="#ffffff"]').count(),1);
   await under.hover();const whiteHover=await read();
   for(let i=0;i<2;i++)for(const view of ['two','three']){
     assert.deepEqual(whiteHover.samples[i][view].slice(0,2),clean.samples[i][view].slice(0,2));
     assert.notDeepEqual(whiteHover.samples[i][view][2],clean.samples[i][view][2]);
   }
   assert.deepEqual(whiteHover.samples[2],clean.samples[2]);
   await page.mouse.move(750,300);assert.deepEqual((await read()).samples,clean.samples);
 }else{
   assert.equal(await under.getAttribute('data-price-ink'),null);await under.hover();assert.deepEqual((await read()).samples,clean.samples);
 }
 await row.focus();hover=await read();assert.deepEqual(hover.two,[0,1]);assert.deepEqual(hover.three,[0,1]);
 await row.evaluate(el=>el.blur());assert.deepEqual((await read()).samples,clean.samples);
 await row.hover();await page.mouse.move(750,300);assert.deepEqual((await read()).samples,clean.samples);
 assert.equal(requests.length,startRequests,'preview hover/focus does not send quote or save requests');
 // A real qty edit replaces the old quote row and clears the transient tint.
 await row.hover();const stale=await row.elementHandle();
 await page.getByLabel('Количество M',{exact:true}).fill('101');
 await page.waitForFunction(()=>window.__cm.editor.colorHighlights.length===0&&window.__cm.preview.colorHighlights.length===0);
 // Detached old event handlers must not tint a different generation.
 await stale.evaluate(el=>el.dispatchEvent(new PointerEvent('pointerenter')));
 assert.deepEqual((await read()).two,[]);assert.deepEqual((await read()).three,[]);
 await page.locator('[data-price-ink="#ff0000"]').waitFor({timeout:15000});
 assert.deepEqual(errors,[]);console.log('PASS price row hover/focus: real CLO 2D and 3D source RGB, both merged prints only, unrelated selected DTF/source bytes unchanged, underbase correctly scoped, no pricing/saving, leave/blur and stale row clear.');
} finally {await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
