/** Current renderer regression with the supplied, split ceramic GLB.
 * VOLUME_PREVIEW_FIXTURE=/path/to/Mug_330_variants.glb \
 * SCREEN_PREVIEW_PLAYWRIGHT=/path/to/playwright SCREEN_PREVIEW_CHROMIUM=/path/to/chromium \
 * node --import tsx deploy/check-volume-preview.mjs
 * No real customer artwork or private assets are included in Git.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {createServer} from 'vite';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const source=fs.readFileSync(process.env.VOLUME_PREVIEW_FIXTURE);
const piece={id:'wrap',name:'Печатная область',width:200,height:96,glbKey:'wrap',side:'other',contour:[[0,0],[200,0],[200,96],[0,96]]};
const base={id:'mug',name:'Mug test',version:1,status:'published',patternId:'p',productMode:'volume',sizeMode:'fixed',printPricing:'quote',colors:[{name:'Белый',hex:'#ffffff',dark:false}],sizes:[{name:'Единый',scale:1}],fabric:'Керамика',techniques:['Сублимация'],pieces:[piece],glbBindings:[{mesh:'print_wrap',role:'print',pieceId:'wrap'}],createdAt:'',updatedAt:'',glbUrl:'/mug.glb'};
const opt=(id,visual)=>({id,name:id,colors:base.colors,properties:[],rates:[100,100,100,100],visual});
const options=[opt('white',{fixedColor:'#ffffff'}),opt('blue',{fixedColor:'#ffffff',meshColors:[{meshKey:'interior_rim',color:'#101e72'},{meshKey:'handle',color:'#101e72'}]}),opt('hot',{fixedColor:'#ffffff',meshColors:[{meshKey:'handle',color:'#151515'},{meshKey:'handle_roots',color:'#151515'}],heatReveal:{meshKeys:['print_wrap','exterior_body'],coldColor:'#151515',hotColor:'#ffffff'}})];
const c=createCanvas(1800,720),ctx=c.getContext('2d');
ctx.fillStyle='#fff';ctx.fillRect(0,0,1800,720);
for(let x=0;x<1800;x+=10){ctx.fillStyle='#233177';ctx.fillRect(x,160,5,330);}
ctx.fillStyle='#d92331';ctx.fillRect(500,180,800,230);ctx.fillStyle='#f9c35b';ctx.font='bold 160px sans-serif';ctx.fillText('TEST',620,355);
const artwork=c.toBuffer('image/png');
const server=await createServer({configFile:path.join(root,'web/vite.config.ts'),server:{host:'localhost',port:0,strictPort:true,hmr:false,ws:false,watch:null},clearScreen:false});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:720,height:720}}),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));
  page.on('console',m=>{if(m.type()==='error'||m.text().includes('Прогрев недоступен'))errors.push(m.text());});
  await page.route('**/volume-preview.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body style="margin:0"><div id="p" style="position:relative;width:720px;height:720px"></div></body>'}));
  await page.route('**/@vite/client*',r=>r.fulfill({contentType:'text/javascript',body:'export function updateStyle(){} export function removeStyle(){} export function createHotContext(){return {accept(){},dispose(){},prune(){},on(){},send(){},invalidate(){},data:{}};} export function injectQuery(u){return u;}'}));
  await page.route('**/mug.glb',r=>r.fulfill({body:source,contentType:'model/gltf-binary'}));
  await page.route('**/uploads/test.png',r=>r.fulfill({body:artwork,contentType:'image/png'}));
  await page.goto('http://localhost:'+server.httpServer.address().port+'/volume-preview.html');
  const loaded=await page.evaluate(async(product)=>{
    const {Preview3D}=await import('/src/preview3d.ts');
    const p=window.preview=new Preview3D(document.querySelector('#p'));
    p.setColor('#ffffff');
    const ready=new Promise(r=>p.onModelLoaded=r);
    p.setProduct(product);p.setOption('white');
    p.setLayers([{id:'l',pieceId:'wrap',type:'image',file:'test.png',cx:100,cy:48,width:200,height:80,rotation:0,visible:true}]);
    const report=await Promise.race([ready,new Promise((_,j)=>setTimeout(()=>j(Error('GLB timeout')),18000))]);
    const deadline=Date.now()+5000;while(p.imageEpoch===0&&Date.now()<deadline)await new Promise(r=>setTimeout(r,40));
    p.renderFrame(false,false);
    window.modelRef=p.garmentModel;
    const z=p.printZones[0];
    return {missing:report.missingPieces,count:p.printZones.length,size:[z.canvas.width,z.canvas.height],low:[z.lowCanvas.width,z.lowCanvas.height],epoch:p.imageEpoch};
  },{...base,options});
  assert.deepEqual(loaded.missing,[]);assert.equal(loaded.count,1);assert.deepEqual(loaded.size,[2048,983]);assert.deepEqual(loaded.low,[384,184]);assert.ok(loaded.epoch>0);
  const capture=async (id,progress,yaw=0,pitch=14)=>{
    const data=await page.evaluate(({id,progress,yaw,pitch})=>{
      const p=window.preview;p.setOption(id);
      p.setHeatPreview(false,false);
      if(id==='hot'){
        p.heatProgress=progress;p.syncHeatProgress();
      }
      const t=p.controls.target,dist=p.camera.position.distanceTo(t),a=yaw*Math.PI/180,b=pitch*Math.PI/180;
      p.camera.position.set(t.x-dist*Math.sin(a)*Math.cos(b),t.y+dist*Math.sin(b),t.z+dist*Math.cos(a)*Math.cos(b));p.controls.update();p.renderFrame(false,false);
      const mats=Object.fromEntries([...p.unitMeshes].map(([key,[m]])=>[key,{color:m.material.color.getHexString(),roughness:m.material.roughness}]));
      const canvas=p.printZones[0].canvas;
      return {data:p.renderer.domElement.toDataURL('image/png'),sameModel:p.garmentModel===window.modelRef,canvas:canvas.toDataURL(),mats,available:p.heatPreviewAvailable,textureCount:p.renderer.info.memory.textures};
    },{id,progress,yaw,pitch});
    const bytes=Buffer.from(data.data.split(',')[1],'base64');
    if(process.env.VOLUME_PREVIEW_CAPTURE_DIR){const dir=process.env.VOLUME_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,id+'-'+progress+'-'+yaw+'.png'),bytes);}
    return {...data,hash:createHash('sha256').update(bytes).digest('hex'),bytes,canvasHash:createHash('sha256').update(data.canvas).digest('hex')};
  };
  const white=await capture('white',1),blue=await capture('blue',1),cold=await capture('hot',0),partial=await capture('hot',.48),hot=await capture('hot',1),whiteAgain=await capture('white',1);
  assert.ok([white,blue,cold,partial,hot,whiteAgain].every(x=>x.sameModel));
  assert.equal(white.mats.handle.color,'ffffff');
  assert.equal(blue.mats.handle.color,'101e72');
  assert.equal(blue.mats.interior_rim.color,'101e72');
  assert.equal(blue.mats.handle_roots.color,'ffffff');
  assert.equal(cold.mats.handle.color,'151515');
  assert.equal(cold.mats.interior_rim.color,'ffffff');
  assert.ok(hot.available);
  assert.equal(white.canvasHash,cold.canvasHash);
  assert.equal(cold.canvasHash,partial.canvasHash);
  assert.equal(partial.canvasHash,hot.canvasHash);
  assert.equal(white.hash,whiteAgain.hash);
  assert.notEqual(white.hash,blue.hash);
  assert.notEqual(cold.hash,partial.hash);
  assert.notEqual(partial.hash,hot.hash);
  // A snapshot from cold and from hot is exactly the same print, then the
  // interactive demo returns to its former state.
  const snapshot=await page.evaluate(()=>{
    const p=window.preview;p.setOption('hot');p.setHeatPreview(false,false);
    const coldSnap=p.snapshot();const progress=p.heatProgress;p.setHeatPreview(true,false);
    return {same:coldSnap===p.snapshot(),progress,target:p.heatPreviewHot};
  });
  assert.deepEqual(snapshot,{same:true,progress:0,target:true});
  // Check real animation continuity, progress, and reverse from mid-way instead
  // of restarting from an endpoint. Program and geometry identities never change.
  const animation=await page.evaluate(async()=>{
    const p=window.preview;p.setHeatPreview(false,false);p.setHeatPreview(true);
    await new Promise(r=>setTimeout(r,850));
    const a=p.heatProgress;p.setHeatPreview(false);await new Promise(r=>setTimeout(r,350));
    const b=p.heatProgress;p.setHeatPreview(true,false);
    return {a,b,target:p.heatPreviewHot,progress:p.heatProgress};
  });
  assert.ok(animation.a>0&&animation.a<1&&animation.b<animation.a);
  assert.equal(animation.progress,1);
  assert.equal(animation.target,true);
  for(const yaw of [90,180,270]){
    const a=await capture('hot',0,yaw),b=await capture('hot',.48,yaw),d=await capture('hot',1,yaw);
    assert.notEqual(a.hash,b.hash);assert.notEqual(b.hash,d.hash);
  }
  assert.deepEqual(errors,[]);
  console.log('Volume preview:',loaded,'animation',animation,'restored original pixels and full print snapshots');
}finally{await browser?.close();await server.close();}
