/** Actual browser/GLB test for stock glitter coating. No private artwork is committed. */
import {createApp} from '../server/app.ts';
import {mugGlb} from '../server/test/universalFixtures.ts';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-volume-glitter-')),adminToken=randomUUID();
const ctx=createApp({dataDir,adminToken});const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const send=async(url,body)=>{const res=await fetch(base+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const obj=await res.json();assert.ok(res.ok,JSON.stringify(obj));return obj;};
const bytes=url=>Buffer.from(url.split(',')[1],'base64');
const hash=b=>createHash('sha256').update(b).digest('hex');
async function visualDiff(a,b){
  const [x,y]=await Promise.all([loadImage(a),loadImage(b)]);assert.equal(x.width,y.width);assert.equal(x.height,y.height);
  const canvas=createCanvas(x.width,x.height),c=canvas.getContext('2d');c.drawImage(x,0,0);const first=c.getImageData(0,0,x.width,x.height).data;c.clearRect(0,0,x.width,x.height);c.drawImage(y,0,0);const second=c.getImageData(0,0,x.width,x.height).data;
  let changed=0,blue=0,blueRetained=0,strong=0,strongBlue=0,brightBlue=0;for(let i=0;i<first.length;i+=4){const delta=Math.max(Math.abs(first[i]-second[i]),Math.abs(first[i+1]-second[i+1]),Math.abs(first[i+2]-second[i+2]));if(delta>=3)changed++;if(delta>25)strong++;
    if(first[i+2]>first[i]+22&&first[i+2]>first[i+1]+12&&first[i+2]<205){blue++;if(delta>25)strongBlue++;if(delta>80)brightBlue++;if(second[i+2]>second[i]+12&&second[i+2]>second[i+1]+6)blueRetained++;}}
  return {changed,blue,blueRetained,strong,strongBlue,brightBlue,pixels:x.width*x.height};
}
let browser;
try {
 const real=process.env.VOLUME_MUG_FIXTURE,model='fixture.glb';fs.writeFileSync(path.join(ctx.db.uploadsDir,model),real?fs.readFileSync(real):mugGlb());
 const print=real?'print_wrap':'mug_print',body=real?'exterior_body':'mug_body',inside=real?'interior_rim':'mug_inner',handle=real?'handle':'mug_handle';
 const rest=real?['handle_roots']:['mug_rim','mug_bottom'];const width=real?205:200,height=real?96:85,pieceId='zone',gold='#d3a735',cyan='#a5d2dc';
 const colors=[{name:'Белый',hex:'#ffffff',dark:false}];
 const opt=(id,name,visual)=>({id,name,colors,properties:[],rates:[660,660,660,660],visual});
 const options=[opt('plain','Обычная бирюзовая',{fixedColor:cyan}),opt('glitter','Бирюзовый глиттер',{fixedColor:cyan,glitter:{meshKeys:[print,body],color:cyan},menuColorMeshKey:print}),
   opt('gold','Золотой глиттер',{fixedColor:gold,glitter:{meshKeys:[print,body,handle,...rest],color:gold},menuColorMeshKey:handle}),
   opt('handle','Глиттер на ручке',{fixedColor:'#ffffff',glitter:{meshKeys:[handle],color:gold},menuColorMeshKey:handle}),
   opt('heat','Прогрев',{fixedColor:'#ffffff',heatReveal:{meshKeys:[print,body],coldColor:'#1a1a1a',hotColor:'#ffffff'},glitter:{meshKeys:[handle],color:gold}})];
 const product={id:randomUUID(),name:'Тестовая кружка с глиттером',status:'draft',version:0,patternId:'',createdAt:'',updatedAt:'',productMode:'volume',sizeMode:'fixed',baseSize:'Единый',printPricing:'quote',quotePriceIncludesPrint:true,printTechnique:'Сублимация',printMarginMm:0,
 pieces:[{id:pieceId,name:'Печатная область',width,height,side:'other',contour:[[0,0],[width,0],[width,height],[0,height]],printable:true}],glbUrl:'/uploads/'+model,glbBindings:[{mesh:print,role:'print',pieceId},{mesh:body,role:'fabric'},...[inside,handle,...rest].map(mesh=>({mesh,role:'static'}))],sizes:[{name:'Единый',scale:1}],colors,fabric:'',techniques:[],options};
 ctx.db.insertProduct(product);const p=ctx.db.publishProduct(product,new Date().toISOString());
 // The test print contains a large opaque navy area and transparent surrounds.
 const c=createCanvas(1024,512),g=c.getContext('2d');g.fillStyle='#19276d';g.font='bold 220px sans-serif';g.fillText('CML',120,350);g.fillRect(400,50,400,80);
 const form=new FormData();form.set('file',new Blob([new Uint8Array(c.toBuffer('image/png'))],{type:'image/png'}),'glitter-test.png');const upload=await fetch(base+'/api/uploads',{method:'POST',body:form});assert.ok(upload.ok);const file=(await upload.json()).file;
 const layers=[{id:randomUUID(),type:'image',file,pieceId,cx:width/2,cy:height/2,width:width*.8,height:height*.8,rotation:0,visible:true}];
 const saved=await send('/api/projects',{productId:p.id,productVersion:p.version,size:'Единый',sizeQuantities:{Единый:1},quantity:1,optionId:'plain',color:cyan,technique:'Сублимация',layers});
 assert.equal(saved.price.total,660);
 browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:950},bypassCSP:true}),errors=[];
 page.on('pageerror',err=>errors.push(err.message));page.on('console',m=>{if(m.type()==='error'&&/shader|WebGL/i.test(m.text()))errors.push(m.text());});
 await page.goto(base+'/?debug#p='+saved.project.id);
 await page.waitForFunction(()=>window.__cm?.preview?.garmentModel&&window.__cm.preview.printZones.length===1&&window.__cm.preview.imageEpoch>0,{},{timeout:20000});
 const capture=async(yaw=0)=>{const r=await page.evaluate(yaw=>{const p=window.__cm.preview;
   const t=p.controls.target,dist=p.camera.position.distanceTo(t),a=yaw*Math.PI/180,b=14*Math.PI/180;
   p.camera.position.set(t.x-dist*Math.sin(a)*Math.cos(b),t.y+dist*Math.sin(b),t.z+dist*Math.cos(a)*Math.cos(b));p.controls.update();p.renderFrame(false,false);
   const mats=Object.fromEntries([...p.unitMeshes].map(([key,[m]])=>[key,{color:m.material.color.getHexString()}]));
   return {png:p.renderer.domElement.toDataURL('image/png'),texture:p.printZones[0].canvas.toDataURL(),mats,modelId:p.garmentModel.uuid,glitterCount:p.glitterMaterials.size,glitterAvailable:p.glitterShadersAvailable};},yaw);
   return {...r,png:bytes(r.png),texture:hash(bytes(r.texture))};};
 const select=async(id)=>{await page.getByLabel('Выбрать вариант изделия',{exact:true}).click();await page.locator('[data-catalog-id="'+id+'"]').click();await page.waitForFunction(id=>window.__cm.state.optionId===id,id);await page.waitForTimeout(100);};
 const originalLayers=await page.evaluate(()=>JSON.stringify(window.__cm.state.layers));
 const plain=await capture(0);await select('glitter');const glitter=await capture(0);assert.equal(glitter.modelId,plain.modelId);assert.ok(glitter.glitterAvailable&&glitter.glitterCount>=2);assert.equal(plain.glitterCount,0);assert.equal(glitter.texture,plain.texture,'artwork texture is unchanged by sparkle');
 const diff=await visualDiff(plain.png,glitter.png);assert.ok(diff.changed>500,'coating changes actual rendered pixels');assert.ok(diff.blue>50&&diff.blueRetained/diff.blue>.8,'dark blue print remains visually blue beneath glitter');assert.ok(diff.strongBlue>diff.blue*.015&&diff.brightBlue>diff.blue*.0015,'fine sparkle stays visible over printed artwork');assert.ok(diff.strongBlue<diff.blue*.13&&diff.brightBlue<diff.blue*.035,'keeps highlights quieter and isolated, not a bright dense coating');
 const sequence={};if(process.env.GLITTER_TEST_IMAGES)for(const yaw of [0,3,6,9,12,15])sequence['yaw'+String(yaw).padStart(2,'0')]=await capture(yaw);
 const a=await capture(30),b=await capture(30);assert.equal(hash(a.png),hash(b.png),'same camera yields stationary flakes');assert.notEqual(hash(a.png),hash(glitter.png));
 await select('plain');const restore=await capture(0);assert.equal(restore.texture,plain.texture);assert.equal(restore.glitterCount,0);assert.equal(hash(restore.png),hash(plain.png),'ordinary material restored pixel-exactly');
 await select('gold');const goldCapture=await capture(0);assert.equal(goldCapture.mats[handle].color,gold.slice(1));assert.equal(await page.locator('.option-menu-swatch').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(211, 167, 53)');
 await select('handle');const onlyHandle=await capture(0);assert.ok(onlyHandle.glitterCount>=1);assert.equal(onlyHandle.mats[handle].color,gold.slice(1));assert.equal(onlyHandle.mats[body].color,'ffffff');assert.equal(onlyHandle.mats[inside].color,plain.mats[inside].color,'unchanged native GLB interior material');assert.equal(await page.evaluate(()=>window.__cm.state.color),'#ffffff');
 await select('heat');await page.locator('#heat-preview-controls').waitFor();await page.evaluate(()=>{window.__cm.preview.setHeatPreview(true,false)});const heat=await capture(0);assert.equal(heat.mats[handle].color,gold.slice(1));
 assert.equal(await page.evaluate(()=>JSON.stringify(window.__cm.state.layers)),originalLayers);
 assert.deepEqual(errors,[]);
 if(process.env.GLITTER_TEST_IMAGES){fs.mkdirSync(process.env.GLITTER_TEST_IMAGES,{recursive:true});for(const [name,img] of Object.entries({plain,glitter,glitter30:a,gold:goldCapture,handle:onlyHandle,heat,...sequence}))fs.writeFileSync(path.join(process.env.GLITTER_TEST_IMAGES,name+'.png'),img.png);}
 console.log('PASS volume glitter browser:',diff,'deterministic flakes, texture preserved, gold/handle/heat, ordinary pixel restoration.');
}finally{await browser?.close();await new Promise(r=>server.close(r));ctx.close();fs.rmSync(dataDir,{recursive:true,force:true});}
